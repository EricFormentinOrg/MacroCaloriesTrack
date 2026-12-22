// Ricette e routine: pesi, totali e valori per 100 g con i valori correnti degli alimenti (scelta di Eric del
// 29/11/2026: ricette e routine seguono gli alimenti; le voci già nel diario no). Modulo puro, testato in Node.
import { roundQty } from './format.js';
import { clean } from './model.js';
import type { Entry, EntryServing, Food, FoodRef, NutrientKey, Nutrients, Recipe, RoutineItem, RoutineItemKind, Serving, Unit } from './model.js';
import { scale } from './nutrition.js';

export const LIMITS = {
  name: 200,
  ingredients: 100,
  items: 50,
  instructions: 5000,
  servings: 100,
  weight: 50000,
  qty: 10000,
} as const;

const KEYS: ReadonlyArray<NutrientKey> = ['kcal', 'fat', 'satFat', 'carbs', 'sugars', 'fiber', 'protein', 'salt'];
const OPTIONAL: ReadonlyArray<NutrientKey> = ['satFat', 'sugars', 'fiber', 'salt'];

/** Nome, unità e valori in uso per un riferimento. */
export interface Current {
  name: string;
  brand?: string;
  unit: Unit;
  per100: Nutrients;
  servings: ReadonlyArray<Serving>;
}

/** Valori correnti dell'alimento o della ricetta a cui punta un riferimento; undefined se non esiste più. */
export type Lookup = (ref: FoodRef & { kind?: RoutineItemKind }) => Current | undefined;

/** Valori in uso: quelli correnti, o la copia salvata (`missing`) se l'alimento è stato eliminato. */
export function resolve(ref: FoodRef & { kind?: RoutineItemKind }, lookup?: Lookup): Current & { missing: boolean } {
  const c = lookup?.(ref);
  if (c) return { ...c, missing: false };
  return { name: ref.name, ...(ref.brand ? { brand: ref.brand } : {}), unit: ref.unit, per100: ref.per100, servings: ref.serving ? [{ label: ref.serving.label, qty: ref.serving.qty }] : [], missing: true };
}

/**
 * Somma rigorosa: un nutriente facoltativo (saturi, zuccheri, fibre, sale) compare solo se tutte le voci
 * lo riportano; con una voce senza dato il totale sarebbe sottostimato senza che si veda.
 */
export function sumStrict(list: ReadonlyArray<Nutrients>): Nutrients {
  const out: Nutrients = { kcal: 0, fat: 0, carbs: 0, protein: 0 };
  for (const k of KEYS) {
    const optional = OPTIONAL.includes(k);
    if (optional && (!list.length || list.some((n) => n[k] === undefined))) continue;
    out[k] = list.reduce((s, n) => s + (n[k] ?? 0), 0);
  }
  return out;
}

const round = (n: number, d: number): number => Math.round(n * 10 ** d) / 10 ** d;

/** Peso della preparazione: quello finale se indicato, altrimenti la somma degli ingredienti (ml contati come g). */
export function recipeWeight(r: { ingredients: ReadonlyArray<{ qty: number }>; finalWeight?: number }): number {
  if (r.finalWeight !== undefined && r.finalWeight > 0) return r.finalWeight;
  return r.ingredients.reduce((s, i) => s + i.qty, 0);
}

export function recipeTotals(r: { ingredients: ReadonlyArray<FoodRef> }, lookup?: Lookup): Nutrients {
  return sumStrict(r.ingredients.map((i) => scale(resolve(i, lookup).per100, i.qty)));
}

/** Totali → valori per 100 g, arrotondati come in etichetta (kcal intere, sale al centesimo, il resto al decimo). */
export function per100Of(totals: Nutrients, weight: number): Nutrients {
  const out: Nutrients = { kcal: 0, fat: 0, carbs: 0, protein: 0 };
  if (!(weight > 0)) return out;
  for (const k of KEYS) {
    const v = totals[k];
    if (v === undefined) continue;
    const x = (v * 100) / weight;
    out[k] = k === 'kcal' ? Math.round(x) : k === 'salt' ? round(x, 2) : round(x, 1);
  }
  return out;
}

