import type { Entry } from './model.js';

const intFmt = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0 });
const oneFmt = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
const twoFmt = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 2 });

export const fmtInt = (n: number): string => intFmt.format(Math.round(n));
export const fmt1 = (n: number): string => oneFmt.format(n);

/** Grammi: un decimale sotto 10, interi sopra. */
export const fmtG = (n: number): string => (Math.abs(n) < 10 ? oneFmt.format(n) : intFmt.format(Math.round(n)));

export const round = (n: number, digits = 1): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/** Quantità più piccola che si può registrare, in g o ml: sotto, l'arrotondamento la farebbe diventare zero. */
export const MIN_QTY = 0.01;

/** Quantità da salvare: un decimale, due sotto 1 g (0,04 g di zafferano non diventa 0). */
export const roundQty = (n: number): number => round(n, Math.abs(n) < 1 ? 2 : 1);

/** Quantità in g o ml: come `fmtG`, con due decimali sotto 1. */
export const fmtAmount = (n: number): string => (Math.abs(n) < 1 ? twoFmt.format(n) : fmtG(n));

/** Numero di porzioni: fino a due decimali (0,25 × vasetto). */
export const fmtCount = (n: number): string => twoFmt.format(n);

/** Valore da mostrare in un campo di input: virgola decimale, niente separatore delle migliaia. */
export const toInput = (n: number): string => String(round(n, 2)).replace('.', ',');

/**
 * Accetta "12,5", "12.5", "1.240,5". Restituisce NaN se vuoto o non numerico.
 * Con la virgola presente, i punti sono separatori delle migliaia.
 */
export function parseDecimal(input: string): number {
  let s = input.trim().replace(/\s/g, '');
  if (!s) return NaN;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

export function fmtQty(e: Pick<Entry, 'qty' | 'unit' | 'serving'>): string {
  if (e.serving) return `${fmtCount(e.serving.count)} × ${e.serving.label} (${fmtAmount(e.qty)} ${e.unit})`;
  return `${fmtAmount(e.qty)} ${e.unit}`;
}
