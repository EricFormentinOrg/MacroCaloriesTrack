import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fmtAmount, fmtQty, roundQty } from '../dist/js/format.js';
import { recipeAsFood, routineFromEntries } from '../dist/js/recipe.js';

test('quantità piccole: due decimali sotto 1, mai arrotondate a zero', () => {
  assert.equal(roundQty(0.04), 0.04);
  assert.equal(roundQty(0.014), 0.01);
  assert.equal(roundQty(0.004), 0, 'sotto il minimo: il foglio la rifiuta');
  assert.equal(roundQty(1.26), 1.3);
  assert.equal(roundQty(170.04), 170);
  assert.equal(fmtAmount(0.04), '0,04');
  assert.equal(fmtAmount(5.25), '5,3');
  assert.equal(fmtAmount(170), '170');
  assert.equal(fmtQty({ qty: 0.04, unit: 'g' }), '0,04 g');
  assert.equal(fmtQty({ qty: 42.5, unit: 'g', serving: { label: 'vasetto', qty: 170, count: 0.25 } }), '0,25 × vasetto (43 g)');
});

test('ricetta di pochissimi grammi: la porzione non diventa zero', () => {
  const ref = (qty) => ({ refId: 'f', name: 'Zafferano', unit: 'g', qty, per100: { kcal: 310, fat: 6, carbs: 65, protein: 11 } });
  const r = { id: 'r', name: 'Spezie', servings: 2, createdAt: 1, updatedAt: 1 };
  assert.deepEqual(recipeAsFood({ ...r, ingredients: [ref(0.08)] }).servings, [{ label: 'porzione', qty: 0.04 }]);
  assert.deepEqual(recipeAsFood({ ...r, ingredients: [ref(0)] }).servings, [], 'peso zero: nessuna porzione');
  const e = (id, qty) => ({ id, date: '2026-11-11', meal: 'lunch', foodId: 'f', name: 'x', unit: 'g', qty, per100: { kcal: 1, fat: 0, carbs: 0, protein: 0 }, createdAt: 1, updatedAt: 1 });
  assert.equal(routineFromEntries([e('a', 0), e('b', 5)], new Set()).length, 1, 'le voci da zero non entrano nella routine');
});
