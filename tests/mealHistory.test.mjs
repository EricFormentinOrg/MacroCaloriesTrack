import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HISTORY_DAYS, entryKey, estimateIdPrefix, mealHistory } from '../dist/js/mealHistory.js';

let seq = 0;
const per = (kcal) => ({ kcal, fat: 1, carbs: 10, protein: 5 });
function entry(date, meal, foodId, name, qty, extra = {}) {
  seq++;
  return { id: `e${seq}`, updatedAt: 1, createdAt: seq, date, meal, foodId, name, unit: 'g', qty, per100: per(100), ...extra };
}

test('chiave: alimento o ricetta per le voci normali, nome per le stime senza alimento', () => {
  assert.equal(entryKey({ foodId: 'f1', name: 'Pasta' }), 'f1');
  assert.equal(entryKey({ foodId: 'foto:abc', name: '  Spaghetti   al Pomodoro ' }), 'foto:spaghetti al pomodoro');
  assert.equal(entryKey({ foodId: 'foto:def', name: 'Spaghetti al pomodoro' }), 'foto:spaghetti al pomodoro', 'stesso piatto, id diversi');
  assert.equal(entryKey({ foodId: 'foto:x', name: 'Caffè' }), entryKey({ foodId: 'foto:y', name: 'caffe' }), 'accenti ignorati');
  assert.equal(entryKey({ foodId: 'testo:1', name: 'Pizza margherita' }), 'testo:pizza margherita', 'stima da descrizione');
  assert.equal(entryKey({ foodId: 'ch-378', name: 'Mela, cruda', estimate: 'photo' }), 'ch-378', 'stima legata a un alimento della banca dati');
  assert.equal(estimateIdPrefix('foto:1'), 'foto');
  assert.equal(estimateIdPrefix('testo:1'), 'testo');
  assert.equal(estimateIdPrefix('fotografia'), undefined);
  assert.equal(estimateIdPrefix('f1'), undefined);
});

test('alimenti: stesso pasto, giorni precedenti, più frequenti prima, ultima quantità', () => {
  const D = '2026-12-04';
  const rows = [
    entry('2026-12-03', 'lunch', 'pasta', 'Pasta', 90),
    entry('2026-12-03', 'lunch', 'insalata', 'Insalata', 80),
    entry('2026-12-02', 'lunch', 'pasta', 'Pasta', 100),
    entry('2026-12-02', 'lunch', 'pasta', 'Pasta', 20, { createdAt: 0 }), // stesso giorno: conta una volta
    entry('2026-12-01', 'lunch', 'pasta', 'Pasta', 110),
    entry('2026-12-01', 'lunch', 'pane', 'Pane', 50),
    entry('2026-11-30', 'lunch', 'pane', 'Pane', 60),
    entry('2026-12-03', 'dinner', 'pizza', 'Pizza', 300), // altro pasto
    entry(D, 'lunch', 'oggi', 'Già oggi', 100), // giorno stesso: escluso
    entry('2026-12-05', 'lunch', 'futuro', 'Domani', 100), // dopo: escluso
    entry('2026-11-19', 'lunch', 'vecchio', 'Troppo vecchio', 100), // oltre 14 giorni
    entry('2026-11-20', 'lunch', 'limite', 'Al limite', 100), // esattamente 14 giorni prima: incluso
    entry('2026-12-03', 'lunch', 'cancellato', 'Cancellato', 100, { deleted: true }),
  ];
  assert.equal(HISTORY_DAYS, 14);
  const { foods } = mealHistory(rows, 'lunch', D);
  assert.deepEqual(foods.map((f) => [f.key, f.days]), [['pasta', 3], ['pane', 2], ['insalata', 1], ['limite', 1]]);
  assert.equal(foods[0].last.qty, 90, 'ultima quantità: la più recente');
  assert.equal(foods[1].last.qty, 50);
  assert.equal(mealHistory(rows, 'lunch', D, 14, { foods: 2, meals: 5 }).foods.length, 2, 'limite del numero di alimenti');
  assert.deepEqual(mealHistory(rows, 'breakfast', D).foods, []);
  const sameDay = [entry('2026-12-03', 'lunch', 'primo', 'Primo', 100), entry('2026-12-03', 'lunch', 'olio', 'Olio', 10)];
  assert.deepEqual(mealHistory(sameDay, 'lunch', D).foods.map((f) => f.key), ['primo', 'olio'], 'stesso giorno: ordine del pasto');
});

test('stime da foto raggruppate per nome, con i valori dell’ultima', () => {
  const rows = [
    entry('2026-12-03', 'dinner', 'foto:1', 'Spaghetti al pomodoro', 250, { estimate: 'photo', per100: per(150) }),
    entry('2026-12-01', 'dinner', 'foto:2', 'Spaghetti al pomodoro', 200, { estimate: 'photo', per100: per(140) }),
  ];
  const [f] = mealHistory(rows, 'dinner', '2026-12-04').foods;
  assert.equal(f.days, 2);
  assert.equal(f.last.qty, 250);
  assert.equal(f.last.per100.kcal, 150);
  assert.equal(f.last.estimate, 'photo');
});

test('pasti interi: almeno due voci, dal più recente, combinazioni non ripetute', () => {
  const rows = [
    entry('2026-12-03', 'lunch', 'pasta', 'Pasta', 100),
    entry('2026-12-03', 'lunch', 'insalata', 'Insalata', 100),
    entry('2026-12-02', 'lunch', 'insalata', 'Insalata', 80),
    entry('2026-12-02', 'lunch', 'pasta', 'Pasta', 120), // stessa combinazione del 3: ripetizione
    entry('2026-12-01', 'lunch', 'pasta', 'Pasta', 100), // una sola voce: niente pasto intero
    entry('2026-11-30', 'lunch', 'riso', 'Riso', 100),
    entry('2026-11-30', 'lunch', 'pollo', 'Pollo', 150),
  ];
  const { meals } = mealHistory(rows, 'lunch', '2026-12-04');
  assert.deepEqual(meals.map((m) => [m.date, m.repeats, m.entries.map((e) => e.name)]), [
    ['2026-12-03', 1, ['Pasta', 'Insalata']],
    ['2026-11-30', 0, ['Riso', 'Pollo']],
  ]);
  assert.equal(meals[0].kcal, 200, 'kcal della voce più recente: 100 g + 100 g a 100 kcal/100 g');
  assert.equal(meals[1].kcal, 250);
  assert.equal(mealHistory(rows, 'lunch', '2026-12-04', 14, { foods: 12, meals: 1 }).meals.length, 1);
});
