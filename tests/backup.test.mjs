import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertValid, buildBackup, countAlive, diaryCSV, parseBackup } from '../dist/js/backup.js';

const food = { id: 'f1', updatedAt: 10, createdAt: 10, name: 'Yogurt greco 0%', brand: 'Fage', unit: 'g', source: 'custom',
  per100: { kcal: 54, fat: 0, carbs: 3, sugars: 3, protein: 10.3, salt: 0.1 }, servings: [{ label: 'vasetto', qty: 170 }] };
const entry = { id: 'e1', updatedAt: 11, createdAt: 11, date: '2026-11-11', meal: 'breakfast', foodId: 'f1', name: 'Yogurt greco 0%',
  unit: 'g', qty: 170, per100: food.per100, serving: { label: 'vasetto', qty: 170, count: 1 } };
const ref = { refId: 'f1', name: 'Yogurt greco 0%', brand: 'Fage', unit: 'g', qty: 170, per100: food.per100, serving: { label: 'vasetto', qty: 170, count: 1 } };
const recipe = { id: 'r1', updatedAt: 12, createdAt: 12, name: 'Yogurt con miele', servings: 2, finalWeight: 180, instructions: 'Mescola.\nServi freddo.',
  ingredients: [ref, { refId: 'f2', name: 'Miele', unit: 'g', qty: 10, per100: { kcal: 304, fat: 0, carbs: 82, protein: 0.3 } }] };
const routine = { id: 'u1', updatedAt: 13, createdAt: 13, name: 'Colazione di sempre',
  items: [{ kind: 'food', ...ref }, { kind: 'recipe', refId: 'r1', name: 'Yogurt con miele', unit: 'g', qty: 90, per100: { kcal: 72, fat: 0, carbs: 7.4, protein: 9.8 } }] };
const data = { profile: null, foods: [food], entries: [entry], weights: [{ id: '2026-11-11', date: '2026-11-11', kg: 82.4, updatedAt: 1 }], recipes: [recipe], routines: [routine], goals: [] };

test('esporta e reimporta senza perdite', () => {
  const r = parseBackup(JSON.stringify(buildBackup(data)));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, data);
});

test('backup precedenti alle ricette: ricette e routine vuote', () => {
  const { recipes: _r, routines: _u, ...old } = data;
  const r = parseBackup(JSON.stringify(buildBackup(old)));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.recipes, []);
  assert.deepEqual(r.data.routines, []);
});

test('ricette e routine: validazione rigorosa', () => {
  const bad = (patch) => parseBackup(JSON.stringify(buildBackup({ ...data, ...patch })));
  assert.match(bad({ recipes: [{ ...recipe, ingredients: [] }] }).error, /ricette\[0\]: ingredienti non validi/, 'senza ingredienti');
  assert.match(bad({ recipes: [{ ...recipe, servings: 2.5 }] }).error, /servings/, 'porzioni intere');
  assert.match(bad({ recipes: [{ ...recipe, servings: 0 }] }).error, /servings/);
  assert.match(bad({ recipes: [{ ...recipe, finalWeight: 0 }] }).error, /finalWeight/);
  assert.match(bad({ recipes: [{ ...recipe, instructions: 'x'.repeat(5001) }] }).error, /instructions/);
  assert.match(bad({ recipes: [{ ...recipe, ingredients: [{ ...ref, qty: -1 }] }] }).error, /qty.*\(“Yogurt con miele”\)/, 'il messaggio nomina il record');
  assert.match(bad({ recipes: [{ ...recipe, ingredients: [{ ...ref, per100: { kcal: 10 } }] }] }).error, /fat/);
  assert.match(bad({ routines: [{ ...routine, items: [{ ...ref }] }] }).error, /routine\[0\]: voce non valida/, 'tipo di voce mancante');
  assert.match(bad({ routines: [{ ...routine, items: new Array(51).fill({ kind: 'food', ...ref }) }] }).error, /alimenti non validi/);
  assert.equal(bad({ recipes: 'no' }).ok, false);
  const extra = parseBackup(JSON.stringify(buildBackup({ ...data, recipes: [{ ...recipe, evil: 1, ingredients: [{ ...ref, evil: 2 }] }] })));
  assert.equal('evil' in extra.data.recipes[0], false, 'campi sconosciuti scartati');
  assert.equal('evil' in extra.data.recipes[0].ingredients[0], false);
  const tomb = parseBackup(JSON.stringify(buildBackup({ ...data, recipes: [{ ...recipe, deleted: true }] })));
  assert.equal(tomb.data.recipes[0].deleted, true, 'tombstone conservato');
});

