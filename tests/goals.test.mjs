import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertValid, buildBackup, parseBackup, parseRecords } from '../dist/js/backup.js';
import { closedGoal, planOn, profileOn, sameGoal } from '../dist/js/goals.js';

const lose = { activity: 1.55, goal: 'lose', rateKgWeek: 0.5, proteinPerKg: 1.8, fatPct: 25, manual: false };
const keep = { ...lose, goal: 'maintain', rateKgWeek: 0 };
const manual = { ...lose, manual: true, manualTargets: { kcal: 2000, protein: 150, carbs: 200, fat: 66 } };
const person = { id: 'profile', updatedAt: 1, sex: 'm', birthDate: '1990-01-01', heightCm: 180 };
const profile = (goal) => ({ ...person, ...goal });
const past = (date, goal, o = {}) => ({ id: date, date, updatedAt: 1, ...goal, ...o });
const weights = [{ id: '2026-01-01', date: '2026-01-01', kg: 80, updatedAt: 1 }];
const kcal = (p, goals, d) => Math.round(planOn(p, goals, weights, d).targets.kcal);

test('cambio di obiettivo: si conserva quello precedente, una volta al giorno', () => {
  const g = closedGoal(profile(lose), keep, '2026-12-22', [], 9);
  assert.deepEqual(g, { id: '2026-12-22', date: '2026-12-22', updatedAt: 9, ...lose });
  assertValid('goals', [g]);
  assert.equal(closedGoal(undefined, keep, '2026-12-22', [], 9), undefined, 'primo profilo: niente da conservare');
  assert.equal(closedGoal(profile(lose), { ...lose }, '2026-12-22', [], 9), undefined, 'obiettivo uguale');
  // Seconda modifica nello stesso giorno: l'obiettivo provato per qualche minuto non è mai valso per un giorno.
  assert.equal(closedGoal(profile(keep), manual, '2026-12-22', [g], 10), undefined);
  assert.ok(closedGoal(profile(keep), manual, '2026-12-23', [g], 10), 'il giorno dopo sì');
});

test('obiettivo uguale: con i valori a mano contano solo quelli', () => {
  assert.ok(sameGoal(manual, { ...manual, activity: 1.2, goal: 'gain' }));
  assert.ok(!sameGoal(manual, { ...manual, manualTargets: { ...manual.manualTargets, kcal: 2100 } }));
  assert.ok(!sameGoal(manual, lose));
  assert.ok(!sameGoal(lose, { ...lose, activity: 1.2 }));
  assert.ok(sameGoal(lose, { ...lose, manualTargets: manual.manualTargets }), 'valori a mano conservati ma non attivi');
});

test('ogni giorno ha l’obiettivo di allora', () => {
  // Manuale fino al 9, dimagrimento dal 10 al 19, mantenimento dal 20.
  const goals = [past('2026-12-20', lose), past('2026-12-10', manual)];
  const p = profile(keep);
  assert.equal(kcal(p, goals, '2026-11-01'), 2000);
  assert.equal(kcal(p, goals, '2026-12-09'), 2000);
  assert.equal(kcal(p, goals, '2026-12-10'), kcal(profile(lose), [], '2026-12-10'));
  assert.equal(kcal(p, goals, '2026-12-19'), kcal(profile(lose), [], '2026-12-19'));
  assert.equal(kcal(p, goals, '2026-12-20'), kcal(p, [], '2026-12-20'));
  assert.equal(kcal(p, goals, '2027-01-05'), kcal(p, [], '2027-01-05'));
  assert.equal(kcal(p, [past('2026-12-20', lose, { deleted: true })], '2026-12-01'), kcal(p, [], '2026-12-01'), 'tombstone ignorato');
  const then = profileOn(profile(manual), [past('2026-12-20', lose)], '2026-12-01');
  assert.equal(then.manualTargets, undefined, 'gli obiettivi a mano di oggi non finiscono nel passato');
  assert.equal(then.heightCm, 180);
  assert.equal(planOn(undefined, goals, weights, '2026-12-01'), undefined);
  assert.equal(planOn(p, goals, [], '2026-12-01'), undefined, 'senza peso');
});

test('backup: obiettivi passati salvati, validati e facoltativi', () => {
  const data = { profile: profile(keep), foods: [], entries: [], weights, recipes: [], routines: [], goals: [past('2026-12-20', lose), past('2026-12-10', manual)] };
  const file = JSON.parse(JSON.stringify(buildBackup(data)));
  const back = parseBackup(JSON.stringify(file));
  assert.deepEqual(back.data?.goals, data.goals);
  delete file.data.goals;
  assert.deepEqual(parseBackup(JSON.stringify(file)).data.goals, [], 'backup precedenti al 22/12/2026');
  const bad = [{ ...past('2026-12-20', lose), id: 'x' }, past('2026-13-20', lose), past('2026-12-20', { ...lose, goal: 'x' }), past('2026-12-20', { ...lose, activity: 9 }),
    past('2026-12-20', { ...manual, manualTargets: { kcal: -1, protein: 1, carbs: 1, fat: 1 } }), past('2026-12-20', { ...lose, manual: 'no' })];
  for (const g of bad) assert.throws(() => parseRecords('goals', [g]), /dati non validi/);
  assert.equal('extra' in parseRecords('goals', [{ ...past('2026-12-20', lose), extra: 1 }])[0], false);
});
