import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encryptJSON } from '../dist/js/crypto.js';
import { ContentError, pathLabel } from '../dist/js/sync.js';
import {
  ConflictError, META_PATH, WrongPassphrase, createRemote, decodeFile, diaryPath, encodeFile, joinRemote, kindOf, parseMeta, syncOnce,
} from '../dist/js/sync.js';

const FAST = 1000; // iterazioni ridotte solo per velocità dei test

/** Dropbox in memoria: revisioni crescenti e conflitti come upload con mode add/update + strict_conflict. */
function memoryRemote() {
  const files = new Map();
  let n = 0;
  const remote = {
    files,
    writes: 0,
    async list() { return [...files].map(([path, f]) => ({ path, rev: f.rev })); },
    async read(path) { const f = files.get(path); return f ? { rev: f.rev, data: f.data } : undefined; },
    async write(path, data, rev) {
      const cur = files.get(path);
      if (rev === null ? cur : !cur || cur.rev !== rev) throw new ConflictError('conflitto');
      const next = { rev: (++n).toString(16).padStart(9, '0'), data };
      files.set(path, next);
      remote.writes++;
      return next.rev;
    },
  };
  return remote;
}

/** Dispositivo in memoria: stesso partizionamento dell'adattatore IndexedDB. */
function memoryLocal() {
  const stores = { profile: new Map(), foods: new Map(), weights: new Map(), entries: new Map(), recipes: new Map(), routines: new Map(), goals: new Map() };
  const which = (path) => stores[kindOf(path)];
  return {
    stores,
    async paths() {
      const out = [];
      if (stores.profile.size) out.push('/profile.enc');
      if (stores.foods.size) out.push('/foods.enc');
      if (stores.weights.size) out.push('/weights.enc');
      if (stores.recipes.size) out.push('/recipes.enc');
      if (stores.routines.size) out.push('/routines.enc');
      if (stores.goals.size) out.push('/goals.enc');
      for (const e of stores.entries.values()) out.push(diaryPath(e.date));
      return [...new Set(out)];
    },
    async read(path) {
      const s = which(path);
      const all = [...s.values()];
      return kindOf(path) === 'entries' ? all.filter((e) => diaryPath(e.date) === path) : all;
    },
    async write(path, records) { for (const r of records) which(path).set(r.id, r); },
  };
}

const food = (id, name, t) => ({ id, name, unit: 'g', per100: { kcal: 100, fat: 1, carbs: 10, protein: 5 }, servings: [], source: 'custom', createdAt: t, updatedAt: t });
const entry = (id, date, qty, t, extra = {}) => ({ id, date, meal: 'lunch', foodId: 'f1', name: 'Pasta', unit: 'g', qty, per100: { kcal: 350, fat: 2, carbs: 70, protein: 12 }, createdAt: t, updatedAt: t, ...extra });

/** File cifrato con contenuto qualsiasi, anche non valido: come lo scriverebbe un'altra versione dell'app. */
const rawFile = async (key, path, records) =>
  new TextEncoder().encode(JSON.stringify(await encryptJSON(key, { app: 'MacroCaloriesTrack', format: 1, kind: kindOf(path), records }, path)));

async function setupTwoDevices() {
  const remote = memoryRemote();
  const a = memoryLocal();
  const b = memoryLocal();
  const keyA = await createRemote(remote, 'cavallo batteria graffetta corretta', FAST);
  assert.ok(keyA);
  assert.throws(() => parseMeta(remote.files.get(META_PATH).data), /parametri della chiave/, 'in produzione almeno 100.000 iterazioni');
  const meta = parseMeta(remote.files.get(META_PATH).data, FAST);
  assert.equal(meta.kdf.iterations, FAST);
  await assert.rejects(joinRemote(meta, 'passphrase sbagliata'), WrongPassphrase);
  const keyB = await joinRemote(meta, 'cavallo batteria graffetta corretta');
  return { remote, a, b, keyA, keyB };
}

test('meta.json: creazione, secondo dispositivo, creazione concorrente', async () => {
  const { remote } = await setupTwoDevices();
  assert.equal(await createRemote(remote, 'altra', FAST), undefined, 'meta già presente: usare joinRemote');
  const text = new TextDecoder().decode(remote.files.get(META_PATH).data);
  assert.doesNotMatch(text, /cavallo/, 'la passphrase non va mai su Dropbox');
  for (const bad of [{}, { app: 'MacroCaloriesTrack', format: 2 }, { ...JSON.parse(text), kdf: { ...JSON.parse(text).kdf, iterations: 10 } }]) {
    assert.throws(() => parseMeta(new TextEncoder().encode(JSON.stringify(bad)), FAST));
  }
});

