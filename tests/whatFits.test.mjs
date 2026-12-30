import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mealBudget, whatFits } from '../dist/js/whatFits.js';

let seq = 0;
const D = '2026-12-22';
const e = (date, meal, foodId, kcal, protein, o = {}) => ({ id: `e${++seq}`, updatedAt: 1, createdAt: seq, date, meal, foodId, name: foodId, unit: 'g', qty: 100, per100: { kcal, fat: 1, carbs: 10, protein }, ...o });
const T = { kcal: 2000, protein: 120, carbs: 200, fat: 70 };
const days = ['2026-12-19', '2026-12-20', '2026-12-21'];
const usual = days.flatMap((d) => [e(d, 'breakfast', 'latte', 200, 10), e(d, 'lunch', 'riso', 800, 40), e(d, 'dinner', 'carne', 600, 50)]);
const values = (x) => ({ kcal: x.last.per100.kcal, protein: x.last.per100.protein });
const fits = (b, day, past, meal) => whatFits(b, day, past, meal, D, values);

test('budget: si tolgono i pasti principali successivi, con quanto prendono di solito', () => {
  const at = (meal, day = []) => { const b = mealBudget(T, day, usual, meal); return [b.kcal, b.protein, b.reserved]; };
  assert.deepEqual(at('breakfast'), [600, 30, ['lunch', 'dinner']]);
  assert.deepEqual(at('lunch', [e(D, 'breakfast', 'latte', 200, 10)]), [1200, 60, ['dinner']]);
  assert.deepEqual(at('dinner', [e(D, 'lunch', 'riso', 1300, 70)]), [700, 50, []]);
  assert.deepEqual(at('snack', [e(D, 'lunch', 'riso', 900, 40)]), [500, 30, ['dinner']], 'spuntino dopo pranzo');
  assert.deepEqual(at('breakfast', [e(D, 'dinner', 'carne', 500, 40)]), [1500, 80, []], 'pasti saltati prima della cena');
  assert.deepEqual(at('dinner', [e(D, 'lunch', 'riso', 1300, 70, { deleted: true })]), [2000, 120, []]);
});

test('budget: senza abbastanza storico non si toglie niente; proteine mai negative', () => {
  const b = mealBudget(T, [], usual.filter((x) => x.date !== days[0]), 'breakfast');
  assert.deepEqual([b.kcal, b.reserved], [2000, []]);
  const over = mealBudget(T, [e(D, 'lunch', 'riso', 2300, 150)], usual, 'dinner');
  assert.deepEqual([over.kcal, over.protein, over.left], [-300, 0, { kcal: -300, protein: 0 }]);
});

test('cosa ci sta: calorie, proteine prima, pranzo e cena insieme, niente di già presente', () => {
  const past = [e('2026-12-21', 'dinner', 'pollo', 220, 46), e('2026-12-21', 'dinner', 'pane', 270, 9), e('2026-12-20', 'lunch', 'lasagne', 640, 32), e('2026-12-20', 'dinner', 'pizza', 1000, 44), e('2026-12-20', 'dinner', 'caffe', 2, 0), e('2026-12-20', 'breakfast', 'latte', 100, 6), e('2026-10-01', 'dinner', 'vecchio', 100, 20)];
  const r = fits({ kcal: 700, protein: 50 }, [], past, 'dinner');
  assert.deepEqual(r.foods.map((x) => x.item.key), ['pollo', 'pane', 'lasagne']);
  assert.deepEqual(r.meals.map((x) => [x.item.date, x.kcal, x.protein]), [['2026-12-21', 490, 55]], 'pasto di ieri; quello con la pizza è troppo');
  const after = fits({ kcal: 480, protein: 4 }, [e(D, 'dinner', 'pollo', 220, 46)], past, 'dinner');
  assert.deepEqual([after.foods.map((x) => x.item.key), after.meals], [['pane'], []], 'pasto già iniziato: solo alimenti');
  assert.deepEqual(fits({ kcal: -10, protein: 0 }, [], past, 'dinner').foods, []);
  assert.equal(fits({ kcal: 100, protein: 0 }, [], past, 'snack').candidates, 0);
});

test('cosa ci sta: proteine già raggiunte, prima ciò che si mangia più spesso', () => {
  const past = [...days.map((d) => e(d, 'dinner', 'insalata', 90, 2)), e(days[2], 'dinner', 'pollo', 220, 46)];
  assert.deepEqual(fits({ kcal: 400, protein: 0 }, [], past, 'dinner').foods.map((x) => x.item.key), ['insalata', 'pollo']);
});
