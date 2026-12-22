// Parti condivise da ricette e routine: scelta di un alimento (o di una ricetta) con la quantità,
// righe con quantità modificabili, riepilogo dei valori.
import { catalogFood, searchCatalog } from '../catalog.js';
import type { Catalog, CatalogItem } from '../catalog.js';
import { macroMini, matchesFood, per100Label } from '../components.js';
import { MIN_QTY, fmtCount, fmtInt, parseDecimal, toInput } from '../format.js';
import type { Food, FoodRef, Nutrients, Recipe, RoutineItemKind } from '../model.js';
import { scale } from '../nutrition.js';
import { LIMITS, makeRef, recipeAsFood, resolve, withQty } from '../recipe.js';
import type { Current, Lookup } from '../recipe.js';
import * as repo from '../repo.js';
import { matchesAll, norm, rank, tokens } from '../search.js';
import { loadCatalog } from '../sources.js';
import { decimalInput, h, openSheet } from '../ui.js';
import { openQtySheet } from './qtySheet.js';

export interface Picked {
  kind: RoutineItemKind;
  ref: FoodRef;
  /** Alimento della banca dati appena copiato tra i propri: il chiamante lo aggiunge ai suoi elenchi. */
  adopted?: Food;
}

type Choice =
  | { kind: 'food'; food: Food }
  | { kind: 'recipe'; recipe: Recipe }
  | { kind: 'ch'; item: CatalogItem };

/**
 * Sceglie un alimento (tra i propri e la banca dati svizzera) o, se `recipes` è dato, una ricetta,
 * poi la quantità. Un alimento della banca dati diventa personale solo dopo la conferma della quantità.
 */
export async function pickRef(o: { title: string; foods: Food[]; recipes?: Recipe[]; lookup: Lookup }): Promise<Picked | undefined> {
  const catalogP: Promise<Catalog | undefined> = loadCatalog().catch(() => undefined);
  const choice = await openSheet<Choice>(o.title, (close) => {
    const results = h('div', { class: 'results pick-results' });
    const search = h('input', {
      type: 'search',
      class: 'search',
      placeholder: o.recipes ? 'Cerca un alimento o una ricetta' : 'Cerca un alimento',
      'aria-label': 'Cerca',
      autocomplete: 'off',
      enterkeyhint: 'search',
      onInput: () => void render(),
    });
    let catalog: Catalog | undefined;
    const row = (title: string, sub: string, per100: Nutrients | undefined, c: Choice) =>
      h('li', null, h('button', { type: 'button', class: 'row', onClick: () => close(c) },
        h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, title), h('span', { class: 'row-sub' }, sub)),
        per100 ? h('span', { class: 'row-side' }, macroMini(per100)) : null,
      ));
    const group = (title: string, rows: HTMLElement[]) =>
      rows.length ? h('section', { class: 'res-group' }, h('h3', { class: 'list-title' }, title), h('ul', { class: 'list' }, ...rows)) : null;

    function render(): void {
      const toks = tokens(search.value);
      const recipes = (o.recipes ?? []).filter((r) => !toks.length || matchesAll(norm(r.name), toks));
      const foods = o.foods.filter((f) => !toks.length || matchesFood(f, toks));
      if (toks.length) foods.sort((a, b) => rank(b.name, toks) - rank(a.name, toks));
      const taken = new Set(o.foods.filter((f) => f.source === 'ch' && f.sourceId).map((f) => f.sourceId as string));
      const ch = catalog && toks.length ? searchCatalog(catalog.items, toks, 30, taken) : [];
      const blocks = [
        group('Le tue ricette', recipes.map((r) => {
          const c = recipeAsFood(r, o.lookup);
          return row(r.name, per100Label(c.per100.kcal, 'g'), c.per100, { kind: 'recipe', recipe: r });
        })),
        group('I tuoi alimenti', foods.map((f) => row(f.name, [f.brand, per100Label(f.per100.kcal, f.unit)].filter(Boolean).join(', '), f.per100, { kind: 'food', food: f }))),
        group('Banca dati svizzera', ch.map((x) => row(x.name, `${x.category}, ${per100Label(x.per100.kcal, 'g')}`, x.per100, { kind: 'ch', item: x }))),
      ].filter((b): b is HTMLElement => !!b);
      results.replaceChildren(...(blocks.length ? blocks : [h('p', { class: 'empty' }, toks.length
        ? `Niente per “${search.value.trim()}”. Prodotti confezionati: aggiungili prima da Aggiungi o da Alimenti.`
        : 'Cerca un alimento: i tuoi e quelli della banca dati svizzera.')]));
    }

    render();
    void catalogP.then((c) => {
      catalog = c;
      if (tokens(search.value).length) render();
    });
    return h('div', { class: 'pick' },
      h('div', { class: 'sheet-head' }, h('h2', { class: 'sheet-title' }, o.title)),
      search,
      results,
      h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => close() }, 'Annulla')),
    );
  });
  if (!choice) return undefined;

  const base: Current = choice.kind === 'food'
    ? { name: choice.food.name, ...(choice.food.brand ? { brand: choice.food.brand } : {}), unit: choice.food.unit, per100: choice.food.per100, servings: choice.food.servings }
    : choice.kind === 'recipe'
      ? recipeAsFood(choice.recipe, o.lookup)
      : (() => {
        const f = catalogFood(choice.item);
        return { name: f.name, unit: f.unit, per100: f.per100, servings: f.servings };
      })();
  const res = await openQtySheet({
    title: base.name,
    brand: base.brand,
    unit: base.unit,
    per100: base.per100,
    servings: base.servings,
    meal: 'breakfast',
    initial: choice.kind === 'recipe' && base.servings[0] ? { qty: base.servings[0].qty, serving: { ...base.servings[0], count: 1 } } : { qty: 100 },
    confirmLabel: 'Aggiungi',
    hideMeal: true,
  });
  if (!res || res === 'delete') return undefined;
  if (choice.kind === 'food') return { kind: 'food', ref: makeRef(choice.food.id, base, res.qty, res.serving) };
  if (choice.kind === 'recipe') return { kind: 'recipe', ref: makeRef(choice.recipe.id, base, res.qty, res.serving) };
  const adopted = await repo.adoptFood({ ...catalogFood(choice.item), source: 'ch', sourceId: choice.item.id });
  return { kind: 'food', ref: makeRef(adopted.id, adopted, res.qty, res.serving), adopted };
}

