import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  makeLookup, makeRef, per100Of, recipeAsFood, recipePer100, recipeServing, recipeTotals, recipeWeight, refreshRef, resolve,
  routineFromEntries, sumStrict, withQty,
} from '../dist/js/recipe.js';

// Valori sintetici per i calcoli, non dati nutrizionali reali.
const spaghetti = { id: 'f1', updatedAt: 1, createdAt: 1, name: 'Spaghetti', unit: 'g', source: 'custom', servings: [],
  per100: { kcal: 359, fat: 2, satFat: 0.5, carbs: 71, sugars: 3.5, fiber: 3, protein: 13, salt: 0.01 } };
const passata = { id: 'f2', updatedAt: 1, createdAt: 1, name: 'Passata', unit: 'g', source: 'custom', servings: [],
  per100: { kcal: 36, fat: 0.2, carbs: 6, sugars: 5, protein: 1.4, salt: 0.4 } };
const olio = { id: 'f3', updatedAt: 1, createdAt: 1, name: 'Olio', unit: 'ml', source: 'custom', servings: [{ label: 'cucchiaio', qty: 10 }],
  per100: { kcal: 899, fat: 99.9, satFat: 14, carbs: 0, sugars: 0, protein: 0, salt: 0 } };
const foods = new Map([spaghetti, passata, olio].map((f) => [f.id, f]));
const ings = [makeRef('f1', spaghetti, 80), makeRef('f2', passata, 100), makeRef('f3', olio, 10, { label: 'cucchiaio', qty: 10, count: 1 })];
const recipe = { id: 'r1', updatedAt: 2, createdAt: 2, name: 'Pasta al pomodoro', ingredients: ings, finalWeight: 300, servings: 2 };

test('somma rigorosa: un nutriente facoltativo mancante in una voce non compare', () => {
  const s = sumStrict([{ kcal: 10, fat: 1, carbs: 2, protein: 3, fiber: 1 }, { kcal: 5, fat: 0, carbs: 1, protein: 1 }]);
  assert.deepEqual(s, { kcal: 15, fat: 1, carbs: 3, protein: 4 });
  assert.deepEqual(sumStrict([]), { kcal: 0, fat: 0, carbs: 0, protein: 0 });
});

test('ricetta: totali, peso finale, valori per 100 g e porzione', () => {
  const lookup = makeLookup(foods, new Map());
  const t = recipeTotals(recipe, lookup);
  // 0,8 × 359 + 1 × 36 + 0,1 × 899 = 413,1
  assert.ok(Math.abs(t.kcal - 413.1) < 1e-9);
  assert.ok(Math.abs(t.fat - 11.79) < 1e-9);
  assert.equal(t.fiber, undefined, 'la passata non riporta le fibre');
  assert.equal(t.satFat, undefined);
  assert.ok(Math.abs(t.sugars - 7.8) < 1e-9);
  assert.equal(recipeWeight(recipe), 300);
  assert.deepEqual(recipePer100(recipe, lookup), { kcal: 138, fat: 3.9, carbs: 20.9, sugars: 2.6, protein: 3.9, salt: 0.14 });
  assert.deepEqual(recipeServing(recipe), { label: 'porzione', qty: 150 });
  // Senza peso finale: somma degli ingredienti, ml contati come g (80 + 100 + 10).
  const raw = { ...recipe, finalWeight: undefined };
  assert.equal(recipeWeight(raw), 190);
  assert.equal(recipePer100(raw, lookup).kcal, 217);
  assert.deepEqual(recipeServing({ ...raw, servings: 3 }), { label: 'porzione', qty: 63.3 });
  assert.deepEqual(per100Of({ kcal: 10, fat: 1, carbs: 1, protein: 1 }, 0), { kcal: 0, fat: 0, carbs: 0, protein: 0 }, 'peso zero');
  const asFood = recipeAsFood(recipe, lookup);
  assert.equal(asFood.unit, 'g');
  assert.equal(asFood.name, 'Pasta al pomodoro');
  assert.deepEqual(asFood.servings, [{ label: 'porzione', qty: 150 }]);
});