test('due dispositivi: invio, ricezione, modifiche e cancellazioni', async () => {
  const { remote, a, b, keyA, keyB } = await setupTwoDevices();
  a.stores.foods.set('f1', food('f1', 'Pasta', 1));
  a.stores.entries.set('e1', entry('e1', '2026-11-12', 80, 1));
  a.stores.entries.set('e2', entry('e2', '2026-10-31', 90, 1));
  let sa = await syncOnce(a, remote, keyA, { files: {} });
  assert.equal(sa.pushed, 3);
  assert.deepEqual([...remote.files.keys()].sort(), ['/diary/2026-10.enc', '/diary/2026-11.enc', '/foods.enc', META_PATH]);
  // Nessuna modifica: nessuna scrittura.
  const writes = remote.writes;
  sa = await syncOnce(a, remote, keyA, sa.state);
  assert.equal(remote.writes, writes);
  assert.equal(sa.pushed + sa.pulled, 0);

  let sb = await syncOnce(b, remote, keyB, { files: {} });
  assert.equal(sb.pulled, 3);
  assert.equal(sb.pushed, 0, 'ha ricevuto e basta');
  assert.deepEqual(b.stores.entries.get('e1'), a.stores.entries.get('e1'));

  // B modifica una voce e cancella l'alimento (tombstone); A riceve.
  b.stores.entries.set('e1', entry('e1', '2026-11-12', 120, 1, { updatedAt: 5 }));
  b.stores.foods.set('f1', { ...food('f1', 'Pasta', 1), deleted: true, updatedAt: 6 });
  sb = await syncOnce(b, remote, keyB, sb.state);
  assert.equal(sb.pushed, 2);
  sa = await syncOnce(a, remote, keyA, sa.state);
  assert.equal(a.stores.entries.get('e1').qty, 120);
  assert.equal(a.stores.foods.get('f1').deleted, true);
});

test('obiettivi passati: file proprio, sincronizzati tra i dispositivi', async () => {
  assert.equal(kindOf('/goals.enc'), 'goals');
  assert.equal(pathLabel('/goals.enc'), 'obiettivi passati');
  const { remote, a, b, keyA, keyB } = await setupTwoDevices();
  const goal = (date) => ({ id: date, date, activity: 1.55, goal: 'lose', rateKgWeek: 0.5, proteinPerKg: 1.8, fatPct: 25, manual: false, updatedAt: 1 });
  a.stores.goals.set('2026-12-20', goal('2026-12-20'));
  b.stores.goals.set('2026-12-10', goal('2026-12-10'));
  await syncOnce(a, remote, keyA, { files: {} });
  assert.ok(remote.files.has('/goals.enc'));
  const sb = await syncOnce(b, remote, keyB, { files: {} });
  assert.deepEqual(sb.errors, []);
  assert.deepEqual([...b.stores.goals.keys()].sort(), ['2026-12-10', '2026-12-20']);
  await syncOnce(a, remote, keyA, { files: {} });
  assert.deepEqual([...a.stores.goals.keys()].sort(), ['2026-12-10', '2026-12-20']);
});

test('ricette e routine: file propri, cifrati, ignorati dalle versioni che non li conoscono', async () => {
  assert.equal(kindOf('/recipes.enc'), 'recipes');
  assert.equal(kindOf('/routines.enc'), 'routines');
  assert.equal(kindOf('/ricette.enc'), undefined);
  const { remote, a, b, keyA, keyB } = await setupTwoDevices();
  const ref = { refId: 'f1', name: 'Pasta', unit: 'g', qty: 80, per100: { kcal: 350, fat: 2, carbs: 70, protein: 12 } };
  a.stores.recipes.set('r1', { id: 'r1', name: 'Pasta segreta', ingredients: [ref], servings: 1, createdAt: 1, updatedAt: 1, instructions: 'Cuoci 10 minuti.' });
  a.stores.routines.set('u1', { id: 'u1', name: 'Pranzo veloce', items: [{ kind: 'recipe', ...ref, refId: 'r1' }], createdAt: 1, updatedAt: 1 });
  const sa = await syncOnce(a, remote, keyA, { files: {} });
  assert.equal(sa.pushed, 2);
  assert.ok(remote.files.has('/recipes.enc') && remote.files.has('/routines.enc'));
  assert.doesNotMatch(new TextDecoder().decode(remote.files.get('/recipes.enc').data), /Pasta segreta|Cuoci/, 'cifrato');
  const sb = await syncOnce(b, remote, keyB, { files: {} });
  assert.equal(sb.pulled, 2);
  assert.deepEqual(b.stores.recipes.get('r1'), a.stores.recipes.get('r1'));
  assert.equal(b.stores.routines.get('u1').items[0].kind, 'recipe');
  // Una ricetta non valida rende rifiutato il file intero, come per gli altri dati: in lettura e in scrittura.
  const empty = { id: 'r2', name: 'Vuota', ingredients: [], servings: 1, createdAt: 1, updatedAt: 1 };
  await assert.rejects(decodeFile(keyA, '/recipes.enc', await rawFile(keyA, '/recipes.enc', [empty])), /^Error: ricette: .*ingredienti non validi \(“Vuota”\)/);
  await assert.rejects(encodeFile(keyA, '/recipes.enc', [empty]), ContentError, 'un record non valido non parte');
});