/**
 * Righe con quantità modificabili. `items` è l'elenco del chiamante: le righe lo aggiornano
 * (quantità, rimozioni) e chiamano `onChange`. `invalid()` dice se c'è una quantità non valida.
 */
export function refRows<T extends FoodRef & { kind?: RoutineItemKind }>(o: {
  items: T[];
  lookup: Lookup;
  onChange: () => void;
  empty: string;
}): { el: HTMLElement; render: () => void; invalid: () => boolean } {
  const el = h('div', { class: 'ref-block' });
  const bad = new Set<T>();

  function rowEl(item: T): HTMLElement {
    const kcal = h('span', { class: 'row-kcal' });
    const c = () => resolve(item, o.lookup);
    const paint = () => {
      kcal.textContent = `${fmtInt(scale(c().per100, item.qty).kcal)} kcal`;
    };
    const cur = c();
    const qty = decimalInput({
      class: 'ref-qty',
      value: toInput(item.qty),
      'aria-label': `Quantità di ${cur.name} in ${cur.unit}`,
      onInput: () => {
        const v = parseDecimal(qty.value);
        const i = o.items.indexOf(item);
        if (!(v >= MIN_QTY && v <= LIMITS.qty) || i < 0) {
          bad.add(item);
          qty.setAttribute('aria-invalid', 'true');
          o.onChange();
          return;
        }
        bad.delete(item);
        qty.removeAttribute('aria-invalid');
        const next = withQty(item, v);
        o.items[i] = next;
        item = next;
        paint();
        servingNote.textContent = next.serving ? `${fmtCount(next.serving.count)} × ${next.serving.label}` : '';
        o.onChange();
      },
    });
    const servingNote = h('span', { class: 'muted ref-serving' }, item.serving ? `${fmtCount(item.serving.count)} × ${item.serving.label}` : '');
    // Quantità zero salvata dalle versioni precedenti (0,04 g arrotondati): va corretta prima di salvare.
    if (!(item.qty > 0)) {
      bad.add(item);
      qty.setAttribute('aria-invalid', 'true');
    }
    const li = h('li', { class: 'ref-row' },
      h('div', { class: 'ref-line' },
        h('span', { class: 'row-title' }, cur.name, item.kind === 'recipe' ? h('span', { class: 'ref-tag' }, ' · ricetta') : null),
        kcal,
        h('button', {
          type: 'button',
          class: 'icon-btn ref-remove',
          'aria-label': `Togli ${cur.name}`,
          onClick: () => {
            const i = o.items.indexOf(item);
            if (i >= 0) o.items.splice(i, 1);
            bad.delete(item);
            render();
            o.onChange();
          },
        }, '×'),
      ),
      h('div', { class: 'ref-line' },
        h('span', { class: 'ref-qty-wrap' }, qty, h('span', { class: 'unit' }, cur.unit)),
        servingNote,
      ),
      cur.missing ? h('p', { class: 'muted ref-note' }, 'Alimento eliminato: uso gli ultimi valori salvati.') : null,
    );
    paint();
    return li;
  }

  function render(): void {
    for (const b of [...bad]) if (!o.items.includes(b)) bad.delete(b);
    el.replaceChildren(o.items.length ? h('ul', { class: 'list ref-list' }, ...o.items.map(rowEl)) : h('p', { class: 'empty' }, o.empty));
  }

  render();
  return { el, render, invalid: () => bad.size > 0 };
}

/** Totale di un elenco di voci con i valori in uso. */
export function totalOf(items: ReadonlyArray<FoodRef & { kind?: RoutineItemKind }>, lookup: Lookup): Nutrients {
  const out: Nutrients = { kcal: 0, fat: 0, carbs: 0, protein: 0 };
  for (const i of items) {
    const n = scale(resolve(i, lookup).per100, i.qty);
    out.kcal += n.kcal;
    out.fat += n.fat;
    out.carbs += n.carbs;
    out.protein += n.protein;
  }
  return out;
}

/** Riga di riepilogo: kcal e macronutrienti, con un'etichetta. */
export function summaryLine(label: string, n: Nutrients, extra?: string): HTMLElement {
  return h('div', { class: 'ref-sum' },
    h('span', { class: 'ref-sum-label' }, label),
    h('span', { class: 'qty-kcal' }, `${fmtInt(n.kcal)} kcal`),
    macroMini(n),
    extra ? h('span', { class: 'muted' }, extra) : null,
  );
}
