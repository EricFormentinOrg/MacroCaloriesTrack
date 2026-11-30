// Routine: gruppi di alimenti con le loro quantità (es. la colazione di sempre), da aggiungere insieme
// a un pasto con un foglio di conferma. Elenco, editor e "Salva come routine" da un pasto del diario.
import { itemRow } from '../components.js';
import { fmtInt } from '../format.js';
import { mealLabel } from '../model.js';
import type { Entry, Meal, Routine, RoutineItem } from '../model.js';
import { refresh } from '../nav.js';
import { LIMITS, refreshRef, resolve, routineFromEntries } from '../recipe.js';
import type { Lookup } from '../recipe.js';
import * as repo from '../repo.js';
import { confirmSheet, field, h, openSheet, toast } from '../ui.js';
import { libraryNav } from './foods.js';
import { appLookup } from './recipes.js';
import { pickRef, refRows, summaryLine, totalOf } from './refs.js';

const count = (n: number): string => (n === 1 ? '1 alimento' : `${n} alimenti`);

export function routineSub(r: Routine, lookup: Lookup): string {
  return `${count(r.items.length)}, ${fmtInt(totalOf(r.items, lookup).kcal)} kcal`;
}

export async function routinesView(): Promise<HTMLElement> {
  const { lookup } = await appLookup();
  const routines = await repo.listRoutines();
  return h('div', { class: 'view foods routines' },
    h('header', { class: 'view-head' },
      h('h1', null, 'Routine'),
      h('p', { class: 'muted' }, routines.length === 1 ? '1 routine' : `${routines.length} routine`),
    ),
    libraryNav('routine'),
    h('div', { class: 'search-row' }, h('a', { class: 'btn btn-secondary', href: '#/routine/nuova' }, 'Nuova routine')),
    routines.length
      ? h('ul', { class: 'list' }, ...routines.map((r) => itemRow({
        title: r.name,
        sub: routineSub(r, lookup),
        per100: undefined,
        onPick: () => { location.hash = `#/routine/${r.id}`; },
      })))
      : h('p', { class: 'empty' }, 'Una routine è un gruppo di alimenti che mangi spesso insieme, con le loro quantità: la aggiungi a un pasto con un tocco. Puoi crearla qui o da un pasto del diario: icona di copia del pasto, poi “Salva come routine”.'),
  );
}

export async function routineEditView(id: string): Promise<HTMLElement> {
  const { lookup, foods, recipes, adopt } = await appLookup();
  const existing = id === 'nuova' ? undefined : await repo.getRoutine(id);
  if (id !== 'nuova' && !existing) {
    return h('div', { class: 'view' },
      h('a', { class: 'back', href: '#/routine' }, '‹ Routine'),
      h('p', { class: 'form-error' }, 'Routine non trovata: forse è stata eliminata su un altro dispositivo.'));
  }
  const items: RoutineItem[] = existing ? existing.items.map((i) => ({ ...i })) : [];
  const name = h('input', { type: 'text', maxlength: LIMITS.name, value: existing?.name ?? '', autocomplete: 'off', placeholder: 'Es. Colazione di sempre', onInput: () => errors.replaceChildren() });
  const summary = h('div', { class: 'ref-summary', 'aria-live': 'polite' });
  const errors = h('div', { class: 'errors', role: 'alert' });
  const paint = () => summary.replaceChildren(...(items.length ? [summaryLine('Totale', totalOf(items, lookup))] : []));
  const rows = refRows({ items, lookup, onChange: paint, empty: 'Nessun alimento: aggiungine almeno uno.' });

  async function add(): Promise<void> {
    if (items.length >= LIMITS.items) {
      toast(`Al massimo ${LIMITS.items} alimenti.`);
      return;
    }
    const p = await pickRef({ title: 'Aggiungi alla routine', foods, recipes, lookup });
    if (!p) return;
    if (p.adopted) adopt(p.adopted);
    errors.replaceChildren();
    items.push({ kind: p.kind, ...p.ref });
    rows.render();
    paint();
  }

  async function save(e: Event): Promise<void> {
    e.preventDefault();
    const errs: string[] = [];
    const n = name.value.trim();
    if (!n) errs.push('Scrivi il nome della routine.');
    if (!items.length) errs.push('Aggiungi almeno un alimento.');
    if (rows.invalid()) errs.push(`Correggi le quantità segnate: da più di 0 a ${fmtInt(LIMITS.qty)}.`);
    errors.replaceChildren(...errs.map((x) => h('p', null, x)));
    if (errs.length) return;
    const fresh = (await appLookup()).lookup;
    await repo.saveRoutine({ id: existing?.id, name: n, items: items.map((i) => refreshRef(i, fresh)) });
    toast(existing ? 'Routine salvata' : `Routine “${n}” creata`);
    location.hash = '#/routine';
  }

  async function remove(): Promise<void> {
    if (!existing) return;
    const ok = await confirmSheet({ title: 'Eliminare la routine?', message: 'Le voci del diario già registrate restano.', confirm: 'Elimina', danger: true });
    if (!ok) return;
    const old = await repo.deleteRoutine(existing.id);
    location.hash = '#/routine';
    toast('Routine eliminata', old ? { label: 'Annulla', run: async () => { await repo.restoreRoutine(old); refresh(); } } : undefined);
  }

  paint();
  return h('div', { class: 'view routine-edit' },
    h('header', { class: 'view-head' },
      h('a', { class: 'back', href: '#/routine' }, '‹ Routine'),
      h('h1', null, existing ? 'Modifica routine' : 'Nuova routine'),
    ),
    h('form', { class: 'form', novalidate: true, onSubmit: (e: Event) => void save(e) },
      field('Nome', name),
      h('section', { class: 'form-section' },
        h('h2', null, 'Alimenti'),
        rows.el,
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => void add() }, 'Aggiungi alimento o ricetta'),
        h('p', { class: 'muted' }, 'Quando aggiungi la routine a un pasto puoi ancora cambiare le quantità di quella volta.'),
      ),
      summary,
      errors,
      h('div', { class: 'form-actions' },
        existing ? h('button', { type: 'button', class: 'btn btn-danger-text', onClick: () => void remove() }, 'Elimina') : null,
        h('button', { type: 'submit', class: 'btn btn-primary' }, existing ? 'Salva' : 'Crea routine'),
      ),
    ),
  );
}

