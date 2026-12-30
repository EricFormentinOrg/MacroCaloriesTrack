// Da dove arriva un valore: gli alimenti che pesano di più su calorie, macro, zuccheri, sale... in uno o più giorni.
// Modulo puro.
import { entryKey } from './mealHistory.js';
import type { Entry, NutrientKey } from './model.js';
import { entryNutrients, knownValue } from './nutrition.js';

export interface Contributor {
  key: string;
  /** Nome della voce più recente. */
  name: string;
  value: number;
  /** Parte del totale noto, da 0 a 1. */
  share: number;
  /** Voci nel periodo. */
  count: number;
}

export interface Breakdown {
  /** Totale delle voci che riportano il dato; undefined se nessuna lo riporta. */
  total?: number;
  /** Dal contributo più alto; senza gli alimenti a zero. */
  items: Contributor[];
  /** Alimenti con voci senza il dato: il loro contributo non si conosce. */
  missing: Array<{ name: string; count: number }>;
}

export function breakdown(entries: ReadonlyArray<Entry>, key: NutrientKey): Breakdown {
  const known = new Map<string, { name: string; value: number; count: number }>();
  const unknown = new Map<string, { name: string; count: number }>();
  let total: number | undefined;
  const newest = entries.filter((e) => !e.deleted).sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt));
  for (const e of newest) {
    const k = entryKey(e);
    const value = knownValue(entryNutrients(e), key);
    if (value === undefined) {
      const m = unknown.get(k);
      if (m) m.count++;
      else unknown.set(k, { name: e.name, count: 1 });
      continue;
    }
    total = (total ?? 0) + value;
    const c = known.get(k);
    if (c) {
      c.value += value;
      c.count++;
    } else known.set(k, { name: e.name, value, count: 1 });
  }
  const items = [...known.entries()]
    .filter(([, c]) => c.value > 0)
    .map(([k, c]): Contributor => ({ key: k, ...c, share: total ? c.value / total : 0 }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, 'it'));
  return {
    ...(total !== undefined ? { total } : {}),
    items,
    missing: [...unknown.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'it')),
  };
}
