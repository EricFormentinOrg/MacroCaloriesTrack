import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { aliasFor, foodMatches, parseCatalog, searchCatalog } from '../dist/js/catalog.js';
import { COMMON_NAMES } from '../dist/js/catalogNames.js';
import { matchesText, norm, rank, sameWord, tokens, words } from '../dist/js/search.js';

const catalog = parseCatalog(JSON.parse(readFileSync('public/data/alimenti-ch.json', 'utf8')));
const find = (q, n = 40) => searchCatalog(catalog.items, tokens(q), n).map((x) => x.name);

test('parole: apostrofi, punteggiatura e parole vuote', () => {
  assert.equal(norm('Olio d’Oliva'), "olio d'oliva", 'apostrofo curvo di iPhone');
  assert.deepEqual(words('Olio d’oliva (extra)'), ['olio', 'oliva', 'extra']);
  assert.deepEqual(tokens('olio di oliva'), ['olio', 'oliva']);
  assert.deepEqual(tokens('al'), ['al'], 'solo parole vuote: si sta ancora scrivendo');
  assert.deepEqual(tokens(' , '), []);
  assert.deepEqual(tokens('8001234567890'), ['8001234567890'], 'un codice a barre resta intero');
});

test('singolare e plurale, senza confondere parole diverse', () => {
  const same = [['mela', 'mele'], ['fungo', 'funghi'], ['asparago', 'asparagi'], ['pesca', 'pesche'], ['pesce', 'pesci'], ['noce', 'noci'], ['aglio', 'agli'],
    ['biscotto', 'biscotti'], ['uovo', 'uova'], ['zucchina', 'zucchine'], ['arancia', 'arance'], ['ciliegia', 'ciliegie'], ['ciliegia', 'ciliege'], ['formaggio', 'formaggi'],
    ['strapazzato', 'strapazzate'], ['sodo', 'sode'], ['secco', 'secche'], ['cotto', 'cotta'], ['cracker', 'crackers'], ['patata', 'patate']];
  for (const [a, b] of same) {
    assert.ok(sameWord(a, b), `${a} = ${b}`);
    assert.ok(sameWord(b, a), `${b} = ${a}`);
  }
  const different = [['pesca', 'pesce'], ['pesche', 'pesci'], ['pasta', 'pasto'], ['cola', 'cocktail'], ['pane', 'panettone'], ['mela', 'melone'], ['porro', 'porra'], ['riso', 'risa'], ['te', 'ti']];
  for (const [a, b] of different) assert.ok(!sameWord(a, b), `${a} ≠ ${b}`);
});

test('corrispondenza dall’inizio della parola, mai a metà', () => {
  assert.ok(matchesText('Bevanda edulcorata', tokens('edulc')));
  assert.ok(!matchesText('Bevanda edulcorata', tokens('orata')));
  assert.ok(matchesText('Cornflakes', tokens('corn flakes')));
  assert.ok(!matchesText('Mela cruda', tokens('mela cotta')));
});

test('ordine: prima l’alimento cercato, poi derivati e piatti', () => {
  const first = (q) => find(q, 1)[0];
  assert.equal(first('pane'), 'Pane (media)');
  assert.equal(first('mele'), 'Mela, cruda');
  assert.equal(first('carote'), 'Carota, cruda');
  assert.equal(first('yogurt'), 'Yogurt, naturale');
  assert.equal(first('burro'), 'Burro da cucina');
  assert.equal(first('olio di oliva'), "Olio d'oliva");
  assert.equal(first('uova strapazzate'), 'Uovo strapazzato, preparato');
  assert.ok(rank('Pane', ['pane']) > rank('Panettone', ['pane']));
});

test('banca dati: alimenti comuni trovati e nessun falso risultato', () => {
  for (const q of ['fragole', 'zucchine', 'peperoni', 'spaghetti', 'riso basmati', 'fesa di tacchino', 'macinato di manzo', 'tonno in scatola', 'latte di soia', 'olio extravergine di oliva',
    'cioccolato fondente', 'coca cola', 'ravioli', 'fagioli borlotti', 'sugo di pomodoro', 'philadelphia', 'pomodorini', 'olio d’oliva', 'uova sode', 'funghi porcini']) {
    assert.ok(find(q).length, q);
  }
  // Nella banca dati non ci sono: meglio niente che un alimento vicino con valori sbagliati.
  for (const q of ['orata', 'branzino', 'farro', 'grana padano', 'yogurt greco', 'pecorino', 'stracchino']) assert.deepEqual(find(q), [], q);
});

test('nomi di uso comune: ogni voce esiste nella banca dati e porta al suo alimento', () => {
  const byName = new Map(catalog.items.map((x) => [x.name, x]));
  for (const [name, list] of Object.entries(COMMON_NAMES)) {
    assert.ok(byName.has(name), `non esiste: ${name}`);
    for (const alias of list.split(';').map((s) => s.trim())) {
      assert.ok(alias, `nome vuoto in ${name}`);
      assert.ok(find(alias, 8).includes(name), `“${alias}” non trova “${name}” tra i primi otto`);
    }
  }
});

test('nome alternativo mostrato solo quando serve, e valido anche per la copia personale', () => {
  const cola = catalog.items.find((x) => x.name === 'Bevanda gassata a base di cola zuccherata');
  assert.equal(aliasFor(cola, tokens('coca cola')), 'coca cola');
  assert.equal(aliasFor(cola, tokens('bevanda cola')), undefined);
  const copy = { name: cola.name, source: 'ch', sourceId: cola.id };
  assert.ok(foodMatches(copy, tokens('coca cola'), catalog));
  assert.ok(!foodMatches(copy, tokens('coca cola')), 'banca dati non ancora caricata');
  assert.ok(!foodMatches({ ...copy, source: 'custom' }, tokens('coca cola'), catalog), 'solo per le copie della banca dati');
  assert.ok(foodMatches({ name: 'La mia cola', source: 'ch', sourceId: cola.id }, tokens('coca cola'), catalog), 'anche se rinominata');
});
