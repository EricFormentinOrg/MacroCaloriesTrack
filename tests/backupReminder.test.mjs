import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBackupDue } from '../dist/js/backupReminder.js';

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();

test('promemoria di backup dopo 30 giorni', () => {
  const start = at(2026, 11, 11);
  assert.equal(isBackupDue({}, start, '2026-12-10'), false, 'dal primo uso, 29 giorni');
  assert.equal(isBackupDue({}, start, '2026-12-11'), true, '30 giorni');
  const exported = { lastExport: at(2026, 12, 23, 23) };
  assert.equal(isBackupDue(exported, start, '2026-12-23'), false);
  assert.equal(isBackupDue(exported, start, '2027-01-21'), false, 'contano i giorni, non le ore');
  assert.equal(isBackupDue(exported, start, '2027-01-22'), true);
});

test('promemoria di backup rimandato di una settimana', () => {
  const marks = { lastExport: at(2026, 11, 1), snoozedAt: at(2026, 12, 23) };
  assert.equal(isBackupDue(marks, 0, '2026-12-23'), false);
  assert.equal(isBackupDue(marks, 0, '2026-12-29'), false);
  assert.equal(isBackupDue(marks, 0, '2026-12-30'), true);
  assert.equal(isBackupDue({ snoozedAt: at(2026, 12, 23) }, at(2026, 11, 1), '2026-12-30'), true, 'anche senza nessun backup');
  assert.equal(isBackupDue({ lastExport: at(2026, 12, 24), snoozedAt: at(2026, 12, 1) }, 0, '2026-12-30'), false, 'un backup recente vale più della pausa scaduta');
});
