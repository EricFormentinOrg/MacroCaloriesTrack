// Ricette: elenco ed editor. Una ricetta somma più alimenti; peso finale facoltativo, porzioni e preparazione.
// I valori seguono gli alimenti correnti (recipe.ts); nel diario la voce copia i valori del momento.
import { itemRow } from '../components.js';
import { fmtAmount, fmtG, fmtInt, parseDecimal, toInput } from '../format.js';
import type { Food, FoodRef, Recipe } from '../model.js';
import { refresh } from '../nav.js';
import { LIMITS, makeLookup, per100Of, recipeAsFood, recipeServing, recipeWeight, refreshRef } from '../recipe.js';
import type { Lookup } from '../recipe.js';
import * as repo from '../repo.js';
import { matchesAll, norm, tokens } from '../search.js';
import { confirmSheet, decimalInput, field, h, toast } from '../ui.js';
import { libraryNav } from './foods.js';
import { pickRef, refRows, summaryLine, totalOf } from './refs.js';

export interface AppData {
  /** Valori correnti; segue anche gli alimenti aggiunti con `adopt`. */
  lookup: Lookup;
  foods: Food[];
  recipes: Recipe[];
  /** Un alimento appena copiato dalla banca dati entra negli elenchi e nel lookup. */
  adopt: (f: Food) => void;
}

export async function appLookup(): Promise<AppData> {
  const [foods, recipes] = await Promise.all([repo.listFoods(), repo.listRecipes()]);
  const foodsById = new Map(foods.map((f) => [f.id, f]));
  const recipesById = new Map(recipes.map((r) => [r.id, r]));
  return {
    lookup: (ref) => makeLookup(foodsById, recipesById)(ref),
    foods,
    recipes,
    adopt: (f) => {
      if (!foodsById.has(f.id)) foods.push(f);
      foodsById.set(f.id, f);
    },
  };
}

export function recipeSub(r: Recipe, lookup: Lookup): string {
  const c = recipeAsFood(r, lookup);
  const s = recipeServing(r);
  return r.servings > 1
    ? `${r.servings} porzioni da ${fmtAmount(s.qty)} g, ${fmtInt((c.per100.kcal * s.qty) / 100)} kcal l’una`
    : `${fmtAmount(s.qty)} g, ${fmtInt((c.per100.kcal * s.qty) / 100)} kcal`;
}

export async function recipesView(): Promise<HTMLElement> {
  const { lookup, recipes: all } = await appLookup();
  let recipes = all;
  const results = h('div', { class: 'results' });
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Cerca', 'aria-label': 'Cerca ricetta', autocomplete: 'off', onInput: () => render() });

  const rowOf = (r: Recipe) => itemRow({
    title: r.name,
    sub: recipeSub(r, lookup),
    per100: recipeAsFood(r, lookup).per100,
    onPick: () => { location.hash = `#/ricetta/${r.id}`; },
    fav: {
      on: !!r.favorite,
      toggle: async () => {
        const next = await repo.setRecipeFavorite(r.id, !r.favorite);
        if (!next) return undefined;
        recipes = recipes.map((x) => (x.id === next.id ? next : x));
        if (!tokens(search.value).length) render();
        return !!next.favorite;
      },
    },
  });
  const group = (title: string, rs: Recipe[]) => h('section', { class: 'res-group' }, h('h2', { class: 'list-title' }, title), h('ul', { class: 'list' }, ...rs.map(rowOf)));

  function render(): void {
    if (!recipes.length) {
      results.replaceChildren(h('p', { class: 'empty' }, 'Una ricetta somma più alimenti: indichi le quantità, il peso finale se lo conosci e le porzioni. Poi la aggiungi al diario come un alimento, a porzioni o a grammi.'));
      return;
    }
    const toks = tokens(search.value);
    if (toks.length) {
      const hits = recipes.filter((r) => matchesAll(norm(r.name), toks));
      results.replaceChildren(hits.length ? h('ul', { class: 'list' }, ...hits.map(rowOf)) : h('p', { class: 'empty' }, `Nessuna ricetta trovata per “${search.value.trim()}”.`));
      return;
    }
    const favs = recipes.filter((r) => r.favorite);
    results.replaceChildren(...(favs.length ? [group('Preferite', favs)] : []), group(favs.length ? 'Tutte' : 'Le tue ricette', recipes));
  }
  render();

  return h('div', { class: 'view foods recipes' },
    h('header', { class: 'view-head' },
      h('h1', null, 'Ricette'),
      h('p', { class: 'muted' }, recipes.length === 1 ? '1 ricetta' : `${recipes.length} ricette`),
    ),
    libraryNav('ricette'),
    h('div', { class: 'search-row' },
      recipes.length ? search : null,
      h('a', { class: 'btn btn-secondary', href: '#/ricetta/nuova' }, 'Nuova ricetta'),
    ),
    results,
  );
}

