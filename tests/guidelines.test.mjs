import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guidelineGap, guidelines } from '../dist/js/guidelines.js';

const grams = (kcal) => Object.fromEntries(guidelines(kcal).map((g) => [g.key, g.grams]));
const of = (key, kcal) => guidelines(kcal).find((g) => g.key === key);
const gap = (key, value, missing = 0) => guidelineGap(of(key), { value, missing });

test('quote del giorno: zuccheri e saturi seguono le calorie, fibre e sale no', () => {
  assert.deepEqual(grams(), { fiber: 25, sugars: 75, satFat: 22, salt: 5 });
  assert.deepEqual(grams(1600), { fiber: 25, sugars: 60, satFat: 18, salt: 5 });
  assert.deepEqual(grams(2800), { fiber: 25, sugars: 105, satFat: 31, salt: 5 });
});

test('fibre: quanto manca, senza eccesso', () => {
  assert.deepEqual(gap('fiber', 18.4), { text: 'mancano 7 g', over: false }, 'differenza tra i numeri mostrati');
  assert.equal(gap('fiber', 24).text, 'manca 1 g');
  assert.equal(gap('fiber', 0).text, 'mancano 25 g');
  assert.deepEqual(gap('fiber', 25), { text: 'obiettivo raggiunto', over: false });
  assert.deepEqual(gap('fiber', 60), { text: 'obiettivo raggiunto', over: false });
});

test('limiti: quanto resta o quanto si è oltre', () => {
  assert.deepEqual(gap('salt', 1.5), { text: 'restano 3,5 g', over: false });
  assert.equal(gap('salt', 4).text, 'resta 1 g');
  assert.deepEqual(gap('salt', 5), { text: 'restano 0 g', over: false });
  assert.deepEqual(gap('salt', 7.24), { text: 'oltre di 2,2 g', over: true });
  assert.deepEqual(gap('sugars', 90), { text: 'oltre di 15 g', over: true });
  assert.equal(gap('satFat', 8.5).text, 'restano 13,5 g');
});

test('dati mancanti: il totale è un minimo', () => {
  assert.equal(gap('fiber', 3, 1).text, 'mancano al massimo 22 g');
  assert.equal(gap('fiber', 30, 1).text, 'obiettivo raggiunto');
  assert.equal(gap('sugars', 40, 2).text, 'restano al massimo 35 g');
  assert.deepEqual(gap('salt', 6, 1), { text: 'oltre di almeno 1 g', over: true });
  assert.equal(guidelineGap(of('salt'), { missing: 2 }), undefined);
});