/**
 * Foglio di conferma: le voci della routine con le quantità già compilate, modificabili solo per questa
 * volta. Restituisce le voci aggiunte al diario (per l'annullamento).
 */
export async function openRoutineSheet(routine: Routine, date: string, meal: Meal): Promise<Entry[] | undefined> {
  const { lookup } = await appLookup();
  const items: RoutineItem[] = routine.items.map((i) => ({ ...i }));
  return openSheet<Entry[]>(routine.name, (close) => {
    const total = h('div', { class: 'ref-summary', 'aria-live': 'polite' });
    const error = h('p', { class: 'form-error', role: 'alert' });
    const add: HTMLButtonElement = h('button', { type: 'button', class: 'btn btn-primary', onClick: () => void confirm() }, `Aggiungi a ${mealLabel(meal)}`);
    const paint = () => {
      total.replaceChildren(summaryLine('Totale', totalOf(items, lookup)));
      const invalid = rows.invalid();
      add.disabled = !items.length || invalid;
      error.textContent = invalid ? 'Correggi le quantità segnate.' : '';
    };
    const rows = refRows({ items, lookup, onChange: paint, empty: 'Hai tolto tutte le voci.' });

    async function confirm(): Promise<void> {
      if (!items.length || rows.invalid()) return;
      add.disabled = true;
      // Valori e nomi correnti; la voce di diario li copia (le modifiche future non la toccano).
      const entries: repo.NewEntry[] = items.map((i) => {
        const c = resolve(i, lookup);
        return { date, meal, foodId: i.refId, name: c.name, brand: c.brand, unit: c.unit, qty: i.qty, per100: c.per100, serving: i.serving };
      });
      close(await repo.addEntries(entries));
    }

    paint();
    return h('div', { class: 'routine-sheet' },
      h('div', { class: 'sheet-head' },
        h('h2', { class: 'sheet-title' }, routine.name),
        h('p', { class: 'muted' }, `Per ${mealLabel(meal).toLowerCase()}. Puoi cambiare le quantità o togliere una voce solo per questa volta.`),
      ),
      rows.el,
      total,
      error,
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => close() }, 'Annulla'),
        add,
      ),
    );
  });
}

/** "Salva come routine" da un pasto del diario: stesse voci e quantità, con un nome. */
export async function saveMealAsRoutine(entries: ReadonlyArray<Entry>, meal: Meal): Promise<void> {
  const recipes = await repo.listRecipes();
  const items = routineFromEntries(entries, new Set(recipes.map((r) => r.id)));
  if (!items.length) return;
  const n = await openSheet<string>('Salva come routine', (close) => {
    const input = h('input', { type: 'text', maxlength: LIMITS.name, value: mealLabel(meal), autocomplete: 'off', autofocus: true, 'aria-label': 'Nome della routine' });
    const error = h('p', { class: 'form-error', role: 'alert' });
    return h('form', {
      class: 'qty-form',
      novalidate: true,
      onSubmit: (e: Event) => {
        e.preventDefault();
        const v = input.value.trim();
        if (!v) {
          error.textContent = 'Scrivi un nome per la routine.';
          return;
        }
        close(v);
      },
    },
      h('div', { class: 'sheet-head' },
        h('h2', { class: 'sheet-title' }, 'Salva come routine'),
        h('p', { class: 'muted' }, `${count(items.length)} con le stesse quantità. La ritrovi in Aggiungi, per qualunque pasto.`),
      ),
      field('Nome', input),
      error,
      h('div', { class: 'sheet-actions' },
        h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => close() }, 'Annulla'),
        h('button', { type: 'submit', class: 'btn btn-primary' }, 'Salva'),
      ),
    );
  });
  if (!n) return;
  const { lookup } = await appLookup();
  await repo.saveRoutine({ name: n, items: items.map((i) => refreshRef(i, lookup)) });
  toast(`Routine “${n}” salvata`);
}