export function recipePer100(r: Pick<Recipe, 'ingredients' | 'finalWeight'>, lookup?: Lookup): Nutrients {
  return per100Of(recipeTotals(r, lookup), recipeWeight(r));
}

/** Porzione: peso della preparazione diviso per le porzioni. */
export function recipeServing(r: Pick<Recipe, 'ingredients' | 'finalWeight' | 'servings'>): Serving {
  return { label: 'porzione', qty: roundQty(recipeWeight(r) / Math.max(1, r.servings)) };
}

/** La ricetta vista come un alimento, per il foglio della quantità e per le routine. */
export function recipeAsFood(r: Recipe, lookup?: Lookup): Current {
  const s = recipeServing(r);
  return { name: r.name, unit: 'g', per100: recipePer100(r, lookup), servings: s.qty > 0 ? [s] : [] };
}

/** Lookup dell'app: alimenti e ricette vivi, con i valori delle ricette calcolati dagli alimenti correnti. */
export function makeLookup(foods: ReadonlyMap<string, Food>, recipes: ReadonlyMap<string, Recipe>): Lookup {
  const foodLookup: Lookup = (ref) => {
    const f = foods.get(ref.refId);
    return f && !f.deleted ? { name: f.name, ...(f.brand ? { brand: f.brand } : {}), unit: f.unit, per100: f.per100, servings: f.servings } : undefined;
  };
  return (ref) => {
    if (ref.kind === 'recipe') {
      const r = recipes.get(ref.refId);
      // Le ricette contengono solo alimenti: niente ricette dentro ricette, niente cicli.
      return r && !r.deleted ? recipeAsFood(r, foodLookup) : undefined;
    }
    return foodLookup(ref);
  };
}

/** Riferimento con la copia dei valori in uso, da salvare in una ricetta o in una routine. */
export function makeRef(refId: string, c: Pick<Current, 'name' | 'brand' | 'unit' | 'per100'>, qty: number, serving?: EntryServing): FoodRef {
  return clean({ refId, name: c.name, brand: c.brand, unit: c.unit, qty, per100: clean({ ...c.per100 }), serving });
}

/** Al salvataggio la copia di riserva si aggiorna ai valori correnti. */
export function refreshRef<T extends FoodRef & { kind?: RoutineItemKind }>(ref: T, lookup?: Lookup): T {
  const c = resolve(ref, lookup);
  return clean({ ...ref, name: c.name, brand: c.brand, unit: c.unit, per100: clean({ ...c.per100 }) });
}

/** "Salva come routine" da un pasto del diario: stesse quantità; le voci da ricetta restano ricette. */
export function routineFromEntries(entries: ReadonlyArray<Entry>, recipeIds: ReadonlySet<string>): RoutineItem[] {
  return entries.filter((e) => !e.deleted && e.qty > 0).slice(0, LIMITS.items).map((e) => clean({
    kind: recipeIds.has(e.foodId) ? 'recipe' as const : 'food' as const,
    refId: e.foodId,
    name: e.name,
    brand: e.brand,
    unit: e.unit,
    qty: e.qty,
    per100: clean({ ...e.per100 }),
    serving: e.serving,
  }));
}

/**
 * Nuova quantità di una voce: se non corrisponde più alla porzione registrata (es. "2 × fetta"),
 * la porzione si toglie e resta la quantità in g o ml.
 */
export function withQty<T extends FoodRef>(ref: T, qty: number): T {
  const s = ref.serving;
  const keep = s && Math.abs(s.qty * s.count - qty) < Math.min(0.05, qty * 0.05);
  return clean({ ...ref, qty, serving: keep ? s : undefined });
}