test('backup con quantità azzerate dalle versioni precedenti: si importa', () => {
  const b = buildBackup({ ...data, foods: [{ ...food, servings: [{ label: 'pizzico', qty: 0 }, ...food.servings] }],
    recipes: [{ ...recipe, ingredients: [{ ...ref, qty: 0, serving: undefined }] }], routines: [{ ...routine, items: [{ kind: 'food', ...ref, qty: 0 }] }] });
  const r = parseBackup(JSON.stringify(b));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.data.recipes[0].ingredients[0].qty, 0);
  assert.equal(r.data.routines[0].items[0].qty, 0);
  assert.deepEqual(r.data.foods[0].servings, food.servings, 'porzione da zero tolta');
});

test('controllo prima di salvare: stesse regole della lettura', () => {
  assertValid('foods', [food]);
  assertValid('recipes', [recipe]);
  assert.throws(() => assertValid('foods', [{ ...food, name: '' }]), /niente è stato salvato .*name/);
  assert.throws(() => assertValid('entries', [entry, { ...entry, qty: NaN }]), /qty/);
  assert.throws(() => assertValid('entries', [{ ...entry, serving: { label: 'x', qty: 1, count: 20000 } }]), /count/);
});

test('scarta i campi sconosciuti', () => {
  const b = buildBackup({ ...data, foods: [{ ...food, evil: '<img src=x onerror=alert(1)>' }] });
  const r = parseBackup(JSON.stringify(b));
  assert.equal(r.ok, true);
  assert.equal('evil' in r.data.foods[0], false);
});

test('rifiuta file non validi senza importare nulla', () => {
  assert.equal(parseBackup('{').ok, false);
  assert.equal(parseBackup(JSON.stringify({ app: 'Altro' })).ok, false);
  assert.equal(parseBackup(JSON.stringify({ ...buildBackup(data), format: 99 })).ok, false);
  const bad = buildBackup({ ...data, entries: [{ ...entry, qty: -5 }, { ...entry, id: 'e2', date: '2026-13-01' }] });
  const r = parseBackup(JSON.stringify(bad));
  assert.equal(r.ok, false);
  assert.match(r.error, /diario\[0\]/);
  assert.match(r.error, /diario\[1\]/);
});

test('conteggio esclude i record eliminati', () => {
  const c = countAlive({ ...data, entries: [entry, { ...entry, id: 'e2', deleted: true }], recipes: [recipe, { ...recipe, id: 'r2', deleted: true }] });
  assert.equal(c.entries, 1);
  assert.equal(c.recipes, 1);
  assert.equal(c.routines, 1);
});

test('CSV: separatore, virgola decimale, escaping e formule neutralizzate', () => {
  const csv = diaryCSV([entry, { ...entry, id: 'e3', name: '=HYPERLINK("x")', createdAt: 12 }, { ...entry, id: 'e4', name: 'Pane; integrale', createdAt: 13 }]);
  const lines = csv.replace('\uFEFF', '').trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^2026-11-11;Colazione;Yogurt greco 0%;;170;g;91,8;17,5;5,1;0;;5,1;;0,2$/);
  assert.ok(lines[2].startsWith(`2026-11-11;Colazione;"'=HYPERLINK(""x"")"`));
  assert.ok(lines[3].includes('"Pane; integrale"'));
});

test('provenienza e preferiti: validati e conservati', () => {
  const ch = { ...food, id: 'f2', name: 'Bresaola', brand: undefined, source: 'ch', sourceId: '705', favorite: true };
  delete ch.brand;
  const off = { ...food, id: 'f3', source: 'off', sourceId: '8000000000017', barcode: '8000000000017' };
  const r = parseBackup(JSON.stringify(buildBackup({ ...data, foods: [food, ch, off] })));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.foods, [food, ch, off]);
  // Backup della Fase 1, senza "source": resta un alimento personale.
  const legacy = { ...food };
  delete legacy.source;
  const r2 = parseBackup(JSON.stringify(buildBackup({ ...data, foods: [legacy] })));
  assert.equal(r2.ok, true);
  assert.equal(r2.data.foods[0].source, 'custom');
  for (const bad of [
    { ...food, source: 'web' },
    { ...food, source: 'ch' },
    { ...food, source: 'ch', sourceId: '../x' },
    { ...food, sourceId: '705' },
    { ...food, favorite: 'sì' },
  ]) assert.equal(parseBackup(JSON.stringify(buildBackup({ ...data, foods: [bad] }))).ok, false, JSON.stringify(bad));
});

test('voci stimate da foto: campo validato e conservato', () => {
  const est = { ...entry, id: 'e9', estimate: 'photo' };
  const txt = { ...entry, id: 'e10', estimate: 'text' };
  const r = parseBackup(JSON.stringify(buildBackup({ ...data, entries: [entry, est, txt] })));
  assert.equal(r.ok, true);
  assert.equal(r.data.entries[1].estimate, 'photo');
  assert.equal(r.data.entries[2].estimate, 'text', 'stima da descrizione');
  assert.equal('estimate' in r.data.entries[0], false);
  assert.equal(parseBackup(JSON.stringify(buildBackup({ ...data, entries: [{ ...entry, estimate: 'ai' }] }))).ok, false);
});
