import { catalogFood, rankFood, searchCatalog } from '../catalog.js';
import type { Catalog, CatalogItem } from '../catalog.js';
import { catalogSub, foodRow, itemRow, matchesFood, per100Label } from '../components.js';
import type { FavToggle } from '../components.js';
import { addDays, dayTitle, longDate, todayISO } from '../dates.js';
import { onDayChange } from '../dayWatch.js';
import { fmtG, fmtInt, fmtQty } from '../format.js';
import { planOn } from '../goals.js';
import { estimateIdPrefix, mealHistory } from '../mealHistory.js';
import type { FoodHabit, PastMeal } from '../mealHistory.js';
import { estimateLabel, mealLabel } from '../model.js';
import type { Entry, EntryServing, Food, Meal, Nutrients, Recipe, Routine, Serving, Unit } from '../model.js';
import { isBarcode, offFood, reviewNotes } from '../off.js';
import type { OffProduct } from '../off.js';
import { refresh } from '../nav.js';
import { scale } from '../nutrition.js';
import * as repo from '../repo.js';
import { makeLookup, recipeAsFood } from '../recipe.js';
import type { Lookup } from '../recipe.js';
import { matchesText, rank, tokens } from '../search.js';
import { sortedWeights } from '../stats.js';
import { OffError, loadCatalog, productOff, searchOff } from '../sources.js';
import { ICONS, h, icon, toast } from '../ui.js';
import type { Child } from '../ui.js';
import { FIT_HISTORY_DAYS, mealBudget, whatFits } from '../whatFits.js';
import { openDishPhoto, openDishText } from './dish.js';
import { setPendingDraft, setPendingName } from './foodEdit.js';
import { openQtySheet } from './qtySheet.js';
import { recipeSub } from './recipes.js';
import { openRoutineSheet, routineSub } from './routines.js';

type OffState =
  | { status: 'idle' }
  | { status: 'loading'; query: string }
  | { status: 'done'; query: string; products: OffProduct[]; count: number; note?: string; alt?: boolean }
  | { status: 'error'; query: string; message: string };

/** "Mangiati a pranzo", "Mangiati come spuntino". */
const MEAL_PREP: Record<Meal, string> = { breakfast: 'a colazione', lunch: 'a pranzo', dinner: 'a cena', snack: 'come spuntino' };
const MEAL_PLURAL: Record<Meal, string> = { breakfast: 'Colazioni', lunch: 'Pranzi', dinner: 'Cene', snack: 'Spuntini' };

/** "ieri", "lunedì 1 dicembre": per le frasi, con l'iniziale minuscola. */
const when = (d: string): string => {
  const t = dayTitle(d);
  return t.charAt(0).toLowerCase() + t.slice(1);
};

type Initial = { qty: number; serving?: EntryServing };