test('i valori seguono gli alimenti; se un alimento è eliminato vale la copia salvata', () => {
  const changed = new Map(foods);
  changed.set('f1', { ...spaghetti, name: 'Spaghetti integrali', per100: { ...spaghetti.per100, kcal: 330 } });
  const live = makeLookup(changed, new Map());
  // 0,8 × 330 + 36 + 89,9 = 389,9 → /3 = 130
  assert.equal(recipePer100(recipe, live).kcal, 130, 'alimento corretto: la ricetta si aggiorna');
  assert.equal(resolve(ings[0], live).name, 'Spaghetti integrali');
  const gone = new Map(foods);
  gone.set('f1', { ...spaghetti, deleted: true });
  const r = resolve(ings[0], makeLookup(gone, new Map()));
  assert.equal(r.missing, true);
  assert.equal(r.per100.kcal, 359, 'copia salvata');
  assert.equal(recipePer100(recipe, makeLookup(new Map(), new Map())).kcal, 138, 'senza alimenti: tutte le copie');
  const refreshed = refreshRef(ings[0], live);
  assert.equal(refreshed.name, 'Spaghetti integrali');
  assert.equal(refreshed.per100.kcal, 330);
  assert.equal(refreshed.qty, 80);
  assert.deepEqual(refreshRef(ings[0], makeLookup(gone, new Map())), ings[0], 'alimento eliminato: copia invariata');
});

test('routine: voci di ricetta con i valori correnti della ricetta', () => {
  const recipes = new Map([['r1', recipe]]);
  const lookup = makeLookup(foods, recipes);
  const item = { kind: 'recipe', refId: 'r1', name: 'Vecchio nome', unit: 'g', qty: 150, per100: { kcal: 1, fat: 0, carbs: 0, protein: 0 } };
  const c = resolve(item, lookup);
  assert.equal(c.name, 'Pasta al pomodoro');
  assert.equal(c.per100.kcal, 138);
  assert.equal(resolve({ ...item, kind: 'food' }, lookup).missing, true, 'una ricetta non è un alimento');
  assert.equal(resolve(item, makeLookup(foods, new Map([['r1', { ...recipe, deleted: true }]]))).per100.kcal, 1, 'ricetta eliminata: copia');
});

test('routine dal pasto del diario e quantità modificate', () => {
  const entries = [
    { id: 'e1', updatedAt: 1, createdAt: 1, date: '2026-11-29', meal: 'breakfast', foodId: 'f3', name: 'Olio', unit: 'ml', qty: 20,
      per100: olio.per100, serving: { label: 'cucchiaio', qty: 10, count: 2 } },
    { id: 'e2', updatedAt: 1, createdAt: 2, date: '2026-11-29', meal: 'breakfast', foodId: 'r1', name: 'Pasta al pomodoro', unit: 'g', qty: 150, per100: { kcal: 138, fat: 3.9, carbs: 20.9, protein: 3.9 } },
    { id: 'e3', updatedAt: 1, createdAt: 3, date: '2026-11-29', meal: 'breakfast', foodId: 'foto:x', name: 'Stima', unit: 'g', qty: 50, per100: passata.per100, deleted: true },
  ];
  const items = routineFromEntries(entries, new Set(['r1']));
  assert.equal(items.length, 2, 'voci eliminate escluse');
  assert.deepEqual(items[0], { kind: 'food', refId: 'f3', name: 'Olio', unit: 'ml', qty: 20, per100: olio.per100, serving: { label: 'cucchiaio', qty: 10, count: 2 } });
  assert.equal(items[1].kind, 'recipe');
  assert.deepEqual(withQty(items[0], 20).serving, { label: 'cucchiaio', qty: 10, count: 2 }, 'stessa quantità: porzione conservata');
  const changed = withQty(items[0], 25);
  assert.equal(changed.qty, 25);
  assert.equal('serving' in changed, false, 'quantità diversa: porzione tolta');
});
