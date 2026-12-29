// Quote giornaliere di fibre, zuccheri, grassi saturi e sale per adulti sani. Modulo puro.
// Fonti (dettagli e limiti della verifica in docs/PIANO.md):
// - fibre: almeno 25 g (EFSA 2010; LARN: anche sotto le 2000 kcal);
// - zuccheri totali, compresi quelli di frutta e latte: sotto il 15% dell'energia (LARN 2024);
// - grassi saturi: sotto il 10% dell'energia (LARN 2024);
// - sale: sotto 5 g, cioè 2 g di sodio (OMS; LARN 2024).
import { fmt1, round } from './format.js';
import type { OptionalKey, PartialTotal } from './nutrition.js';

/** Energia di riferimento senza un obiettivo calcolato: quella delle etichette UE (Reg. 1169/2011, allegato XIII). */
export const REFERENCE_KCAL = 2000;

export interface Guideline {
  key: OptionalKey;
  label: string;
  /** 'min': da raggiungere. 'max': da non superare. */
  kind: 'min' | 'max';
  grams: number;
}

/** Quote del giorno. Zuccheri e saturi dipendono dalle calorie obiettivo, fibre e sale no. */
export function guidelines(kcal: number = REFERENCE_KCAL): Guideline[] {
  return [
    { key: 'fiber', label: 'Fibre', kind: 'min', grams: 25 },
    { key: 'sugars', label: 'Zuccheri', kind: 'max', grams: Math.round((kcal * 0.15) / 4) },
    { key: 'satFat', label: 'Grassi saturi', kind: 'max', grams: Math.round((kcal * 0.1) / 9) },
    { key: 'salt', label: 'Sale', kind: 'max', grams: 5 },
  ];
}

export interface Gap {
  text: string;
  /** Limite superato. */
  over: boolean;
}

/**
 * Quanto manca all'obiettivo, quanto resta o di quanto si è oltre il limite; undefined se il totale non si conosce.
 * Se qualche voce non riporta il dato il totale è un minimo: ciò che manca o resta è un massimo, l'eccesso un minimo.
 */
export function guidelineGap(g: Guideline, total: PartialTotal): Gap | undefined {
  if (total.value === undefined) return undefined;
  // Differenza tra i numeri che si leggono: 18 g su 25 g fa 7, non 6,6.
  const diff = round(g.grams - round(total.value, total.value < 10 ? 1 : 0), 1);
  const amount = `${fmt1(Math.abs(diff))} g`;
  const one = Math.abs(diff) === 1;
  if (diff < 0 && g.kind === 'max') return { text: `oltre di ${total.missing ? 'almeno ' : ''}${amount}`, over: true };
  if (diff <= 0 && g.kind === 'min') return { text: 'obiettivo raggiunto', over: false };
  const verb = g.kind === 'min' ? (one ? 'manca' : 'mancano') : one ? 'resta' : 'restano';
  return { text: `${verb} ${total.missing ? 'al massimo ' : ''}${amount}`, over: false };
}
