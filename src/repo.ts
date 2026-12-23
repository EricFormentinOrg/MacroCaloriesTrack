import { assertValid } from './backup.js';
import type { BackupData } from './backup.js';
import { isBackupDue } from './backupReminder.js';
import type { BackupMarks } from './backupReminder.js';
import { todayISO } from './dates.js';
import * as db from './db.js';
import { closedGoal } from './goals.js';
import { mergeById, pickNewer } from './merge.js';
import { clean } from './model.js';
import type { Entry, EntryServing, Estimate, Food, FoodRef, FoodSource, Meal, Nutrients, PastGoal, Profile, Recipe, Routine, RoutineItem, Serving, Unit, Weight } from './model.js';

const now = (): number => Date.now();
const newId = (): string => crypto.randomUUID();
const alive = <T extends { deleted?: boolean }>(x: T | undefined): x is T => !!x && !x.deleted;

export async function ensureMeta(): Promise<db.Meta> {
  const m = (await db.get('kv', 'meta')) as db.Meta | undefined;
  if (m) return m;
  const meta: db.Meta = { id: 'meta', deviceId: newId(), createdAt: now() };
  await db.put('kv', meta);
  return meta;
}

// ---- Alimenti

export async function listFoods(): Promise<Food[]> {
  const all = await db.getAll('foods');
  return all.filter((f) => !f.deleted).sort((a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' }));
}

export async function getFood(id: string): Promise<Food | undefined> {
  const f = await db.get('foods', id);
  return alive(f) ? f : undefined;
}

export interface FoodInput {
  id?: string;
  name: string;
  brand?: string;
  barcode?: string;
  unit: Unit;
  per100: Nutrients;
  servings: Serving[];
  source?: FoodSource;
  sourceId?: string;
  favorite?: boolean;
}

export async function saveFood(input: FoodInput): Promise<Food> {
  const existing = input.id ? await db.get('foods', input.id) : undefined;
  const t = now();
  // La provenienza resta quella della prima copia, anche dopo una modifica dei valori.
  const source = existing?.source ?? input.source ?? 'custom';
  const favorite = input.favorite ?? existing?.favorite;
  const food: Food = clean({
    id: existing?.id ?? newId(),
    createdAt: existing?.createdAt ?? t,
    updatedAt: t,
    source,
    sourceId: source === 'custom' ? undefined : existing?.sourceId ?? input.sourceId,
    favorite: favorite ? true : undefined,
    name: input.name,
    brand: input.brand,
    barcode: input.barcode,
    unit: input.unit,
    per100: clean(input.per100),
    servings: input.servings,
  });
  assertValid('foods', [food]);
  await db.put('foods', food);
  return food;
}

/** Copia personale ancora attiva di un alimento della banca dati o di Open Food Facts. */
export async function findBySource(source: Exclude<FoodSource, 'custom'>, sourceId: string): Promise<Food | undefined> {
  return (await db.getAll('foods')).find((f) => !f.deleted && f.source === source && f.sourceId === sourceId);
}

/**
 * Primo uso di un alimento esterno: lo copia tra gli alimenti personali, così lo storico
 * e le modifiche restano stabili. Se la copia esiste già, restituisce quella.
 */
export async function adoptFood(input: FoodInput & { source: Exclude<FoodSource, 'custom'>; sourceId: string }): Promise<Food> {
  const existing = await findBySource(input.source, input.sourceId);
  if (existing) {
    if (input.favorite && !existing.favorite) return setFavorite(existing.id, true).then((f) => f ?? existing);
    return existing;
  }
  return saveFood({ ...input, id: undefined });
}

export async function setFavorite(id: string, favorite: boolean): Promise<Food | undefined> {
  const f = await db.get('foods', id);
  if (!alive(f)) return undefined;
  const next = clean({ ...f, favorite: favorite ? true : undefined, updatedAt: now() });
  await db.put('foods', next);
  return next;
}

export async function deleteFood(id: string): Promise<void> {
  const f = await db.get('foods', id);
  if (f) await db.put('foods', { ...f, deleted: true, updatedAt: now() });
}

// ---- Ricette e routine

const byName = <T extends { name: string }>(a: T, b: T): number => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' });

export async function listRecipes(): Promise<Recipe[]> {
  return (await db.getAll('recipes')).filter((r) => !r.deleted).sort(byName);
}

export async function getRecipe(id: string): Promise<Recipe | undefined> {
  const r = await db.get('recipes', id);
  return alive(r) ? r : undefined;
}

export interface RecipeInput {
  id?: string;
  name: string;
  ingredients: FoodRef[];
  finalWeight?: number;
  servings: number;
  instructions?: string;
}

export async function saveRecipe(input: RecipeInput): Promise<Recipe> {
  const existing = input.id ? await db.get('recipes', input.id) : undefined;
  const t = now();
  const recipe: Recipe = clean({
    id: existing?.id ?? newId(),
    createdAt: existing?.createdAt ?? t,
    updatedAt: t,
    favorite: existing?.favorite,
    name: input.name,
    ingredients: input.ingredients.map((i) => clean({ ...i, per100: clean({ ...i.per100 }) })),
    finalWeight: input.finalWeight,
    servings: input.servings,
    instructions: input.instructions,
  });
  assertValid('recipes', [recipe]);
  await db.put('recipes', recipe);
  return recipe;
}

export async function setRecipeFavorite(id: string, favorite: boolean): Promise<Recipe | undefined> {
  const r = await db.get('recipes', id);
  if (!alive(r)) return undefined;
  const next = clean({ ...r, favorite: favorite ? true : undefined, updatedAt: now() });
  await db.put('recipes', next);
  return next;
}

export async function deleteRecipe(id: string): Promise<Recipe | undefined> {
  const r = await db.get('recipes', id);
  if (!r) return undefined;
  await db.put('recipes', { ...r, deleted: true, updatedAt: now() });
  return r;
}

/** Annulla un'eliminazione (tombstone tolto, nuova data di modifica). */
export async function restoreRecipe(r: Recipe): Promise<void> {
  await db.put('recipes', clean({ ...r, deleted: undefined, updatedAt: now() }));
}

export async function listRoutines(): Promise<Routine[]> {
  return (await db.getAll('routines')).filter((r) => !r.deleted).sort(byName);
}

export async function getRoutine(id: string): Promise<Routine | undefined> {
  const r = await db.get('routines', id);
  return alive(r) ? r : undefined;
}

export async function saveRoutine(input: { id?: string; name: string; items: RoutineItem[] }): Promise<Routine> {
  const existing = input.id ? await db.get('routines', input.id) : undefined;
  const t = now();
  const routine: Routine = clean({
    id: existing?.id ?? newId(),
    createdAt: existing?.createdAt ?? t,
    updatedAt: t,
    name: input.name,
    items: input.items.map((i) => clean({ ...i, per100: clean({ ...i.per100 }) })),
  });
  assertValid('routines', [routine]);
  await db.put('routines', routine);
  return routine;
}

export async function deleteRoutine(id: string): Promise<Routine | undefined> {
  const r = await db.get('routines', id);
  if (!r) return undefined;
  await db.put('routines', { ...r, deleted: true, updatedAt: now() });
  return r;
}

export async function restoreRoutine(r: Routine): Promise<void> {
  await db.put('routines', clean({ ...r, deleted: undefined, updatedAt: now() }));
}

// ---- Diario

export async function entriesFor(date: string): Promise<Entry[]> {
  return (await db.entriesByDate(date)).filter((e) => !e.deleted);
}

export async function addEntry(date: string, meal: Meal, food: Food, qty: number, serving?: EntryServing): Promise<Entry> {
  const [e] = await addEntries([{ date, meal, foodId: food.id, name: food.name, brand: food.brand, unit: food.unit, qty, per100: food.per100, serving }]);
  return e;
}

export interface NewEntry {
  date: string;
  meal: Meal;
  foodId: string;
  name: string;
  brand?: string;
  unit: Unit;
  qty: number;
  per100: Nutrients;
  serving?: EntryServing;
  estimate?: Estimate;
}

/** Più voci in una sola transazione (es. tutte le voci di un pasto stimato con l'AI). */
export async function addEntries(list: ReadonlyArray<NewEntry>): Promise<Entry[]> {
  const t = now();
  const entries = list.map((x, i): Entry => clean({
    id: newId(),
    createdAt: t + i,
    updatedAt: t,
    date: x.date,
    meal: x.meal,
    foodId: x.foodId,
    name: x.name,
    brand: x.brand,
    unit: x.unit,
    qty: x.qty,
    per100: clean({ ...x.per100 }),
    serving: x.serving,
    estimate: x.estimate,
  }));
  assertValid('entries', entries);
  await db.putBatch({ entries });
  return entries;
}

export async function updateEntry(e: Entry, ch: { meal: Meal; qty: number; serving?: EntryServing }): Promise<void> {
  const next: Entry = clean({ ...e, meal: ch.meal, qty: ch.qty, serving: ch.serving, updatedAt: now() });
  assertValid('entries', [next]);
  await db.put('entries', next);
}

export async function deleteEntry(e: Entry): Promise<void> {
  await db.put('entries', { ...e, deleted: true, updatedAt: now() });
}

export async function restoreEntry(e: Entry): Promise<void> {
  await db.put('entries', clean({ ...e, deleted: undefined, updatedAt: now() }));
}

export async function entriesBetween(from: string, to: string): Promise<Entry[]> {
  return (await db.entriesBetween(from, to)).filter((e) => !e.deleted);
}

/**
 * Copia voci su un altro giorno (e, se indicato, su un altro pasto). Le copie hanno id nuovi e
 * gli stessi valori registrati: non dipendono dall'alimento attuale.
 */
export async function copyEntries(list: ReadonlyArray<Entry>, date: string, meal?: Meal): Promise<Entry[]> {
  const t = now();
  const copies = list.filter((e) => !e.deleted).map((e, i): Entry => clean({
    ...e,
    id: newId(),
    date,
    meal: meal ?? e.meal,
    createdAt: t + i,
    updatedAt: t,
    deleted: undefined,
  }));
  assertValid('entries', copies);
  await db.putBatch({ entries: copies });
  return copies;
}

/** Elimina più voci insieme (tombstone): serve ad annullare una copia. */
export async function deleteEntries(list: ReadonlyArray<Entry>): Promise<void> {
  const t = now();
  await db.putBatch({ entries: list.map((e) => ({ ...e, deleted: true, updatedAt: t })) });
}

/** Ultima voce per alimento, dalla più recente: serve per "recenti" e per la quantità predefinita. */
export async function recentUsage(limit: number): Promise<Map<string, Entry>> {
  const rows = (await db.recentEntries(400)).filter((e) => !e.deleted);
  rows.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt));
  const map = new Map<string, Entry>();
  for (const e of rows) {
    if (!map.has(e.foodId)) map.set(e.foodId, e);
    if (map.size >= limit) break;
  }
  return map;
}