test('un file con dati non validi viene saltato, gli altri si sincronizzano', async () => {
  assert.equal(pathLabel('/diary/2026-11.enc'), 'diario di novembre 2026');
  assert.equal(pathLabel('/weights.enc'), 'pesate');
  const { remote, a, b, keyA, keyB } = await setupTwoDevices();
  const ref = { refId: 'f1', name: 'Pasta', unit: 'g', qty: 80, per100: { kcal: 350, fat: 2, carbs: 70, protein: 12 } };
  const good = { id: 'r1', name: 'Buona', ingredients: [ref], servings: 1, createdAt: 1, updatedAt: 1 };
  const weight = { id: '2026-11-12', date: '2026-11-12', kg: 80, updatedAt: 1 };
  a.stores.foods.set('f1', food('f1', 'Pasta', 1));
  a.stores.recipes.set('r1', good);
  a.stores.weights.set(weight.id, weight);
  await syncOnce(a, remote, keyA, { files: {} });

  // Il file delle ricette su Dropbox contiene un record che questa versione non sa leggere.
  const badBytes = await rawFile(keyA, '/recipes.enc', [{ ...good, servings: 0 }]);
  remote.files.set('/recipes.enc', { rev: 'ffffffff1', data: badBytes });
  b.stores.recipes.set('r9', { ...good, id: 'r9', name: 'Solo su B' });
  b.stores.foods.set('f2', food('f2', 'Riso', 2));
  let sb = await syncOnce(b, remote, keyB, { files: {} });
  assert.equal(sb.errors.length, 1);
  assert.match(sb.errors[0], /^ricette: .*servings.*“Buona”/);
  assert.equal(b.stores.weights.get(weight.id).kg, 80, 'le pesate, dopo le ricette, arrivano lo stesso');
  assert.deepEqual([...b.stores.foods.keys()].sort(), ['f1', 'f2']);
  assert.equal(remote.files.get('/recipes.enc').data, badBytes, 'il file illeggibile non viene sovrascritto');
  assert.deepEqual([...b.stores.recipes.keys()], ['r9'], 'e in locale non cambia niente');
  assert.equal(sb.state.files['/recipes.enc'], undefined, 'si riprova al giro successivo');

  // Il file torna leggibile: al giro dopo si recupera tutto.
  remote.files.set('/recipes.enc', { rev: 'ffffffff2', data: await rawFile(keyA, '/recipes.enc', [good]) });
  sb = await syncOnce(b, remote, keyB, sb.state);
  assert.deepEqual(sb.errors, []);
  assert.deepEqual([...b.stores.recipes.keys()].sort(), ['r1', 'r9']);

  // Record non valido in locale: il suo file non parte, gli altri sì.
  b.stores.recipes.set('r8', { ...good, id: 'r8', name: 'Rotta', servings: 0 });
  b.stores.foods.set('f3', food('f3', 'Orzo', 3));
  const before = remote.files.get('/recipes.enc').rev;
  sb = await syncOnce(b, remote, keyB, sb.state);
  assert.match(sb.errors[0], /“Rotta”/);
  assert.equal(remote.files.get('/recipes.enc').rev, before);
  assert.equal(sb.pushed, 1, 'gli alimenti partono');
  // Un errore di rete invece ferma il giro.
  remote.read = async () => { throw new Error('rete'); };
  remote.files.set('/foods.enc', { rev: 'ffffffff3', data: remote.files.get('/foods.enc').data });
  await assert.rejects(syncOnce(b, remote, keyB, sb.state), /rete/);
});

test('ingrediente con quantità zero salvato dalle versioni precedenti: si sincronizza', async () => {
  const { remote, a, b, keyA, keyB } = await setupTwoDevices();
  const ref = { refId: 'f1', name: 'Zafferano', unit: 'g', qty: 0, per100: { kcal: 310, fat: 6, carbs: 65, protein: 11 } };
  a.stores.recipes.set('r1', { id: 'r1', name: 'Risotto', ingredients: [ref], servings: 1, createdAt: 1, updatedAt: 1 });
  assert.deepEqual((await syncOnce(a, remote, keyA, { files: {} })).errors, []);
  const sb = await syncOnce(b, remote, keyB, { files: {} });
  assert.deepEqual(sb.errors, []);
  assert.equal(b.stores.recipes.get('r1').ingredients[0].qty, 0);
});

