// Banca dati svizzera dei valori nutritivi (USAV), servita come JSON statico da public/data/.
// Il file è nostro, ma viene validato come ogni dato esterno: un errore di generazione
// non deve mai arrivare nel diario.
import { COMMON_NAMES } from './catalogNames.js';
import type { Food, FoodSource, NutrientKey, Nutrients, Serving, Unit } from './model.js';
import { matchesAll, matchesText, rank, words } from './search.js';

export const CATALOG_URL = './data/alimenti-ch.json';
const NUTRIENT_ORDER: ReadonlyArray<NutrientKey> = ['kcal', 'fat', 'satFat', 'carbs', 'sugars', 'fiber', 'protein', 'salt'];
const REQUIRED = new Set<NutrientKey>(['kcal', 'fat', 'carbs', 'protein']);

export interface CatalogItem {
  id: string;
  name: string;
  synonyms?: string;
  category: string;
  per100: Nutrients;
  /** Nome e nomi alternativi completi: sinonimi della banca dati e nomi di uso comune (catalogNames.ts). */
  names: string[];
  /** Parole dei nomi, per la ricerca. */
  own: string[];
  /** Parole della categoria: contano solo se iniziano con ciò che si cerca, senza plurali. */
  group: string[];
}

export interface Catalog {
  source: string;
  publisher: string;
  version: string;
  released: string;
  url: string;
  unit: Unit;
  items: CatalogItem[];
  byId: ReadonlyMap<string, CatalogItem>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(v: unknown, what: string, max: number, allowEmpty = false): string {
  if (typeof v !== 'string' || v.length > max || (!allowEmpty && !v.trim())) throw new Error(`banca dati: ${what} non valido`);
  return v;
}

function item(t: unknown, i: number): CatalogItem {
  if (!Array.isArray(t) || t.length !== 5) throw new Error(`banca dati: alimento ${i} non valido`);
  const [id, name, syn, cat, vals] = t as unknown[];
  if (typeof id !== 'string' || !/^\d{1,8}$/.test(id)) throw new Error(`banca dati: ID dell'alimento ${i} non valido`);
  const nm = str(name, `nome dell'alimento ${id}`, 200);
  const synonyms = str(syn, `sinonimi dell'alimento ${id}`, 300, true);
  const category = str(cat, `categoria dell'alimento ${id}`, 100, true);
  if (!Array.isArray(vals) || vals.length !== NUTRIENT_ORDER.length) throw new Error(`banca dati: valori dell'alimento ${id} non validi`);
  const per100: Partial<Record<NutrientKey, number>> = {};
  NUTRIENT_ORDER.forEach((k, j) => {
    const v: unknown = vals[j];
    if (v === null && !REQUIRED.has(k)) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1000) throw new Error(`banca dati: ${k} dell'alimento ${id} non valido`);
    per100[k] = v;
  });
  // I sinonimi della banca dati sostituiscono la prima parte del nome: "Funghi prataioli, conserva [Champignon]".
  const comma = nm.indexOf(',');
  const rest = comma < 0 ? '' : nm.slice(comma);
  const split = (s: string) => s.split(';').map((x) => x.trim()).filter(Boolean);
  const names = [nm, ...split(synonyms).map((s) => (s.includes(',') ? s : s + rest)), ...split(COMMON_NAMES[nm] ?? '')];
  return {
    id,
    name: nm,
    ...(synonyms ? { synonyms } : {}),
    category,
    per100: per100 as Nutrients,
    names,
    own: [...new Set(names.flatMap(words))],
    group: words(category),
  };
}

export function parseCatalog(v: unknown): Catalog {
  if (!isObj(v) || v.format !== 1) throw new Error('banca dati: formato non riconosciuto');
  if (v.unit !== 'g') throw new Error('banca dati: unità non valida');
  if (!Array.isArray(v.nutrients) || v.nutrients.join() !== NUTRIENT_ORDER.join()) throw new Error('banca dati: elenco dei nutrienti inatteso');
  if (!Array.isArray(v.foods) || v.foods.length === 0 || v.foods.length > 20000) throw new Error('banca dati: elenco degli alimenti non valido');
  const items = v.foods.map(item);
  const byId = new Map(items.map((x) => [x.id, x]));
  if (byId.size !== items.length) throw new Error('banca dati: ID duplicati');
  return {
    source: str(v.source, 'nome della fonte', 200),
    publisher: str(v.publisher, 'editore', 200),
    version: str(v.version, 'versione', 20),
    released: str(v.released, 'data', 10),
    url: str(v.url, 'indirizzo', 200),
    unit: 'g',
    items,
    byId,
  };
}

const matches = (x: CatalogItem, toks: ReadonlyArray<string>): boolean =>
  matchesAll(x.own, toks) || toks.every((t) => matchesAll(x.own, [t]) || x.group.some((w) => w.startsWith(t)));

/** Pertinenza sul nome migliore; i nomi alternativi valgono poco meno, così a parità vince quello vero. */
export const rankItem = (x: CatalogItem, toks: ReadonlyArray<string>): number =>
  Math.max(...x.names.map((n, i) => rank(n, toks) - (i ? 10 : 0)));

/** Nome alternativo che spiega il risultato quando quello della banca dati non contiene le parole cercate. */
export function aliasFor(x: CatalogItem, toks: ReadonlyArray<string>): string | undefined {
  if (matchesText(x.name, toks)) return undefined;
  return x.names.slice(1).filter((n) => matchesText(n, toks)).sort((a, b) => rank(b, toks) - rank(a, toks))[0];
}

/** Un alimento copiato dalla banca dati si trova anche con i nomi alternativi dell'originale. */
const origin = (f: FoodName, catalog: Catalog | undefined): CatalogItem | undefined =>
  f.source === 'ch' && f.sourceId ? catalog?.byId.get(f.sourceId) : undefined;

type FoodName = Pick<Food, 'name' | 'brand' | 'source' | 'sourceId'>;

export function foodMatches(f: FoodName, toks: ReadonlyArray<string>, catalog?: Catalog): boolean {
  if (matchesText(`${f.name} ${f.brand ?? ''}`, toks)) return true;
  const x = origin(f, catalog);
  return !!x && matchesAll(x.own, toks);
}

export function rankFood(f: FoodName, toks: ReadonlyArray<string>, catalog?: Catalog): number {
  const x = origin(f, catalog);
  return Math.max(rank(f.name, toks), x ? rankItem(x, toks) : -Infinity);
}

/** Risultati ordinati per pertinenza; `exclude` contiene gli ID già copiati tra gli alimenti personali. */
export function searchCatalog(items: ReadonlyArray<CatalogItem>, toks: ReadonlyArray<string>, limit = 40, exclude?: ReadonlySet<string>): CatalogItem[] {
  if (!toks.length) return [];
  return items
    .filter((x) => !exclude?.has(x.id) && matches(x, toks))
    .map((x) => ({ x, s: rankItem(x, toks) }))
    .sort((a, b) => b.s - a.s || a.x.name.localeCompare(b.x.name, 'it'))
    .slice(0, limit)
    .map((r) => r.x);
}

/** Campi dell'alimento personale creato al primo uso. */
export function catalogFood(x: CatalogItem): { name: string; unit: Unit; per100: Nutrients; servings: Serving[]; source: FoodSource; sourceId: string } {
  return { name: x.name, unit: 'g', per100: { ...x.per100 }, servings: [], source: 'ch', sourceId: x.id };
}