// ---- Profilo e peso

export async function getProfile(): Promise<Profile | undefined> {
  const p = (await db.get('kv', 'profile')) as Profile | undefined;
  return alive(p) ? p : undefined;
}

/**
 * Salva il profilo. Se l'obiettivo cambia, nella stessa transazione conserva quello precedente per i giorni
 * passati; `past` è il record appena creato.
 */
export async function saveProfile(p: Omit<Profile, 'id' | 'updatedAt' | 'deleted'>): Promise<{ profile: Profile; past?: PastGoal }> {
  const t = now();
  const prof: Profile = clean({ ...p, id: 'profile' as const, updatedAt: t });
  assertValid('profile', [prof]);
  const [prev, goals] = await Promise.all([getProfile(), listPastGoals()]);
  const past = closedGoal(prev, prof, todayISO(), goals, t);
  if (past) assertValid('goals', [past]);
  await db.putBatch({ kv: [prof], goals: past ? [past] : [] });
  return { profile: prof, ...(past ? { past } : {}) };
}

/** Obiettivi passati, dal più vecchio. */
export async function listPastGoals(): Promise<PastGoal[]> {
  return (await db.getAll('goals')).filter((g) => !g.deleted).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Peso valido in una data: l'ultima pesata non successiva a quel giorno. */
export async function weightOn(date: string): Promise<Weight | undefined> {
  const ws = (await db.getAll('weights')).filter((w) => !w.deleted && w.date <= date);
  ws.sort((a, b) => (a.date < b.date ? 1 : -1));
  return ws[0];
}

export async function setWeight(date: string, kg: number): Promise<void> {
  const w: Weight = { id: date, date, kg, updatedAt: now() };
  assertValid('weights', [w]);
  await db.put('weights', w);
}

export async function deleteWeight(date: string): Promise<void> {
  const w = await db.get('weights', date);
  if (w && !w.deleted) await db.put('weights', { ...w, deleted: true, updatedAt: now() });
}

/** Pesate vive, dalla più vecchia. */
export async function listWeights(): Promise<Weight[]> {
  return (await db.getAll('weights')).filter((w) => !w.deleted).sort((a, b) => (a.date < b.date ? -1 : 1));
}

export async function getWeight(date: string): Promise<Weight | undefined> {
  const w = await db.get('weights', date);
  return alive(w) ? w : undefined;
}

// ---- Backup

export async function exportAll(): Promise<BackupData> {
  const [foods, entries, weights, profile, recipes, routines, goals] = await Promise.all([
    db.getAll('foods'),
    db.getAll('entries'),
    db.getAll('weights'),
    db.get('kv', 'profile'),
    db.getAll('recipes'),
    db.getAll('routines'),
    db.getAll('goals'),
  ]);
  return { profile: (profile as Profile | undefined) ?? null, foods, entries, weights, recipes, routines, goals };
}

const count = (b: db.Batch): number => Object.values(b).reduce((n, list) => n + (list?.length ?? 0), 0);

/** Ultimo backup da questo dispositivo e pausa del promemoria. */
export async function backupMarks(): Promise<BackupMarks> {
  return ((await db.get('kv', 'backup-state')) as db.BackupState | undefined) ?? {};
}

export const markBackupExported = (): Promise<void> => db.put('kv', { id: 'backup-state', lastExport: now() });

export async function snoozeBackup(): Promise<void> {
  await db.put('kv', { ...(await backupMarks()), id: 'backup-state', snoozedAt: now() });
}

/** Il promemoria di backup va mostrato: è passato un mese e c'è qualcosa da salvare. */
export async function backupDue(today: string): Promise<boolean> {
  const [marks, meta] = await Promise.all([backupMarks(), ensureMeta()]);
  if (!isBackupDue(marks, meta.createdAt, today)) return false;
  const [entries, foods, recipes, weights] = await Promise.all([db.recentEntries(1), db.getAll('foods'), db.getAll('recipes'), db.getAll('weights')]);
  return !!(entries.length || foods.length || recipes.length || weights.length);
}

/** Restituisce il numero di record scritti. */
export async function importData(data: BackupData, mode: 'merge' | 'replace'): Promise<number> {
  if (mode === 'replace') {
    const { profile, ...records } = data;
    const all: db.Batch = { ...records, kv: profile ? [profile] : [] };
    await db.replaceAll(all);
    return count(all);
  }
  const cur = await exportAll();
  const batch: db.Batch = {
    foods: mergeById(cur.foods, data.foods),
    entries: mergeById(cur.entries, data.entries),
    weights: mergeById(cur.weights, data.weights),
    recipes: mergeById(cur.recipes, data.recipes),
    routines: mergeById(cur.routines, data.routines),
    goals: mergeById(cur.goals, data.goals),
  };
  if (data.profile && (!cur.profile || pickNewer(cur.profile, data.profile) === data.profile)) batch.kv = [data.profile];
  await db.putBatch(batch);
  return count(batch);
}

export async function wipeAll(): Promise<void> {
  await db.clearAll();
  await ensureMeta();
}