test('modifiche offline sullo stesso mese: conflitto risolto senza perdite', async () => {
  const { remote, a, b, keyA, keyB } = await setupTwoDevices();
  a.stores.entries.set('e1', entry('e1', '2026-11-12', 80, 1));
  let sa = await syncOnce(a, remote, keyA, { files: {} });
  let sb = await syncOnce(b, remote, keyB, { files: {} });
  // Entrambi offline: A aggiunge e2, B aggiunge e3 e modifica e1.
  a.stores.entries.set('e2', entry('e2', '2026-11-13', 50, 10));
  b.stores.entries.set('e3', entry('e3', '2026-11-14', 60, 11));
  b.stores.entries.set('e1', entry('e1', '2026-11-12', 99, 1, { updatedAt: 12 }));
  sa = await syncOnce(a, remote, keyA, sa.state);
  // B scrive con una revisione vecchia: conflitto, rilettura, unione, nuovo invio.
  sb = await syncOnce(b, remote, keyB, sb.state);
  sa = await syncOnce(a, remote, keyA, sa.state);
  for (const dev of [a, b]) {
    assert.deepEqual([...dev.stores.entries.keys()].sort(), ['e1', 'e2', 'e3']);
    assert.equal(dev.stores.entries.get('e1').qty, 99);
  }
  // Conflitto forzato a metà scrittura: un altro dispositivo scrive tra lettura e invio.
  const realWrite = remote.write;
  let injected = false;
  remote.write = async (path, data, rev) => {
    if (!injected && path === '/diary/2026-11.enc') {
      injected = true;
      const other = await encodeFile(keyB, path, [...b.stores.entries.values(), entry('e4', '2026-11-15', 70, 20)]);
      await realWrite(path, other, remote.files.get(path).rev);
    }
    return realWrite(path, data, rev);
  };
  a.stores.entries.set('e5', entry('e5', '2026-11-16', 40, 21));
  await syncOnce(a, remote, keyA, sa.state);
  remote.write = realWrite;
  assert.deepEqual([...a.stores.entries.keys()].sort(), ['e1', 'e2', 'e3', 'e4', 'e5'], 'unione dopo il conflitto');
  const remoteNow = await decodeFile(keyA, '/diary/2026-11.enc', remote.files.get('/diary/2026-11.enc').data);
  assert.deepEqual(remoteNow.map((r) => r.id).sort(), ['e1', 'e2', 'e3', 'e4', 'e5']);
});

test('file alterati, spostati o con dati non validi vengono rifiutati', async () => {
  const { remote, a, keyA } = await setupTwoDevices();
  a.stores.entries.set('e1', entry('e1', '2026-11-12', 80, 1));
  a.stores.foods.set('f1', food('f1', 'Pasta', 1));
  await syncOnce(a, remote, keyA, { files: {} });
  const fresh = memoryLocal();
  // Alterato: un byte del testo cifrato cambiato.
  const f = remote.files.get('/foods.enc');
  const blob = JSON.parse(new TextDecoder().decode(f.data));
  const ct = Buffer.from(blob.ct, 'base64');
  ct[0] ^= 1;
  const tampered = new TextEncoder().encode(JSON.stringify({ ...blob, ct: ct.toString('base64') }));
  await assert.rejects(decodeFile(keyA, '/foods.enc', tampered), /Decifratura fallita/);
  // Spostato: il contenuto di foods.enc copiato su weights.enc non si decifra (il percorso è dato autenticato).
  await assert.rejects(decodeFile(keyA, '/weights.enc', f.data), /Decifratura fallita/);
  // Cifrato con la chiave giusta ma con record non validi o di un altro mese.
  const bad = async (path, records) => new TextEncoder().encode(JSON.stringify(await encryptJSON(keyA, { app: 'MacroCaloriesTrack', format: 1, kind: kindOf(path), records }, path)));
  await assert.rejects(decodeFile(keyA, '/diary/2026-11.enc', await bad('/diary/2026-11.enc', [{ ...entry('x', '2026-11-12', 1, 1), qty: -5 }])), /non validi/);
  await assert.rejects(decodeFile(keyA, '/diary/2026-11.enc', await bad('/diary/2026-11.enc', [entry('x', '2026-12-01', 1, 1)])), /altro mese/);
  await assert.rejects(decodeFile(keyA, '/diary/2026-11.enc', await bad('/foods.enc', [])), /Decifratura fallita/);
  // Una sync con un file alterato si ferma senza toccare i dati locali.
  remote.files.set('/foods.enc', { rev: 'ffffffff1', data: tampered });
  await assert.rejects(syncOnce(fresh, remote, keyA, { files: {} }));
  assert.equal(fresh.stores.foods.size, 0);
});
