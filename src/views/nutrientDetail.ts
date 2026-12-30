// Valori con quota (fibre, zuccheri, saturi, sale) e foglio "Da dove arriva": usati dal diario e da Andamento.
import { breakdown } from '../contributors.js';
import { fmtG, fmtInt } from '../format.js';
import { guidelineGap, guidelines } from '../guidelines.js';
import type { Entry, NutrientKey } from '../model.js';
import { entryNutrients, partialTotal } from '../nutrition.js';
import { field, h, openSheet } from '../ui.js';

const LABELS: ReadonlyArray<[NutrientKey, string]> = [
  ['kcal', 'Calorie'], ['protein', 'Proteine'], ['carbs', 'Carboidrati'], ['fat', 'Grassi'],
  ['fiber', 'Fibre'], ['sugars', 'Zuccheri'], ['satFat', 'Grassi saturi'], ['salt', 'Sale'],
];
/** Oltre, gli alimenti si riassumono in una riga. */
const TOP = 8;

export interface Period {
  entries: ReadonlyArray<Entry>;
  /** Giorni registrati: con più di uno i valori sono medie al giorno. */
  days: number;
  /** "Oggi", "30 giorni registrati, oggi escluso". */
  label: string;
}

const voices = (n: number): string => (n === 1 ? '1 voce' : `${n} voci`);

/** Una riga per valore, con la quota e quanto manca o eccede; il tocco apre "Da dove arriva". */
export function guidelineRows(p: Period, kcal: number): HTMLElement {
  const list = p.entries.map(entryNutrients);
  const rows = guidelines(kcal).map((g) => {
    const t = partialTotal(list, g.key);
    const total = { missing: t.missing, ...(t.value !== undefined ? { value: t.value / p.days } : {}) };
    const text = total.value === undefined ? 'non indicato' : `${total.missing ? 'almeno ' : ''}${fmtG(total.value)} g`;
    const missing = total.value !== undefined && total.missing ? h('span', { class: 'extra-miss' }, ` (${voices(total.missing)} senza dato)`) : null;
    const gap = guidelineGap(g, total);
    return h('button', { type: 'button', class: 'extra-row drill', onClick: () => openBreakdown(p, g.key) },
      h('span', null, g.label, ' ', h('span', { class: 'extra-ref' }, `${g.kind === 'min' ? 'obiettivo' : 'limite'} ${fmtInt(g.grams)} g`)),
      h('span', { class: 'extra-val' }, text, missing, ' ', gap ? h('span', { class: `extra-ref${gap.over ? ' over' : ''}` }, gap.text) : null),
    );
  });
  const partial = guidelines(kcal).some((g) => partialTotal(list, g.key).missing);
  return h('div', { class: 'extra-rows' }, ...rows,
    partial ? h('p', { class: 'muted extra-note' }, 'Fibre, zuccheri, saturi e sale sono facoltativi: dove mancano, il valore vero è uguale o più alto.') : null);
}

/** Da dove vengono le quote. `basis`: a cosa corrispondono le calorie usate. */
export const guidelineNote = (kcal: number, basis: string): HTMLElement =>
  h('p', { class: 'muted extra-note' },
    `Quote per adulti sani. Zuccheri (anche di frutta e latte) fino al 15% e saturi fino al 10% di ${fmtInt(kcal)} kcal, ${basis}. Fibre e sale non dipendono dalle calorie. Fonti: LARN, EFSA, OMS.`);

/** Alimenti in ordine di contributo a un valore, che si può cambiare dal foglio. */
export function openBreakdown(p: Period, initial: NutrientKey): void {
  void openSheet<void>('Da dove arriva', (close) => {
    const body = h('div', { class: 'from-body', 'aria-live': 'polite' });
    const select = h('select', { onChange: () => paint(select.value as NutrientKey) },
      ...LABELS.map(([k, label]) => h('option', { value: k, selected: k === initial }, label)));

    function paint(key: NutrientKey): void {
      const amount = (total: number): string => {
        const v = total / p.days;
        if (key === 'kcal') return `${fmtInt(v)} kcal`;
        return v > 0 && v < 0.05 ? 'meno di 0,1 g' : `${fmtG(v)} g`;
      };
      const pct = (share: number): string => (share < 0.01 ? 'meno dell’1%' : `${Math.round(share * 100)}%`);
      const b = breakdown(p.entries, key);
      const top = b.items.slice(0, TOP);
      const rest = b.items.slice(TOP);
      const restValue = rest.reduce((a, c) => a + c.value, 0);
      const missing = b.missing.slice(0, 5).map((m) => m.name).join(', ');
      const others = b.missing.length - 5;
      const parts: Array<HTMLElement | null> = [
        h('p', { class: 'from-total' }, b.total === undefined ? 'Nessuna voce riporta questo valore.'
          : `${b.missing.length ? 'Almeno ' : ''}${amount(b.total)}${p.days > 1 ? ' al giorno in media' : ''}`),
        top.length ? h('ol', { class: 'from-list' }, ...top.map((c) => h('li', { class: 'from-item' },
          h('span', { class: 'from-name' }, c.name, p.days > 1 ? h('span', { class: 'muted from-times' }, c.count === 1 ? ' 1 volta' : ` ${c.count} volte`) : null),
          h('span', { class: 'from-val' }, `${amount(c.value)}, ${pct(c.share)}`),
          h('span', { class: 'macro-track' }, h('span', { class: 'macro-fill from-fill', style: { width: `${Math.min(100, c.share * 100)}%` } })),
        ))) : null,
        rest.length ? h('p', { class: 'muted' }, `${rest.length === 1 ? 'Un altro alimento' : `Altri ${rest.length} alimenti`}: ${amount(restValue)}.`) : null,
        b.missing.length ? h('p', { class: 'muted' }, `Senza questo dato, quindi non contati: ${missing}${others > 0 ? ` e ${others === 1 ? 'un altro' : `altri ${others}`}` : ''}.`) : null,
      ];
      body.replaceChildren(...parts.filter((x): x is HTMLElement => x !== null));
    }

    paint(initial);
    return h('div', { class: 'from' },
      h('div', { class: 'sheet-head' },
        h('h2', { class: 'sheet-title' }, 'Da dove arriva'),
        h('p', { class: 'muted' }, p.label),
      ),
      field('Valore', select),
      body,
      h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => close() }, 'Chiudi')),
    );
  });
}
