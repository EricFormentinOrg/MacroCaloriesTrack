// "Cosa ci sta ancora": tra ciò che si mangia di solito a un pasto, cosa rientra nelle calorie che restano,
// con le proteine che mancano. Modulo puro.
import { entryKey, mealHistory } from './mealHistory.js';
import type { FoodHabit, PastMeal } from './mealHistory.js';
import type { Entry, Meal, Targets } from './model.js';
import { entryNutrients, sum } from './nutrition.js';

/** Giorni di storico considerati: più dei suggerimenti in Aggiungi, perché qui serve varietà. */
export const FIT_HISTORY_DAYS = 60;
/** Sotto, un pasto non ha una quantità "di solito". */
const MIN_USUAL_DAYS = 3;
/** Caffè, aceto, spezie: ci stanno sempre, non sono un suggerimento. */
const MIN_KCAL = 30;

const ORDER: ReadonlyArray<Meal> = ['breakfast', 'lunch', 'dinner'];
/** Pranzo e cena si scambiano; colazione e spuntino no. */
const TWIN: Partial<Record<Meal, Meal>> = { lunch: 'dinner', dinner: 'lunch' };

export interface Amount {
  kcal: number;
  protein: number;
}

export interface Budget extends Amount {
  /** Ciò che resta dell'obiettivo del giorno. */
  left: Amount;
  /** Pasti principali ancora da fare, con quanto prendono di solito (già tolto da kcal e protein). */
  reserved: Meal[];
}

/** Media di un pasto nei giorni in cui è registrato; undefined con troppi pochi giorni. */
function usualMeal(past: ReadonlyArray<Entry>, meal: Meal): Amount | undefined {
  const rows = past.filter((e) => !e.deleted && e.meal === meal);
  const days = new Set(rows.map((e) => e.date)).size;
  if (days < MIN_USUAL_DAYS) return undefined;
  const t = sum(rows.map(entryNutrients));
  return { kcal: t.kcal / days, protein: t.protein / days };
}

/**
 * Quanto c'è per questo pasto: il resto del giorno meno quello che di solito prendono i pasti principali
 * successivi. Senza, a colazione "ci starebbe" l'intera giornata.
 */
export function mealBudget(targets: Targets, day: ReadonlyArray<Entry>, past: ReadonlyArray<Entry>, meal: Meal): Budget {
  const live = day.filter((e) => !e.deleted);
  const eaten = sum(live.map(entryNutrients));
  const left = { kcal: targets.kcal - eaten.kcal, protein: Math.max(0, targets.protein - eaten.protein) };
  // Un pasto saltato prima dell'ultimo registrato non si recupera.
  const position = Math.max(ORDER.indexOf(meal), ...live.map((e) => ORDER.indexOf(e.meal)));
  let { kcal, protein } = left;
  const reserved: Meal[] = [];
  for (const m of ORDER.slice(position + 1)) {
    const u = usualMeal(past, m);
    if (!u) continue;
    kcal -= u.kcal;
    protein -= u.protein;
    reserved.push(m);
  }
  return { kcal, protein: Math.max(0, protein), left, reserved };
}

export interface Fit<T> extends Amount {
  item: T;
}

export interface Fits {
  foods: Array<Fit<FoodHabit>>;
  meals: Array<Fit<PastMeal>>;
  /** Alimenti e pasti nello storico, anche se non ci stanno. */
  candidates: number;
}

/**
 * Ordine: prima ciò che copre più proteine mancanti in rapporto alle calorie che usa; se le proteine non mancano,
 * ciò che si mangia più spesso.
 */
function pick<T>(list: ReadonlyArray<Fit<T> & { days: number }>, b: Amount, limit: number): Array<Fit<T>> {
  const score = (x: Amount): number => (b.protein > 0 ? Math.min(x.protein, b.protein) / b.protein - x.kcal / b.kcal : 0);
  return list
    .filter((x) => x.kcal >= MIN_KCAL && Math.round(x.kcal) <= Math.round(b.kcal))
    .sort((x, y) => score(y) - score(x) || y.days - x.days)
    .slice(0, limit)
    .map(({ item, kcal, protein }) => ({ item, kcal, protein }));
}

/** `valuesOf`: calorie e proteine di un alimento nella quantità dell'ultima volta, con i valori correnti. */
export function whatFits(
  budget: Amount,
  day: ReadonlyArray<Entry>,
  past: ReadonlyArray<Entry>,
  meal: Meal,
  date: string,
  valuesOf: (x: FoodHabit) => Amount,
  limits = { foods: 5, meals: 3 },
): Fits {
  const all = { foods: 1000, meals: 1000 };
  const own = mealHistory(past, meal, date, FIT_HISTORY_DAYS, all);
  const twin = TWIN[meal] ? mealHistory(past, TWIN[meal], date, FIT_HISTORY_DAYS, all) : { foods: [], meals: [] };
  const here = day.filter((e) => !e.deleted && e.meal === meal);
  // Già nel pasto: non si propone due volte.
  const taken = new Set(here.map(entryKey));
  const foods = new Map<string, FoodHabit>();
  for (const x of [...own.foods, ...twin.foods]) if (!taken.has(x.key) && !foods.has(x.key)) foods.set(x.key, x);
  // Un pasto intero ha senso solo se questo è ancora vuoto.
  const meals = here.length ? [] : [...own.meals, ...twin.meals];
  return {
    foods: pick([...foods.values()].map((x) => ({ item: x, days: x.days, ...valuesOf(x) })), budget, limits.foods),
    meals: pick(meals.map((m) => ({ item: m, days: m.repeats + 1, kcal: m.kcal, protein: sum(m.entries.map(entryNutrients)).protein })), budget, limits.meals),
    candidates: foods.size + meals.length,
  };
}