export async function recipeEditView(id: string): Promise<HTMLElement> {
  const { lookup, foods, adopt } = await appLookup();
  const existing = id === 'nuova' ? undefined : await repo.getRecipe(id);
  if (id !== 'nuova' && !existing) {
    return h('div', { class: 'view' },
      h('a', { class: 'back', href: '#/ricette' }, '‹ Ricette'),
      h('p', { class: 'form-error' }, 'Ricetta non trovata: forse è stata eliminata su un altro dispositivo.'));
  }
  const items: FoodRef[] = existing ? existing.ingredients.map((i) => ({ ...i })) : [];

  const name = h('input', { type: 'text', maxlength: LIMITS.name, value: existing?.name ?? '', autocomplete: 'off', placeholder: 'Es. Pasta al pomodoro', onInput: () => errors.replaceChildren() });
  const weight = decimalInput({ value: existing?.finalWeight !== undefined ? toInput(existing.finalWeight) : '', onInput: () => paint() });
  const servings = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value: String(existing?.servings ?? 1), onInput: () => paint() });
  const instructions = h('textarea', { class: 'label-text recipe-steps', rows: 6, maxlength: LIMITS.instructions, placeholder: 'Facoltativo: passaggi, tempi, note.' });
  instructions.value = existing?.instructions ?? '';
  const summary = h('div', { class: 'ref-summary', 'aria-live': 'polite' });
  const errors = h('div', { class: 'errors', role: 'alert' });

  const rows = refRows({ items, lookup, onChange: () => paint(), empty: 'Nessun ingrediente: aggiungine almeno uno.' });

  function readServings(): number {
    const n = Number(servings.value.trim());
    return Number.isInteger(n) && n >= 1 && n <= LIMITS.servings ? n : NaN;
  }

  function readWeight(): number | undefined | null {
    if (!weight.value.trim()) return undefined;
    const w = parseDecimal(weight.value);
    return w >= 1 && w <= LIMITS.weight ? w : null;
  }

  function paint(): void {
    const sum = items.reduce((s, i) => s + i.qty, 0);
    weight.placeholder = sum > 0 ? `somma: ${fmtG(sum)} g` : '';
    const total = totalOf(items, lookup);
    const w = readWeight();
    const n = readServings();
    const kg = recipeWeight({ ingredients: items, finalWeight: w ?? undefined });
    const blocks: HTMLElement[] = [summaryLine('Totale', total, kg > 0 ? `${fmtG(kg)} g` : undefined)];
    if (kg > 0) {
      blocks.push(summaryLine('Per 100 g', per100Of(total, kg)));
      if (n > 1) blocks.push(summaryLine('Per porzione', per100Of(total, n * 100), `${fmtG(kg / n)} g`));
    }
    summary.replaceChildren(...(items.length ? blocks : []));
  }

  async function add(): Promise<void> {
    if (items.length >= LIMITS.ingredients) {
      toast(`Al massimo ${LIMITS.ingredients} ingredienti.`);
      return;
    }
    const p = await pickRef({ title: 'Aggiungi ingrediente', foods, lookup });
    if (!p) return;
    if (p.adopted) adopt(p.adopted);
    errors.replaceChildren();
    items.push(p.ref);
    rows.render();
    paint();
  }

  async function save(e: Event): Promise<void> {
    e.preventDefault();
    const errs: string[] = [];
    const n = name.value.trim();
    if (!n) errs.push('Scrivi il nome della ricetta.');
    if (!items.length) errs.push('Aggiungi almeno un ingrediente.');
    if (rows.invalid()) errs.push(`Correggi le quantità segnate: da 0,01 a ${fmtInt(LIMITS.qty)}.`);
    const w = readWeight();
    if (w === null) errs.push(`Il peso finale va da 1 a ${fmtInt(LIMITS.weight)} g, oppure lascialo vuoto.`);
    const s = readServings();
    if (Number.isNaN(s)) errs.push(`Le porzioni sono un numero intero da 1 a ${LIMITS.servings}.`);
    errors.replaceChildren(...errs.map((x) => h('p', null, x)));
    if (errs.length) return;
    // La copia di riserva dei valori si aggiorna a quelli correnti.
    const fresh = (await appLookup()).lookup;
    const r = await repo.saveRecipe({
      id: existing?.id,
      name: n,
      ingredients: items.map((i) => refreshRef(i, fresh)),
      finalWeight: w ?? undefined,
      servings: s,
      instructions: instructions.value.trim() || undefined,
    });
    toast(existing ? 'Ricetta salvata' : `Ricetta “${r.name}” creata`);
    location.hash = '#/ricette';
  }

  async function remove(): Promise<void> {
    if (!existing) return;
    const ok = await confirmSheet({ title: 'Eliminare la ricetta?', message: 'Le voci del diario già registrate restano. Le routine che la contengono useranno gli ultimi valori salvati.', confirm: 'Elimina', danger: true });
    if (!ok) return;
    const old = await repo.deleteRecipe(existing.id);
    location.hash = '#/ricette';
    toast('Ricetta eliminata', old ? { label: 'Annulla', run: async () => { await repo.restoreRecipe(old); refresh(); } } : undefined);
  }

  paint();
  return h('div', { class: 'view recipe-edit' },
    h('header', { class: 'view-head' },
      h('a', { class: 'back', href: '#/ricette' }, '‹ Ricette'),
      h('h1', null, existing ? 'Modifica ricetta' : 'Nuova ricetta'),
    ),
    h('form', { class: 'form', novalidate: true, onSubmit: (e: Event) => void save(e) },
      field('Nome', name),
      h('section', { class: 'form-section' },
        h('h2', null, 'Ingredienti'),
        rows.el,
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => void add() }, 'Aggiungi ingrediente'),
        h('p', { class: 'muted' }, 'Quantità da crude, come le pesi. I valori seguono gli alimenti: se ne correggi uno, la ricetta si aggiorna.'),
      ),
      h('div', { class: 'recipe-nums' },
        field('Peso finale (g)', weight, 'Facoltativo: pesa la preparazione finita, la cottura cambia il peso.'),
        field('Porzioni', servings),
      ),
      summary,
      field('Preparazione', instructions),
      errors,
      h('div', { class: 'form-actions' },
        existing ? h('button', { type: 'button', class: 'btn btn-danger-text', onClick: () => void remove() }, 'Elimina') : null,
        h('button', { type: 'submit', class: 'btn btn-primary' }, existing ? 'Salva' : 'Crea ricetta'),
      ),
    ),
  );
}