export async function addView(date: string, meal: Meal, openFoodId?: string): Promise<HTMLElement> {
  const [initialFoods, recent, recipes, routines, past, today, profile, goals, weights] = await Promise.all([
    repo.listFoods(),
    repo.recentUsage(30),
    repo.listRecipes(),
    repo.listRoutines(),
    repo.entriesBetween(addDays(date, -FIT_HISTORY_DAYS), addDays(date, -1)),
    repo.entriesFor(date),
    repo.getProfile(),
    repo.listPastGoals(),
    repo.listWeights(),
  ]);
  const plan = planOn(profile, goals, sortedWeights(weights), date);
  /** Voci del giorno, comprese quelle aggiunte da questa schermata. */
  const dayEntries = [...today];
  // Stesso pasto nei giorni scorsi: chi mangia spesso le stesse cose le ritrova in cima.
  const usual = mealHistory(past, meal, date);
  let foods = initialFoods;
  let byId = new Map(foods.map((f) => [f.id, f]));
  const recipeById = new Map(recipes.map((r) => [r.id, r]));
  // Valori correnti: le ricette seguono gli alimenti, anche quelli appena copiati dalla banca dati.
  const lookup: Lookup = (ref) => makeLookup(byId, recipeById)(ref);
  let query = '';
  let catalog: Catalog | undefined;
  let catalogError = '';
  let off: OffState = { status: 'idle' };

  const results = h('div', { class: 'results' });
  const search = h('input', {
    type: 'search',
    class: 'search',
    placeholder: 'Cerca un alimento o un codice a barre',
    'aria-label': 'Cerca alimento',
    autocomplete: 'off',
    enterkeyhint: 'search',
    onInput: () => {
      query = search.value;
      render();
    },
    onKeydown: (e: KeyboardEvent) => {
      // Invio avvia la ricerca remota solo quando quella locale non trova niente.
      const local = ['habit', 'mine', 'ch', 'recipes', 'routines'].map((src) => `.res-group[data-src="${src}"]`).join(', ');
      if (e.key === 'Enter' && query.trim() && !results.querySelector(local)) void runOff();
    },
  });

  function setFoods(next: Food[]): void {
    foods = next.sort((a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' }));
    byId = new Map(foods.map((f) => [f.id, f]));
  }

  function replaceFood(f: Food): void {
    setFoods([...foods.filter((x) => x.id !== f.id), f]);
  }

  /** Copia personale già esistente per un alimento esterno. */
  const adopted = (source: 'ch' | 'off', id: string): Food | undefined => foods.find((f) => f.source === source && f.sourceId === id);

  function favOf(f: Food): FavToggle {
    return {
      on: !!f.favorite,
      toggle: async () => {
        const next = await repo.setFavorite(f.id, !f.favorite);
        if (!next) return undefined;
        replaceFood(next);
        return !!next.favorite;
      },
    };
  }

  const group = (src: string, title: string, ...content: Child[]) =>
    h('section', { class: 'res-group', 'data-src': src }, h('h2', { class: 'list-title' }, title), ...content);
  const list = (rows: HTMLElement[]) => h('ul', { class: 'list' }, ...rows);
  const mineList = (fs: Food[]) => list(fs.map((f) => foodRow(f, pickFood, favOf(f))));
  const recipeRow = (r: Recipe) => itemRow({ title: r.name, sub: `Ricetta, ${recipeSub(r, lookup)}`, per100: recipeAsFood(r, lookup).per100, onPick: () => void pickRecipe(r) });
  const routineRow = (r: Routine) => itemRow({ title: r.name, sub: `Routine, ${routineSub(r, lookup)}`, onPick: () => void pickRoutine(r) });
  /** Alimenti e ricette mescolati (preferiti, recenti). */
  const mixedList = (xs: Array<Food | Recipe>) => list(xs.map((x) => ('ingredients' in x ? recipeRow(x) : foodRow(x, pickFood, favOf(x)))));

  function catalogRow(x: CatalogItem, toks: string[]): HTMLElement {
    return itemRow({
      title: x.name,
      sub: catalogSub(x, toks),
      per100: x.per100,
      onPick: () => void pickCatalog(x),
      fav: {
        on: false,
        toggle: async () => {
          const f = await repo.adoptFood({ ...catalogFood(x), source: 'ch', sourceId: x.id, favorite: true });
          replaceFood(f);
          toast('Aggiunto ai preferiti e ai tuoi alimenti');
          render();
          return true;
        },
      },
    });
  }

  function offRow(p: OffProduct): HTMLElement {
    // Dalla ricerca di riserva i valori arrivano solo con la scheda prodotto, al tocco.
    const notes = p.partial ? [] : reviewNotes(p);
    const detail = p.partial
      ? (p.complete ? per100Label(p.per100.kcal, p.unit) : 'valori alla scelta')
      : notes.length ? 'da controllare' : per100Label(p.per100.kcal, p.unit);
    const sub = [p.brand, detail].filter(Boolean).join(', ');
    return itemRow({
      title: p.name,
      sub,
      per100: p.per100,
      onPick: () => void pickOff(p),
      fav: notes.length || p.partial ? undefined : {
        on: false,
        toggle: async () => {
          const f = await repo.adoptFood({ ...offFood(p), per100: p.per100 as Nutrients, favorite: true });
          replaceFood(f);
          toast('Aggiunto ai preferiti e ai tuoi alimenti');
          render();
          return true;
        },
      },
    });
  }

  /** Valori correnti di un alimento o di una ricetta dello storico; senza, quelli registrati nella voce. */
  function habitPer100(x: FoodHabit): Nutrients {
    const f = byId.get(x.key);
    const r = f ? undefined : recipeById.get(x.key);
    return f ? f.per100 : r ? recipeAsFood(r, lookup).per100 : x.last.per100;
  }

  /** Alimento mangiato a questo pasto nei giorni scorsi, con l'ultima quantità. */
  function habitRow(x: FoodHabit): HTMLElement {
    const e = x.last;
    const f = byId.get(x.key);
    const r = f ? undefined : recipeById.get(x.key);
    const times = x.days === 1 ? '1 volta' : `${x.days} volte`;
    // Senza alimento o ricetta dietro (stima, alimento eliminato) si riaggiunge con i valori registrati.
    const kind = r ? 'Ricetta' : !f && e.estimate ? estimateLabel(e.estimate) : undefined;
    return itemRow({
      title: e.name,
      sub: [kind, e.brand, `${times}, l’ultima ${when(e.date)}: ${fmtQty(e)}`].filter(Boolean).join(', '),
      per100: habitPer100(x),
      onPick: () => void pickHabit(x),
      fav: f ? favOf(f) : undefined,
    });
  }

  /** Pasto intero di un giorno scorso, da aggiungere tutto insieme. */
  function pastMealRow(m: PastMeal, title = `${dayTitle(m.date)}, ${fmtInt(m.kcal)} kcal`): HTMLElement {
    const names = m.entries.map((e) => e.name).join(', ');
    const again = m.repeats === 0 ? '' : m.repeats === 1 ? ' Uguale anche un altro giorno.' : ` Uguale anche altri ${m.repeats} giorni.`;
    return h('li', { class: 'past-meal' },
      h('span', { class: 'past-meal-main' },
        h('span', { class: 'row-title' }, title),
        h('span', { class: 'row-sub' }, `${names}.${again}`),
      ),
      h('button', {
        type: 'button',
        class: 'btn btn-secondary past-meal-add',
        'aria-label': `Aggiungi tutto: ${mealLabel(m.entries[0].meal).toLowerCase()} di ${when(m.date)}`,
        onClick: () => void addPastMeal(m),
      }, 'Aggiungi tutto'),
    );
  }

  const fitBox = h('details', { class: 'res-group fit', 'data-src': 'fit' });

  /** "Cosa ci sta ancora": chiuso finché non lo apri; si aggiorna quando aggiungi qualcosa da qui. */
  function paintFit(): void {
    // Nei giorni passati si registra ciò che si è mangiato: non c'è niente da scegliere.
    const b = plan && date >= todayISO() ? mealBudget(plan.targets, dayEntries, past, meal) : undefined;
    const r = b && b.left.kcal > 0 ? whatFits(b, dayEntries, past, meal, date, (x) => scale(habitPer100(x), x.last.qty)) : undefined;
    fitBox.hidden = !r?.candidates;
    if (!b || !r?.candidates) return;
    const amounts = (a: { kcal: number; protein: number }): string => `${fmtInt(a.kcal)} kcal${a.protein >= 0.5 ? ` e ${fmtInt(a.protein)} g di proteine` : ''}`;
    const usually = (ms: ReadonlyArray<Meal>, or: string): string => ms.map((m) => MEAL_PREP[m]).join(` ${or} `);
    const room = b.kcal >= 1;
    const text = [
      `Restano ${amounts(b.left)}.`,
      b.left.protein < 0.5 ? 'Le proteine del giorno ci sono già.' : '',
      !b.reserved.length ? '' : room
        ? `Tolto quello che mangi di solito ${usually(b.reserved, 'e')}, qui ci stanno circa ${amounts(b)}.`
        : `Quello che mangi di solito ${usually(b.reserved, 'e')} le occupa tutte.`,
    ].filter(Boolean).join(' ');
    const rows = [
      ...r.foods.map((x) => itemRow({
        title: x.item.last.name,
        sub: `${fmtQty(x.item.last)}: ${fmtInt(x.kcal)} kcal, ${fmtG(x.protein)} g di proteine`,
        onPick: () => void pickHabit(x.item),
      })),
      ...r.meals.map((x) => pastMealRow(x.item, `${mealLabel(x.item.entries[0].meal)} di ${when(x.item.date)}, ${fmtInt(x.kcal)} kcal, ${fmtG(x.protein)} g di proteine`)),
    ];
    const twins: Meal[] = meal === 'lunch' || meal === 'dinner' ? ['lunch', 'dinner'] : [meal];
    fitBox.replaceChildren(
      h('summary', null, 'Cosa ci sta ancora', h('span', { class: 'fit-room' }, room ? `${b.reserved.length ? 'circa ' : ''}${fmtInt(b.kcal)} kcal` : 'niente spazio')),
      h('p', { class: 'muted' }, text),
      ...(rows.length ? [list(rows)] : room ? [h('p', { class: 'empty' }, `Niente di quello che mangi di solito ${usually(twins, 'o')} sta in ${fmtInt(b.kcal)} kcal.`)] : []),
    );
  }

  /** Voce aggiunta restando in questa schermata: cambia quello che resta. */
  function noted(e: Entry): void {
    dayEntries.push(e);
    paintFit();
  }

  const habitMatches = (x: FoodHabit, toks: ReadonlyArray<string>): boolean => {
    const f = byId.get(x.key);
    return matchesText(`${x.last.name} ${x.last.brand ?? ''}`, toks) || (!!f && matchesFood(f, toks, catalog));
  };

  function offSection(toks: string[]): HTMLElement {
    const q = query.trim();
    const barcode = isBarcode(q);
    const cta = h('button', { type: 'button', class: 'btn btn-secondary off-cta', onClick: () => void runOff() },
      barcode ? 'Cerca il codice a barre su Open Food Facts' : `Cerca “${q}” su Open Food Facts`);
    const hint = h('p', { class: 'muted off-hint' }, 'Prodotti confezionati. La ricerca invia il testo a Open Food Facts.');
    if (off.status === 'idle' || off.query !== q) return group('off', 'Open Food Facts', cta, hint);
    if (off.status === 'loading') return group('off', 'Open Food Facts', h('p', { class: 'empty', role: 'status' }, 'Ricerca in corso…'));
    if (off.status === 'error') return group('off', 'Open Food Facts', h('p', { class: 'form-error', role: 'alert' }, off.message), cta);
    const products = off.products;
    const saved = foods.filter((f) => f.source === 'off' && products.some((p) => p.code === f.sourceId));
    const mine = new Set(saved.map((f) => f.sourceId));
    const fresh = products.filter((p) => !mine.has(p.code));
    // Già salvati ma non trovati qui sopra (es. rinominati): senza la riga non si potrebbero scegliere.
    const hidden = saved.filter((f) => !matchesFood(f, toks, catalog));
    const ranked = barcode ? fresh : [...fresh].sort((a, b) => rank(b.name, toks) - rank(a.name, toks));
    const more = off.count > off.products.length ? ` Mostrati i primi ${fmtInt(off.products.length)} di ${fmtInt(off.count)}: aggiungi parole per restringere.` : '';
    return group('off', 'Open Food Facts',
      off.note ? h('p', { class: 'muted' }, off.note) : null,
      off.alt ? h('p', { class: 'muted off-alt' }, 'La ricerca principale di Open Food Facts non risponde: risultati dal loro motore di ricerca alternativo. I valori arrivano quando scegli un prodotto.') : null,
      ranked.length
        ? list(ranked.map(offRow))
        : products.length ? null : h('p', { class: 'empty' }, 'Nessun prodotto trovato.'),
      saved.length ? h('p', { class: 'muted off-saved' }, hidden.length ? 'Già tra i tuoi alimenti:' : 'I prodotti già tra i tuoi alimenti sono qui sopra.') : null,
      hidden.length ? mineList(hidden) : null,
      ...(more ? [h('p', { class: 'muted' }, more.trim())] : []),
    );
  }

  async function runOff(): Promise<void> {
    const q = query.trim();
    if (!q || off.status === 'loading') return;
    off = { status: 'loading', query: q };
    render();
    try {
      const r = isBarcode(q) ? await productOff(q) : await searchOff(q);
      off = { status: 'done', query: q, products: r.products, count: r.count, note: r.stale, alt: r.alt };
    } catch (e) {
      off = { status: 'error', query: q, message: e instanceof OffError ? e.message : 'Ricerca su Open Food Facts non riuscita.' };
      if (!(e instanceof OffError)) console.error(e);
    }
    if (query.trim() === q) render();
  }

  function render(): void {
    const toks = tokens(query);
    const blocks: Node[] = [];
    const habitTitle = `Mangiati ${MEAL_PREP[meal]} di recente`;
    if (!toks.length) {
      paintFit();
      blocks.push(fitBox);
      if (routines.length) blocks.push(group('routines', 'Routine', list(routines.map(routineRow))));
      if (usual.foods.length) blocks.push(group('habit', habitTitle, list(usual.foods.map(habitRow))));
      if (usual.meals.length) blocks.push(group('past-meals', `${MEAL_PLURAL[meal]} dei giorni scorsi`, list(usual.meals.map((m) => pastMealRow(m)))));
      const favs: Array<Food | Recipe> = [...recipes.filter((r) => r.favorite), ...foods.filter((f) => f.favorite)];
      if (favs.length) blocks.push(group('fav', 'Preferiti', mixedList(favs)));
      // Senza ripetere quelli già proposti per questo pasto.
      const shown = new Set(usual.foods.map((x) => x.key));
      const rec = [...recent.keys()].filter((id) => !shown.has(id)).map((id) => byId.get(id) ?? recipeById.get(id)).filter((x): x is Food | Recipe => !!x).slice(0, 12);
      if (rec.length) blocks.push(group('recent', 'Usati di recente', mixedList(rec)));
      if (recipes.length) blocks.push(group('recipes-all', 'Le tue ricette', list(recipes.map(recipeRow))));
      if (foods.length) blocks.push(group('all', 'Tutti i tuoi alimenti', mineList(foods)));
      else if (!usual.foods.length) blocks.push(h('p', { class: 'empty' }, 'Cerca un alimento: oltre ai tuoi trovi gli alimenti generici della banca dati svizzera e i prodotti confezionati di Open Food Facts. Puoi anche crearne uno copiando i valori dall’etichetta.'));
    } else {
      const rts = routines.filter((r) => matchesText(r.name, toks));
      if (rts.length) blocks.push(group('routines', 'Routine', list(rts.map(routineRow))));
      const habits = usual.foods.filter((x) => habitMatches(x, toks));
      if (habits.length) blocks.push(group('habit', habitTitle, list(habits.map(habitRow))));
      const shown = new Set(habits.map((x) => x.key));
      const rcs = recipes.filter((r) => !shown.has(r.id) && matchesText(r.name, toks)).sort((a, b) => rank(b.name, toks) - rank(a.name, toks));
      if (rcs.length) blocks.push(group('recipes', 'Le tue ricette', list(rcs.map(recipeRow))));
      const mine = foods.filter((f) => !shown.has(f.id) && matchesFood(f, toks, catalog)).sort((a, b) => rankFood(b, toks, catalog) - rankFood(a, toks, catalog));
      if (mine.length) blocks.push(group('mine', 'I tuoi alimenti', mineList(mine)));
      if (catalog) {
        const taken = new Set(foods.filter((f) => f.source === 'ch' && f.sourceId).map((f) => f.sourceId as string));
        const hits = searchCatalog(catalog.items, toks, 40, taken);
        if (hits.length) blocks.push(group('ch', 'Banca dati svizzera', list(hits.map((x) => catalogRow(x, toks)))));
      } else if (catalogError) {
        blocks.push(h('p', { class: 'form-error' }, `Banca dati degli alimenti non disponibile: ${catalogError}`));
      }
      if (!blocks.length) blocks.push(h('p', { class: 'empty' }, `Niente tra i tuoi alimenti e nella banca dati per “${query.trim()}”.`));
      blocks.push(offSection(toks));
    }
    results.replaceChildren(...blocks);
  }

  interface Pickable { name: string; brand?: string; unit: Unit; per100: Nutrients; servings: Serving[] }

  /** Ultima quantità usata per un alimento, a qualunque pasto. */
  const lastUse = (id: string): Initial | undefined => {
    const e = recent.get(id);
    return e ? { qty: e.qty, serving: e.serving } : undefined;
  };

  /** Foglio quantità; restituisce l'esito solo se l'utente conferma. */
  function askQty(x: Pickable, initial?: Initial) {
    return openQtySheet({
      title: x.name,
      brand: x.brand,
      unit: x.unit,
      per100: x.per100,
      servings: x.servings,
      meal,
      // Proponi l'ultima quantità usata: chi mangia lo stesso yogurt ogni mattina non la riscrive.
      initial: initial ?? { qty: 100 },
      confirmLabel: 'Aggiungi',
    });
  }

  async function addFood(f: Food, res: { meal: Meal; qty: number; serving?: EntryServing }): Promise<void> {
    const e = await repo.addEntry(date, res.meal, f, res.qty, res.serving);
    recent.set(f.id, e);
    noted(e);
    toast(`Aggiunto a ${mealLabel(res.meal)}`);
  }

  /** Ricetta: si aggiunge come un alimento (porzioni o grammi), con i valori calcolati adesso. */
  async function pickRecipe(r: Recipe, initial?: Initial): Promise<void> {
    const c = recipeAsFood(r, lookup);
    const portion = c.servings[0];
    const res = await askQty({ name: r.name, unit: 'g', per100: c.per100, servings: [...c.servings] },
      initial ?? lastUse(r.id) ?? (portion ? { qty: portion.qty, serving: { ...portion, count: 1 } } : { qty: 100 }));
    if (!res || res === 'delete') return;
    const [e] = await repo.addEntries([{ date, meal: res.meal, foodId: r.id, name: r.name, unit: 'g', qty: res.qty, per100: c.per100, serving: res.serving }]);
    recent.set(r.id, e);
    noted(e);
    toast(`Aggiunto a ${mealLabel(res.meal)}`);
  }

  async function pickRoutine(r: Routine): Promise<void> {
    added(await openRoutineSheet(r, date, meal));
  }

  async function pickFood(f: Food, initial: Initial | undefined = lastUse(f.id)): Promise<void> {
    const res = await askQty(f, initial);
    if (!res || res === 'delete') return;
    await addFood(f, res);
  }

  /** Dallo storico del pasto: quantità dell'ultima volta a questo pasto. */
  async function pickHabit(x: FoodHabit): Promise<void> {
    const e = x.last;
    const initial: Initial = { qty: e.qty, serving: e.serving };
    const f = byId.get(x.key);
    if (f) return pickFood(f, initial);
    const r = recipeById.get(x.key);
    if (r) return pickRecipe(r, initial);
    // Piatto stimato (foto o descrizione) o alimento eliminato: si riaggiunge con i valori registrati l'ultima volta.
    const res = await openQtySheet({
      title: e.name,
      brand: e.brand,
      unit: e.unit,
      per100: e.per100,
      servings: [],
      meal,
      initial,
      confirmLabel: 'Aggiungi',
    });
    if (!res || res === 'delete') return;
    // Le stime hanno un id sintetico ("foto:…", "testo:…") diverso per ogni voce.
    const prefix = estimateIdPrefix(e.foodId);
    const [added1] = await repo.addEntries([{
      date,
      meal: res.meal,
      foodId: prefix ? `${prefix}:${crypto.randomUUID()}` : e.foodId,
      name: e.name,
      brand: e.brand,
      unit: e.unit,
      qty: res.qty,
      per100: e.per100,
      serving: res.serving,
      estimate: e.estimate,
    }]);
    noted(added1);
    toast(`Aggiunto a ${mealLabel(res.meal)}`);
  }

  /** Pasto intero di un giorno scorso: copie delle voci con i valori registrati, poi il diario con "Annulla". */
  async function addPastMeal(m: PastMeal): Promise<void> {
    added(await repo.copyEntries(m.entries, date, meal));
  }

  async function pickCatalog(x: CatalogItem): Promise<void> {
    const own = adopted('ch', x.id);
    if (own) return pickFood(own);
    const base = catalogFood(x);
    const res = await askQty(base);
    if (!res || res === 'delete') return;
    // Primo uso: copia tra gli alimenti personali, poi registra.
    const f = await repo.adoptFood({ ...base, source: 'ch', sourceId: x.id });
    replaceFood(f);
    await addFood(f, res);
    render();
  }

  async function pickOff(found: OffProduct): Promise<void> {
    const own = adopted('off', found.code);
    if (own) return pickFood(own);
    let p = found;
    if (p.partial) {
      // Risultato della ricerca di riserva: valori dalla scheda prodotto (in cache per 30 giorni).
      try {
        const r = await productOff(p.code);
        if (!r.products[0]) {
          toast('Prodotto non più presente su Open Food Facts.');
          return;
        }
        p = r.products[0];
      } catch (e) {
        toast(e instanceof OffError ? e.message : 'Valori del prodotto non disponibili: riprova.');
        if (!(e instanceof OffError)) console.error(e);
        return;
      }
    }
    const base = offFood(p);
    const notes = reviewNotes(p);
    if (notes.length) {
      // Valori incompleti o incoerenti: prima si controllano nell'editor, poi si registra.
      setPendingDraft({ ...base, notes });
      location.hash = `#/alimento/nuovo/${date}/${meal}`;
      return;
    }
    const pick: Pickable = { ...base, per100: base.per100 as Nutrients };
    const res = await askQty(pick);
    if (!res || res === 'delete') return;
    const f = await repo.adoptFood({ ...pick, source: 'off', sourceId: p.code });
    replaceFood(f);
    await addFood(f, res);
    render();
  }

  /** Dopo una stima confermata: torna al diario con "Annulla" nel toast. */
  function added(entries: Entry[] | undefined): void {
    if (!entries?.length) return;
    location.hash = `#/diario/${date}`;
    toast(entries.length === 1 ? `Aggiunta 1 voce a ${mealLabel(meal)}` : `Aggiunte ${entries.length} voci a ${mealLabel(meal)}`, {
      label: 'Annulla',
      run: async () => {
        await repo.deleteEntries(entries);
        refresh();
      },
    });
  }

  // Senza "capture": su iPhone si sceglie tra fotocamera e libreria.
  const photoInput = h('input', {
    type: 'file',
    accept: 'image/*',
    class: 'sr-only',
    tabindex: '-1',
    'aria-hidden': 'true',
    onChange: async () => {
      const file = photoInput.files?.[0];
      photoInput.value = '';
      if (!file) return;
      added(await openDishPhoto(file, date, meal));
    },
  });

  render();
  loadCatalog().then(
    (c) => {
      catalog = c;
      if (tokens(query).length) render();
    },
    (e: unknown) => {
      catalogError = e instanceof Error ? e.message : String(e);
      if (tokens(query).length) render();
    },
  );

  if (openFoodId) {
    // Arrivo dalla creazione di un alimento: apri subito la quantità, poi pulisci l'URL.
    history.replaceState(null, '', `#/aggiungi/${date}/${meal}`);
    const f = byId.get(openFoodId);
    if (f) setTimeout(() => void pickFood(f), 0);
  }

  // App rimasta aperta oltre la mezzanotte: il giorno di arrivo non cambia da solo (chi finisce di registrare la
  // cena vuole ieri), ma va detto quale è.
  const dayLabel = () => (dayTitle(date) === 'Oggi' ? 'Oggi' : longDate(date));
  const day = h('p', { class: 'muted' }, dayLabel());
  const dayNotice = h('p', { class: 'warn day-notice', role: 'status', hidden: true });
  const stopWatch = onDayChange((today, before) => {
    if (!view.isConnected) {
      stopWatch();
      return;
    }
    day.textContent = dayLabel();
    if (date !== before) return;
    dayNotice.replaceChildren(
      `È iniziato un nuovo giorno: stai aggiungendo a ${when(date)}. `,
      h('a', { href: `#/aggiungi/${today}/${meal}` }, 'Passa a oggi'),
    );
    dayNotice.hidden = false;
  });

  const view = h('div', { class: 'view add' },
    h('header', { class: 'view-head' },
      h('a', { class: 'back', href: `#/diario/${date}` }, '‹ Diario'),
      h('h1', null, `Aggiungi a ${mealLabel(meal)}`),
      day,
    ),
    dayNotice,
    h('div', { class: 'search-row' },
      search,
      h('div', { class: 'add-actions' },
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: () => photoInput.click() }, icon(ICONS.camera), 'Foto del piatto'),
        h('button', { type: 'button', class: 'btn btn-secondary', onClick: async () => added(await openDishText(date, meal)) }, icon(ICONS.text), 'Descrivi il pasto'),
        h('a', { class: 'btn btn-secondary add-create', href: `#/alimento/nuovo/${date}/${meal}`, onClick: () => setPendingName(query.trim()) }, 'Crea un alimento'),
      ),
      photoInput,
    ),
    results,
  );
  return view;
}
