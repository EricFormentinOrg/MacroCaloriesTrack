import assert from 'node:assert/strict';
import { test } from 'node:test';
import { breakdown } from '../dist/js/contributors.js';

let seq = 0;
const e = (foodId, name, qty, per100 = {}, o = {}) => ({ id: `e${++seq}`, updatedAt: 1, createdAt: seq, date: '2026-12-22', meal: 'lunch', foodId, name, unit: 'g', qty, per100: { kcal: 100, fat: 2, carbs: 10, protein: 5, ...per100 }, ...o });

test('contributi: stesso alimento sommato, ordine, quote', () => {
  const b = breakdown([e('a', 'Pane', 100, { salt: 1 }), e('b', 'Prosciutto', 50, { salt: 6 }), e('a', 'Pane integrale', 100, { salt: 1 }, { date: '2026-12-23' }), e('c', 'Eliminata', 100, { salt: 9 }, { deleted: true })], 'salt');
  assert.equal(b.total, 5);
  assert.deepEqual(b.items.map((x) => [x.name, x.value, x.share, x.count]), [['Prosciutto', 3, 0.6, 1], ['Pane integrale', 2, 0.4, 2]], 'nome più recente');
  assert.deepEqual(b.missing, []);
});

test('contributi: voci senza dato a parte, zero non elencato', () => {
  const b = breakdown([e('a', 'Pane', 100), e('a', 'Pane', 50), e('o', 'Olio', 10, { carbs: 0, fat: 100 }), e('m', 'Mela', 100, { sugars: 12 })], 'sugars');
  assert.equal(b.total, 12);
  assert.deepEqual(b.items.map((x) => x.name), ['Mela'], 'olio: zuccheri zero perché non ha carboidrati');
  assert.deepEqual(b.missing, [{ name: 'Pane', count: 2 }]);
  assert.equal(breakdown([e('a', 'Pane', 100)], 'salt').total, undefined);
  assert.deepEqual(breakdown([], 'kcal'), { items: [], missing: [] });
});

test('contributi: piatti stimati con lo stesso nome insieme', () => {
  const b = breakdown([e('foto:1', 'Pizza', 100), e('foto:2', 'pizza', 100), e('w', 'Acqua', 500, { kcal: 0 })], 'kcal');
  assert.deepEqual(b.items.map((x) => [x.value, x.count, x.share]), [[200, 2, 1]]);
});
