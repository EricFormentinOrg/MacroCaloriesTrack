// Ricerca testuale condivisa da alimenti personali, ricette, banca dati e risultati remoti. Modulo puro.
//
// Regole: maiuscole, accenti e punteggiatura non contano (l'apostrofo curvo di iPhone vale quello dritto);
// le parole vuote ("di", "al"…) si ignorano; ogni parola cercata deve essere l'inizio di una parola del testo
// oppure il suo singolare o plurale. Niente corrispondenze a metà parola: "orata" non trova "edulcorata".

/** Minuscole, senza accenti e con un solo tipo di apostrofo: "caffè" trova "caffe" e viceversa. */
export function norm(s: string): string {
  return s.toLocaleLowerCase('it').normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘ʼ`´]/g, "'");
}

const STOP = new Set([
  'a', 'ad', 'al', 'allo', 'alla', 'all', 'ai', 'agli', 'alle', 'con', 'col', 'd', 'da', 'dal', 'dalla', 'dei', 'degli', 'del', 'dell', 'della', 'delle', 'dello', 'di',
  'e', 'ed', 'i', 'gli', 'il', 'in', 'l', 'la', 'le', 'lo', 'nel', 'nella', 'o', 'per', 'su', 'sul', 'sulla', 'un', 'una', 'uno',
]);

/** Parole di un testo, senza punteggiatura né parole vuote. */
export function words(s: string): string[] {
  return norm(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !STOP.has(w));
}

/** Parole cercate. Se ci sono solo parole vuote ("al", mentre si scrive "albicocca") si tengono. */
export function tokens(query: string): string[] {
  const w = words(query);
  return w.length ? w : norm(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

// ---- Singolare e plurale

interface Form {
  stem: string;
  /** Suono della c o g finale: "pesca/pesche" è duro, "pesce/pesci" dolce. */
  sound: '' | 'hard' | 'soft';
  vowel: string;
}

function form(w: string): Form | undefined {
  const vowel = w.slice(-1);
  if (w.length < 3 || !'aeio'.includes(vowel)) return undefined;
  const s = w.slice(0, -1);
  if (/[cg]h$/.test(s)) return { stem: s.slice(0, -1), sound: 'hard', vowel };
  if (/[cg]i$/.test(s)) return { stem: s.slice(0, -1), sound: 'soft', vowel };
  if (/[cg]$/.test(s)) return { stem: s, sound: 'ao'.includes(vowel) ? 'hard' : 'soft', vowel };
  return { stem: s, sound: '', vowel };
}

const PAIRS = new Set(['ae', 'ea', 'oi', 'io', 'ei', 'ie']);

/** Radici di aggettivi e participi, che concordano anche nel genere: "uova sode" è "uovo sodo". */
const ADJECTIVE = /^(?:(?:\p{L}{2,}[aiu]|cot|frit)t|crud|sod|secc|fresc|bianc|ross|ner|magr|inter|tost)$/u;

/** Stessa parola al singolare e al plurale: mela/mele, fungo/funghi, noce/noci, aglio/agli, uovo/uova. */
export function sameWord(a: string, b: string): boolean {
  if (a === b || a === `${b}s` || b === `${a}s`) return true;
  if ((a === 'uovo' && b === 'uova') || (a === 'uova' && b === 'uovo')) return true;
  if ((a.endsWith('io') && a.slice(0, -1) === b) || (b.endsWith('io') && b.slice(0, -1) === a)) return true;
  const x = form(a);
  const y = form(b);
  if (!x || !y || x.stem !== y.stem) return false;
  const pair = x.vowel + y.vowel;
  if (x.sound === y.sound && ADJECTIVE.test(x.stem)) return true;
  // Il suono cambia solo in coppie come asparago/asparagi: "pesca" e "pesce" restano due parole.
  return PAIRS.has(pair) && (x.sound === y.sound || pair === 'oi' || pair === 'io');
}

// ---- Corrispondenza

const hit = (w: string, t: string): boolean => w.startsWith(t) || sameWord(w, t);

/** Tutte le parole cercate compaiono nel testo; "corn flakes" trova anche "cornflakes". */
export function matchesAll(text: ReadonlyArray<string>, toks: ReadonlyArray<string>): boolean {
  if (toks.every((t) => text.some((w) => hit(w, t)))) return true;
  const joined = toks.join('');
  return toks.length > 1 && joined.length >= 6 && text.some((w) => w.startsWith(joined));
}

export const matchesText = (text: string, toks: ReadonlyArray<string>): boolean => matchesAll(words(text), toks);

// ---- Pertinenza

/** Stato, taglio o confezione: non dicono quale alimento è ("Mela, cruda" è la mela). */
const NEUTRAL = /^(?:(?:crud|cott|bollit|stufat|arrost|arrostit|grigliat|less|secc|secch|fresc|fresch|surgelat|inter|raffinat|sgocciolat|pelat|matur|preparat|pastorizzat|standardizzat)[oaie]|medi[oae]?|natural[ei]|vapore|griglia|piastra|padella|forno|cucina|gallina|potabile|uht|lager|vol|\p{N}+)$/u;

export const isNeutral = (w: string): boolean => NEUTRAL.test(w);

interface NameParts {
  /** Parole che descrivono l'alimento: fuori dalle parentesi e senza "senza aggiunta di…". */
  main: string[];
  /** Quelle prima della prima virgola. */
  first: string[];
  /** Parole tra parentesi. */
  aside: string[];
}

export function nameParts(name: string): NameParts {
  const n = norm(name);
  const bare = n.replace(/\([^)]*\)?/g, ' ').replace(/\b(?:senza|non)\s[^,]*/g, ' ').replace(/\bfatt[oaie] (?:in|a) casa\b/g, ' ').replace(/\bin acqua salata\b/g, ' ');
  return {
    main: words(bare),
    first: words(bare.split(',')[0]),
    aside: words([...n.matchAll(/\(([^)]*)/g)].map((m) => m[1]).join(' ')),
  };
}

/**
 * Punteggio per ordinare i risultati: prima chi inizia con una parola cercata, intera meglio che a metà
 * ("pane" prima di "panettone"), poi i nomi con meno parole in più.
 */
export function rank(name: string, toks: ReadonlyArray<string>): number {
  const p = nameParts(name);
  const head = p.main[0];
  if (!toks.length || !head) return 0;
  let score = 0;
  if (toks.some((t) => sameWord(head, t))) score += sameWord(head, toks[0]) ? 450 : 400;
  else if (toks.some((t) => head.startsWith(t))) score += 200;
  for (const t of toks) {
    if (p.main.some((w) => sameWord(w, t))) score += 100;
    else if (p.main.some((w) => w.startsWith(t))) score += 40;
    else if (p.aside.some((w) => hit(w, t))) score += 20;
  }
  if (toks.every((t) => p.first.some((w) => sameWord(w, t)))) score += 60;
  for (const w of p.main) if (!toks.some((t) => hit(w, t))) score -= isNeutral(w) ? 4 : 25;
  return score - Math.min(name.length, 199) / 100;
}
