// Storico dello stesso pasto per i suggerimenti in Aggiungi: alimenti mangiati di recente
// a quel pasto e pasti interi dei giorni scorsi. Modulo puro, testato in Node.
import { addDays } from './dates.js';
import type { Entry, Meal } from './model.js';
import { entryNutrients, sum } from './nutrition.js';
import { norm } from './search.js';

/** Giorni di storico considerati (scelta di Eric, 04/12/2026). */
export const HISTORY_DAYS = 14;

/**
 * Prefisso dell'id sintetico di una voce stimata senza alimento dietro ("foto:…", "testo:…"),
 * o undefined per le voci legate a un alimento o a una ricetta (anche se stimate).
 */
export function estimateIdPrefix(foodId: string): 'foto' | 'testo' | undefined {
  const m = /^(foto|testo):/.exec(foodId);
  return m ? (m[1] as 'foto' | 'testo') : undefined;
}

/**
 * Chiave per raggruppare le voci: l'alimento o la ricetta per le voci normali, il nome per i piatti
 * stimati senza alimento dietro, che hanno un id diverso a ogni inserimento.
 */
export function entryKey(e: Pick<Entry, 'foodId' | 'name'>): string {
  const prefix = estimateIdPrefix(e.foodId);
  return prefix ? `${prefix}:${norm(e.name).replace(/\s+/g, ' ').trim()}` : e.foodId;
}

export interface FoodHabit {
  key: string;
  /** Voce più recente a quel pasto: nome, valori, ultima quantità e porzione. */
  last: Entry;
  /** Giorni distinti in cui è stato mangiato a quel pasto nel periodo. */
  days: number;
}

export interface PastMeal {
  date: string;
  /** Voci nell'ordine di inserimento. */
  entries: Entry[];
  kcal: number;
  /** Altri giorni, più vecchi, con gli stessi alimenti: non vengono ripetuti. */
  repeats: number;
}

export interface MealHistory {
  foods: FoodHabit[];
  meals: PastMeal[];
}

const newestFirst = (a: Entry, b: Entry): number => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt);

/**
 * Storico del pasto `meal` nei `days` giorni prima di `date` (esclusa).
 * Alimenti: prima quelli mangiati in più giorni, poi i più recenti.
 * Pasti interi: dal più recente, solo con almeno due voci, senza ripetere la stessa combinazione.
 */
export function mealHistory(
  entries: ReadonlyArray<Entry>,
  meal: Meal,
  date: string,
  days = HISTORY_DAYS,
  limits = { foods: 12, meals: 5 },
): MealHistory {
  const from = addDays(date, -days);
  const rows = entries.filter((e) => !e.deleted && e.meal === meal && e.date >= from && e.date < date).sort(newestFirst);

  const habits = new Map<string, { last: Entry; dates: Set<string> }>();
  for (const e of rows) {
    const k = entryKey(e);
    const found = habits.get(k);
    if (found) found.dates.add(e.date);
    else habits.set(k, { last: e, dates: new Set([e.date]) });
  }
  const foods = [...habits.entries()]
    .map(([key, v]): FoodHabit => ({ key, last: v.last, days: v.dates.size }))
    // A parità di giorni: il più recente; nello stesso giorno, l'ordine in cui era stato inserito nel pasto.
    .sort((a, b) => b.days - a.days || (a.last.date !== b.last.date ? (a.last.date < b.last.date ? 1 : -1) : a.last.createdAt - b.last.createdAt))
    .slice(0, limits.foods);

  const byDate = new Map<string, Entry[]>();
  for (const e of rows) {
    const list = byDate.get(e.date);
    if (list) list.push(e);
    else byDate.set(e.date, [e]);
  }
  const meals: PastMeal[] = [];
  const seen = new Map<string, PastMeal>();
  // byDate conserva l'ordine di rows: dal giorno più recente.
  for (const [d, list] of byDate) {
    if (list.length < 2) continue;
    const ordered = [...list].sort((a, b) => a.createdAt - b.createdAt);
    const signature = [...new Set(ordered.map(entryKey))].sort().join('|');
    const same = seen.get(signature);
    if (same) {
      same.repeats++;
      continue;
    }
    const m: PastMeal = { date: d, entries: ordered, kcal: Math.round(sum(ordered.map(entryNutrients)).kcal), repeats: 0 };
    seen.set(signature, m);
    meals.push(m);
  }
  return { foods, meals: meals.slice(0, limits.meals) };
}
