// Casi isolati in Chromium headless: ognuno parte da un database vuoto con i dati che gli servono, scritti
// direttamente in IndexedDB. Il percorso completo di un utente è in flow.e2e.mjs.
// Uso: npm run build && node tests/e2e/cases.e2e.mjs [parte del nome del caso]
// Fallisce su qualunque errore JavaScript o violazione CSP. Nessun servizio esterno viene chiamato davvero.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 8182;
const BASE = `http://localhost:${PORT}/`;
const server = spawn(process.execPath, ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  try {
    if ((await fetch(BASE)).ok) break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}
const browser = await chromium.launch();

// ---- Aiuti

const base = (id) => ({ id, createdAt: 1, updatedAt: 1 });
const per = (o = {}) => ({ kcal: 100, fat: 2, carbs: 15, protein: 5, ...o });
const food = (id, name, o = {}) => ({ ...base(id), name, unit: 'g', per100: per(), servings: [], source: 'custom', ...o });
const entry = (id, date, o = {}) => ({ ...base(id), date, meal: 'lunch', foodId: 'f1', name: 'Pasta', unit: 'g', qty: 100, per100: per(), ...o });
const profile = (o = {}) => ({ id: 'profile', updatedAt: 1, sex: 'm', birthDate: '1990-01-01', heightCm: 180, activity: 1.55, goal: 'lose', rateKgWeek: 0.5, proteinPerKg: 1.8, fatPct: 25, manual: false, ...o });
const weight = (date, kg) => ({ id: date, date, kg, updatedAt: 1 });
const text = async (page, sel) => (await page.innerText(sel)).replace(/\s+/g, ' ').trim();

/** Pagina su un database vuoto. `at` fissa l'orologio del browser (ora di Roma). */
async function open({ at, batch } = {}) {
  const problems = [];
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block', timezoneId: 'Europe/Rome', locale: 'it-IT' });
  await ctx.addInitScript(() => document.addEventListener('securitypolicyviolation', (e) => console.error('CSP-VIOLATION', e.violatedDirective, e.blockedURI)));
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  if (at) await page.clock.install({ time: new Date(at) });
  await page.goto(BASE);
  await page.waitForSelector('.diary');
  if (batch) await seed(page, batch);
  return { ctx, page, problems };
}
const seed = (page, batch) => page.evaluate(async (b) => (await import('/js/db.js')).putBatch(b), batch);
const all = (page, store) => page.evaluate(async (s) => (await import('/js/db.js')).getAll(s), store);
const go = async (page, hash, sel) => {
  await page.goto(BASE + hash);
  // Stesso hash: nessun hashchange, serve un ridisegno.
  await page.evaluate(async () => (await import('/js/nav.js')).refresh());
  await page.waitForSelector(sel);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms = 8000) => {
  for (const t = Date.now(); Date.now() - t < ms; await wait(50)) if (await fn()) return;
  assert.fail(`mai successo: ${what}`);
};

/** Dropbox in memoria. `hang`: le richieste non ricevono mai risposta; `delay`: risposta lenta (ms). */
function fakeDropbox() {
  const d = { files: new Map(), rev: 0, delay: 0, hang: false };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Dropbox-API-Arg', 'Access-Control-Expose-Headers': 'Dropbox-API-Result' };
  const meta = (path, f) => ({ name: path.split('/').pop(), path_lower: path, rev: f.rev, size: f.data.length, server_modified: '2026-11-12T08:00:00Z' });
  d.put = (path, data) => {
    const f = { rev: (++d.rev).toString(16).padStart(9, '0'), data };
    d.files.set(path, f);
    return f;
  };
  d.route = async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (d.hang) return undefined;
    if (d.delay) await wait(d.delay);
    const arg = JSON.parse(req.headers()['dropbox-api-arg'] ?? 'null');
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) }).catch(() => {});
    if (path.endsWith('/list_folder')) return json({ entries: [...d.files].map(([p, f]) => ({ '.tag': 'file', ...meta(p, f) })), cursor: 'c', has_more: false });
    if (path.endsWith('/upload')) {
      const cur = d.files.get(arg.path);
      if ((arg.mode === 'add' && cur) || (arg.mode?.['.tag'] === 'update' && cur?.rev !== arg.mode.update)) return json({ error_summary: 'path/conflict/file/..' }, 409);
      return json(meta(arg.path, d.put(arg.path, req.postDataBuffer() ?? Buffer.alloc(0))));
    }
    if (path.endsWith('/download')) {
      const f = d.files.get(arg.path);
      if (!f) return json({ error_summary: 'path/not_found/.' }, 409);
      return route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { ...cors, 'Dropbox-API-Result': JSON.stringify(meta(arg.path, f)) }, body: f.data });
    }
    return json({}, 400);
  };
  return d;
}

/** Collega un dispositivo al Dropbox simulato, saltando il login (già coperto da flow.e2e.mjs). */
async function connect({ ctx, page }, d, first) {
  await ctx.route(/^https:\/\/(api|content)\.dropboxapi\.com\//, d.route);
  await page.evaluate(async (isFirst) => {
    const db = await import('/js/db.js');
    await db.put('kv', { id: 'dropbox', appKey: 'abc123def456ghi', accessToken: 'sl.prova', expiresAt: Date.now() + 1e9, refreshToken: 'rt.prova', connectedAt: 1 });
    const s = await import('/js/syncService.js');
    if (isFirst) await s.enableNew('cavallo batteria graffetta');
    else await s.enableExisting('cavallo batteria graffetta');
  }, first);
}
const syncNow = (page) => page.evaluate(async () => (await import('/js/syncService.js')).syncNow().then((n) => n ?? null, (e) => e.message));
const syncStatus = (page) => page.evaluate(async () => (await import('/js/syncService.js')).status());

// ---- Casi

const cases = {
  'mezzanotte con l’app aperta': async () => {
    const s = await open({ at: '2026-12-22T22:30:00+01:00', batch: { foods: [food('f1', 'Pasta')], entries: [entry('e1', '2026-12-22')] } });
    const { page } = s;
    await go(page, '#/', '.diary');
    assert.match(await text(page, '.date-title'), /^Oggi .*22 dicembre/);
    await page.clock.fastForward('09:00:00');
    await page.waitForSelector('.date-sub:has-text("23 dicembre")');
    assert.match(await text(page, '.date-title'), /^Oggi/);
    assert.equal(await page.locator('.diary a.link-add').first().getAttribute('href'), '#/aggiungi/2026-12-23/breakfast');

    // Anche dopo un inserimento, quando l'indirizzo contiene la data.
    await go(page, '#/diario/2026-12-23', '.diary');
    await page.clock.fastForward('24:00:00');
    await page.waitForSelector('.date-sub:has-text("24 dicembre")');
    assert.equal(await page.evaluate(() => location.hash), '#/');

    // Un giorno passato resta quello, ma l'etichetta si aggiorna.
    await go(page, '#/diario/2026-12-23', '.diary');
    assert.match(await text(page, '.date-title'), /^Ieri/);
    await page.clock.fastForward('24:00:00');
    await page.waitForSelector('.date-title h1:has-text("Mercoledì 23 dicembre")');

    // Aggiungi non cambia giorno da solo: avvisa e offre il passaggio. Con un foglio aperto aspetta.
    await go(page, '#/aggiungi/2026-12-25/dinner', '.add');
    await page.fill('.search', 'pas');
    await page.click('.res-group[data-src="mine"] .row');
    await page.waitForSelector('dialog .qty-form');
    await page.clock.fastForward('24:00:00');
    assert.equal(await page.locator('.day-notice:visible').count(), 0, 'con il foglio aperto non si tocca niente');
    await page.click('dialog button:has-text("Annulla")');
    await page.clock.fastForward('00:01:00');
    await page.waitForSelector('.day-notice:visible');
    assert.match(await text(page, '.day-notice'), /stai aggiungendo a ieri\. Passa a oggi/);
    assert.equal(await page.inputValue('.search'), 'pas', 'il testo scritto resta');
    await page.click('.day-notice a');
    await page.waitForSelector('.view-head p:text-is("Oggi")');
    assert.equal(await page.evaluate(() => location.hash), '#/aggiungi/2026-12-26/dinner');
    return s;
  },

  'codice a barre di un prodotto già salvato': async () => {
    const code = '8001234567890';
    const s = await open({ batch: { foods: [food('off1', 'I miei biscotti', { source: 'off', sourceId: code, barcode: code })] } });
    const { page, ctx } = s;
    await ctx.route('https://world.openfoodfacts.org/**', (r) => r.fulfill({
      status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'X-User-Agent' },
      body: JSON.stringify(r.request().url().includes('search.pl')
        ? { count: 1, products: [{ code, product_name: 'Frollini', nutriments: { 'energy-kcal_100g': 450, fat_100g: 15, carbohydrates_100g: 70, proteins_100g: 7 } }] }
        : { code, status: 1, product: { code, product_name: 'Frollini', nutriments: { 'energy-kcal_100g': 450, fat_100g: 15, carbohydrates_100g: 70, proteins_100g: 7 } } }),
    }));
    await go(page, '#/aggiungi/2026-12-22/lunch', '.add');
    await page.fill('.search', code);
    await page.waitForSelector('.res-group[data-src="mine"] .row:has-text("I miei biscotti")');
    // Per nome: il prodotto trovato è già salvato con un altro nome, quindi la riga compare sotto Open Food Facts.
    await page.fill('.search', 'frollini');
    await page.click('.off-cta');
    await page.waitForSelector('.res-group[data-src="off"] .off-saved');
    await page.click('.res-group[data-src="off"] .row:has-text("I miei biscotti")');
    await page.waitForSelector('dialog .qty-form');
    await page.click('dialog button[type=submit]');
    await until('voce salvata', async () => (await all(page, 'entries')).length === 1);
    assert.equal((await all(page, 'entries'))[0].foodId, 'off1');
    return s;
  },

  'peso obiettivo quando si vuole aumentare': async () => {
    const s = await open();
    await seed(s.page, { kv: [profile({ goal: 'gain', targetKg: 75 })], weights: [weight('2026-01-10', 70)] });
    await go(s.page, '#/andamento', '.trends');
    assert.match(await text(s.page, '.trends'), /Obiettivo 75 kg: mancano 5 kg\./);
    return s;
  },

  'cambio di obiettivo: i giorni passati restano com’erano': async () => {
    const s = await open({
      at: '2026-12-22T12:00:00+01:00',
      batch: { kv: [profile()], weights: [weight('2026-12-01', 80)], entries: [entry('e1', '2026-12-21', { per100: per({ kcal: 900 }), qty: 200 }), entry('e2', '2026-12-22', { per100: per({ kcal: 900 }), qty: 200 })] },
    });
    const { ctx, page } = s;
    const target = async (date) => {
      await go(page, `#/diario/${date}`, `.wk-sel[href="#/diario/${date}"]`);
      return Number(/su ([\d.]+)/.exec(await text(page, '.hero-sub'))[1].replace('.', ''));
    };
    const before = await target('2026-12-21');
    assert.equal(await target('2026-12-22'), before);

    await go(page, '#/profilo', '.profile');
    assert.match(await text(page, '.profile'), /vale da oggi: i giorni passati mantengono/);
    await page.click('.profile .seg-opt:has-text("Mantenere")');
    await page.click('button:has-text("Salva profilo")');
    await page.waitForSelector('#toast:has-text("Il nuovo obiettivo vale da oggi")');
    // Senza cambiare l'obiettivo non si aggiunge altro.
    await page.fill('.profile input[inputmode="decimal"] >> nth=0', '181');
    await page.click('button:has-text("Salva profilo")');
    await until('altezza salvata', async () => (await all(page, 'kv')).find((r) => r.id === 'profile').heightCm === 181);
    assert.deepEqual((await all(page, 'goals')).map((g) => [g.id, g.goal, g.rateKgWeek]), [['2026-12-22', 'lose', 0.5]]);

    // 1 cm in più: 6,25 kcal × 1,55. Il deficit di 0,5 kg a settimana (circa 550 kcal) resta solo nei giorni passati.
    const yesterday = await target('2026-12-21');
    assert.ok(Math.abs(yesterday - before - 6.25 * 1.55) <= 1, `ieri ${before} → ${yesterday}`);
    const today = await target('2026-12-22');
    assert.ok(today - yesterday > 500, `oggi ${today}`);
    await go(page, '#/andamento', '.trends');
    assert.match(await text(page, '.trends'), new RegExp(`2 giorni registrati su 30; obiettivo medio ${Math.round((today + yesterday) / 2)} kcal`));

    // Lo storico viaggia nel backup e, cifrato, su Dropbox.
    const d = fakeDropbox();
    await connect(s, d, true);
    await syncNow(page);
    assert.ok(d.files.has('/goals.enc'));
    const b = await open({ at: '2026-12-22T13:00:00+01:00' });
    await connect(b, d, false);
    await syncNow(b.page);
    assert.deepEqual(await all(b.page, 'goals'), await all(page, 'goals'));
    const again = await page.evaluate(async () => {
      const [repo, backup] = await Promise.all([import('/js/repo.js'), import('/js/backup.js')]);
      const r = backup.parseBackup(JSON.stringify(backup.buildBackup(await repo.exportAll())));
      return [await repo.importData(r.data, 'merge'), await repo.importData(r.data, 'replace'), (await repo.listPastGoals()).length];
    });
    assert.deepEqual(again, [0, 5, 1], 'unire: niente da scrivere; sostituire: 5 record');
    await b.ctx.close();
    s.problems.push(...b.problems);
    return s;
  },

  'aggiornamento del database dalla versione 3': async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', timezoneId: 'Europe/Rome', locale: 'it-IT' });
    const page = await ctx.newPage();
    const problems = [];
    page.on('console', (m) => {
      // Aprendo il CSS come pagina il browser chiede da sé favicon.ico: non è l'app.
      if (m.type() === 'error' && !m.location().url.endsWith('/favicon.ico')) problems.push(m.text());
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    // Database come lo lascia la versione pubblicata, creato da una pagina che non è l'app.
    await page.goto(`${BASE}css/app.css`);
    await page.evaluate(async ([e, p, w]) => {
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open('macro-calories-track', 3);
        r.onupgradeneeded = () => {
          for (const n of ['foods', 'weights', 'kv', 'recipes', 'routines']) r.result.createObjectStore(n, { keyPath: 'id' });
          r.result.createObjectStore('entries', { keyPath: 'id' }).createIndex('date', 'date');
          r.result.createObjectStore('cache', { keyPath: 'key' }).createIndex('at', 'at');
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      const t = db.transaction(['entries', 'kv', 'weights'], 'readwrite');
      t.objectStore('entries').put(e);
      t.objectStore('kv').put(p);
      t.objectStore('weights').put(w);
      await new Promise((resolve) => { t.oncomplete = resolve; });
      db.close();
    }, [entry('e1', '2026-12-21'), profile(), weight('2026-12-01', 80)]);
    await page.goto(`${BASE}#/diario/2026-12-21`);
    await page.waitForSelector('.meal .row:has-text("Pasta")');
    assert.match(await text(page, '.hero-sub'), /^100 consumate su \d/);
    assert.deepEqual(await all(page, 'goals'), []);
    return { ctx, page, problems };
  },

  'altri valori del giorno con dati mancanti': async () => {
    const s = await open({ at: '2026-12-22T12:00:00+01:00' });
    await seed(s.page, { entries: [entry('e1', '2026-12-22', { per100: per({ fiber: 3, salt: 1 }) }), entry('e2', '2026-12-22', { per100: per({ salt: 0.5 }) })] });
    await go(s.page, '#/diario/2026-12-22', '.extra');
    await s.page.click('.extra summary');
    const t = await text(s.page, '.extra dl');
    assert.match(t, /Fibre ?obiettivo 25 g ?almeno 3 g \(1 voce senza dato\) ?mancano al massimo 22 g/);
    assert.match(t, /Zuccheri ?limite 75 g ?non indicato ?Grassi/);
    assert.match(t, /Sale ?limite 5 g ?1,5 g ?restano 3,5 g/);
    assert.match(await text(s.page, '.extra'), /10% di 2000 kcal, il riferimento delle etichette/);
    return s;
  },

  'altri valori del giorno: quote sull’obiettivo': async () => {
    const s = await open({ at: '2026-12-22T12:00:00+01:00' });
    const { page } = s;
    const profile = {
      id: 'profile', updatedAt: 1, sex: 'm', birthDate: '1985-05-05', heightCm: 180, activity: 1.375, goal: 'maintain', rateKgWeek: 0.5,
      proteinPerKg: 1.8, fatPct: 30, manual: true, manualTargets: { kcal: 1600, protein: 120, carbs: 160, fat: 53 },
    };
    await seed(page, {
      kv: [profile],
      weights: [{ id: '2026-12-01', date: '2026-12-01', kg: 80, updatedAt: 1 }],
      entries: [entry('e1', '2026-12-22', { per100: per({ fiber: 26, sugars: 12, satFat: 1.5, salt: 7.2 }) })],
    });
    await go(page, '#/diario/2026-12-22', '.extra');
    assert.equal(await page.locator('.extra').getAttribute('open'), null, 'chiuso finché non lo apri');
    assert.equal(await page.locator('.extra dl').isVisible(), false);
    assert.ok((await page.locator('.extra summary').boundingBox()).height >= 44, 'bersaglio di almeno 44 px');
    await page.click('.extra summary');
    const t = await text(page, '.extra dl');
    assert.match(t, /Fibre ?obiettivo 25 g ?26 g ?obiettivo raggiunto/);
    assert.match(t, /Zuccheri ?limite 60 g ?12 g ?restano 48 g/);
    assert.match(t, /Grassi saturi ?limite 18 g ?1,5 g ?restano 16,5 g/);
    assert.match(t, /Sale ?limite 5 g ?7,2 g ?oltre di 2,2 g/);
    assert.deepEqual(await page.locator('.extra .over').allTextContents(), ['oltre di 2,2 g']);
    assert.match(await text(page, '.extra'), /10% di 1600 kcal, l’obiettivo di questo giorno/);
    if (process.env.SHOTS) {
      await page.locator('.extra').scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.screenshot({ path: `${process.env.SHOTS}/quote.png` });
    }
    return s;
  },

  'ricerca con plurali, apostrofo curvo e nomi di uso comune': async () => {
    const s = await open();
    const { page } = s;
    await go(page, '#/aggiungi/2026-12-22/lunch', '.add');
    const first = async (q, name) => {
      await page.fill('.search', q);
      await page.waitForFunction((n) => document.querySelector('[data-src="ch"] .row-title')?.textContent === n, name);
    };
    await first('fragole', 'Fragola, cruda');
    await first('olio d’oliva', "Olio d'oliva");
    await first('coca cola', 'Bevanda gassata a base di cola zuccherata');
    assert.equal(await text(page, '[data-src="ch"] .row-sub'), 'Anche “coca cola”, 40 kcal per 100 g');
    // Crudo e cotto si distinguono anche con un nome lungo: il titolo va a capo invece di essere tagliato.
    await page.fill('.search', 'petto di pollo');
    await page.waitForSelector('[data-src="ch"] .row:has-text("Pollo, petto senza pelle, crudo")');
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/ricerca.png` });
    const fits = await page.$$eval('[data-src="ch"] .row-title', (els) => els.map((e) => [e.textContent, e.scrollHeight <= e.clientHeight + 1]));
    assert.deepEqual(fits.find(([t]) => t === 'Pollo, petto senza pelle, crudo'), ['Pollo, petto senza pelle, crudo', true]);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'niente scorrimento orizzontale');

    // Copiato tra i propri alimenti, si trova ancora con lo stesso nome: in Aggiungi e in Alimenti.
    await first('coca cola', 'Bevanda gassata a base di cola zuccherata');
    await page.click('[data-src="ch"] .fav-toggle >> nth=0');
    await page.waitForSelector('[data-src="mine"] .row:has-text("cola zuccherata")');
    await go(page, '#/alimenti', '.foods');
    await page.fill('.search', 'coca cola');
    await page.waitForSelector('.foods .row:has-text("cola zuccherata")');
    return s;
  },

  'stima AI: la banca dati solo se è lo stesso alimento': async () => {
    const s = await open({ batch: { kv: [{ id: 'gemini', apiKey: 'AIzaSyTEST-chiave-di-prova-0123456789ab', model: 'gemini-3.8-flash' }] } });
    const { ctx, page } = s;
    const it = (name, kcal) => ({ name, search: name.toLowerCase(), grams: 100, unit: 'g', confidence: 'alta', per100: { kcal, fat: 0, carbs: Math.min(kcal / 4, 90), protein: 0 } });
    const items = [it('Carote', 41), it('Yogurt', 61), it('Frutta secca', 600), it('Pasta al forno della nonna', 180)];
    await ctx.route('https://generativelanguage.googleapis.com/**', (route) => {
      const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,x-goog-api-key' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      return route.fulfill({ status: 200, contentType: 'application/json', headers,
        body: JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify({ items }) }] }, finishReason: 'STOP' }] }) });
    });
    await go(page, '#/aggiungi/2026-12-22/lunch', '.add');
    await page.click('button:has-text("Descrivi il pasto")');
    await page.fill('dialog textarea', 'carote, yogurt, frutta secca, pasta al forno');
    await page.click('dialog button:has-text("Analizza")');
    await page.waitForSelector('dialog .dish-row >> nth=3');
    const got = await page.$$eval('dialog .dish-source', (els) => els.map((e) => [e.value, e.querySelector('[value="db"]')?.textContent ?? null]));
    assert.deepEqual(got, [
      ['db', 'Banca dati: Carota, cruda, 42 kcal'],
      ['db', 'Banca dati: Yogurt, naturale, 66 kcal'],
      ['ai', 'Banca dati: Frutta (media), secca, 278 kcal'],
      ['ai', null],
    ]);
    return s;
  },

  'quantità piccolissima in una ricetta e backup': async () => {
    const s = await open({ batch: { foods: [food('f1', 'Riso'), food('f2', 'Zafferano')] } });
    const { page } = s;
    await go(page, '#/ricetta/nuova', '.recipe-edit');
    await page.fill('.recipe-edit .field input >> nth=0', 'Risotto');
    const add = async (name, qty) => {
      await page.click('button:has-text("Aggiungi ingrediente")');
      await page.fill('dialog .search', name);
      await page.click(`dialog .row:has-text("${name}")`);
      await page.fill('dialog .qty-input', qty);
      await page.click('dialog button[type=submit]');
    };
    await add('Riso', '80');
    await add('Zafferano', '0,004');
    assert.match(await text(page, 'dialog .form-error'), /minima è 0,01 g/);
    await page.fill('dialog .qty-input', '0,04');
    await page.click('dialog button[type=submit]');
    await page.waitForSelector('.ref-row >> nth=1');
    await page.click('button:has-text("Crea ricetta")');
    await page.waitForSelector('.recipes');
    assert.equal((await all(page, 'recipes'))[0].ingredients[1].qty, 0.04);
    const back = await page.evaluate(async () => {
      const [repo, b] = await Promise.all([import('/js/repo.js'), import('/js/backup.js')]);
      const r = b.parseBackup(JSON.stringify(b.buildBackup(await repo.exportAll())));
      return r.ok ? 'ok' : r.error;
    });
    assert.equal(back, 'ok', 'il proprio backup si reimporta');

    // Ricetta salvata da una versione precedente con quantità zero: l'editor la segnala e non salva così.
    const old = (await all(page, 'recipes'))[0];
    await seed(page, { recipes: [{ ...old, id: 'vecchia', name: 'Vecchia', ingredients: old.ingredients.map((i, k) => (k ? { ...i, qty: 0 } : i)) }] });
    await go(page, '#/ricetta/vecchia', '.recipe-edit');
    await page.click('button[type=submit]');
    assert.match(await text(page, '.errors'), /Correggi le quantità segnate: da 0,01 a 10\.000/);
    assert.equal(await page.locator('.ref-qty[aria-invalid="true"]').count(), 1);
    return s;
  },

  'promemoria mensile di backup': async () => {
    const s = await open({ at: '2026-12-23T12:00:00+01:00' });
    const { page } = s;
    const NOTICE = '.diary .backup-notice';
    const since = (iso) => seed(page, { kv: [{ id: 'meta', deviceId: 'd1', createdAt: Date.parse(iso) }] });
    const shown = async (hash = '#/') => {
      await go(page, hash, '.diary .week-strip');
      return page.locator(NOTICE).count();
    };
    await since('2026-11-01T10:00:00Z');
    assert.equal(await shown(), 0, 'niente da salvare');
    await seed(page, { foods: [food('f1', 'Pasta')], entries: [entry('e1', '2026-12-23')] });
    await since('2026-12-01T10:00:00Z');
    assert.equal(await shown(), 0, 'app in uso da meno di un mese');
    await since('2026-11-01T10:00:00Z');
    assert.equal(await shown('#/diario/2026-12-22'), 0, 'solo nel giorno di oggi');
    assert.equal(await shown(), 1);
    assert.match(await text(page, NOTICE), /^Da questo dispositivo non risulta nessun backup\./);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/promemoria.png` });
    for (const b of await page.locator(`${NOTICE} button`).all()) assert.ok((await b.boundingBox()).height >= 44, 'bersaglio di almeno 44 px');

    // Rimandato: torna dopo una settimana.
    await page.click(`${NOTICE} button:has-text("Più tardi")`);
    await page.waitForSelector(NOTICE, { state: 'detached' });
    await page.clock.fastForward(6 * 86_400_000);
    assert.equal(await shown(), 0);
    await page.clock.fastForward(86_400_000);
    assert.equal(await shown(), 1);

    // iPhone: foglio di condivisione chiuso senza salvare, il promemoria resta. Poi salvato.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true });
      navigator.canShare = () => true;
      navigator.share = (d) => {
        window.shared = d.files[0].name;
        return window.accept ? Promise.resolve() : Promise.reject(new DOMException('annullato', 'AbortError'));
      };
    });
    const marks = async () => (await all(page, 'kv')).find((r) => r.id === 'backup-state');
    await page.click(`${NOTICE} button:has-text("Esporta backup")`);
    await page.waitForSelector(`${NOTICE} button:has-text("Esporta backup"):enabled`);
    assert.equal(await page.evaluate(() => window.shared), 'macro-backup-2026-12-30.json');
    assert.equal((await marks()).lastExport, undefined, 'annullato: non è un backup');
    await page.evaluate(() => { window.accept = true; });
    await page.click(`${NOTICE} button:has-text("Esporta backup")`);
    await page.waitForSelector('#toast:has-text("Backup esportato")');
    await page.waitForSelector(NOTICE, { state: 'detached' });

    await go(page, '#/impostazioni', '.settings');
    assert.match(await text(page, '.settings'), /Ultimo backup da questo dispositivo: 30 dicembre 2026\./);
    await page.clock.fastForward(30 * 86_400_000);
    assert.equal(await shown(), 1, 'un mese dopo');
    assert.match(await text(page, NOTICE), /^Ultimo backup da questo dispositivo: 30 dicembre 2026\./);

    // Computer: download, dalle Impostazioni.
    await page.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { value: 'Chrome', configurable: true }); });
    await go(page, '#/impostazioni', '.settings');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.settings button:has-text("Esporta backup")')]);
    assert.equal(dl.suggestedFilename(), 'macro-backup-2027-01-29.json');
    await page.waitForSelector('.settings p:has-text("Ultimo backup da questo dispositivo: 29 gennaio 2027.")');
    assert.equal(await shown(), 0);
    assert.doesNotMatch(await page.evaluate(async () => JSON.stringify(await (await import('/js/repo.js')).exportAll())), /lastExport|snoozedAt/, 'le date restano sul dispositivo');
    return s;
  },

  'un salvataggio rifiutato si vede': async () => {
    const s = await open({ batch: { foods: [food('f1', 'Pasta')] } });
    const { page } = s;
    await page.evaluate(async () => { void (await import('/js/repo.js')).setWeight('2026-12-22', 1000); });
    await page.waitForSelector('#toast.show:has-text("Operazione non riuscita: dati non validi, niente è stato salvato")');
    assert.equal((await all(page, 'weights')).length, 0);
    s.problems.length = 0; // l'errore è voluto
    return s;
  },

  'sync: una richiesta appesa non blocca le successive': async () => {
    const d = fakeDropbox();
    const s = await open({ at: '2026-12-22T12:00:00+01:00' });
    const { page } = s;
    await connect(s, d, true);
    d.hang = true;
    await seed(page, { entries: [entry('e1', '2026-12-22')] });
    await page.clock.runFor(3500);
    await until('giro partito', async () => (await syncStatus(page)).running);
    await page.clock.runFor(31_000);
    await until('giro interrotto', async () => !(await syncStatus(page)).running);
    assert.match((await syncStatus(page)).lastError, /Dropbox non ha risposto in tempo/);
    d.hang = false;
    assert.equal(await syncNow(page), 0);
    assert.ok(d.files.has('/diary/2026-12.enc'));
    assert.equal((await syncStatus(page)).lastError, undefined);
    return s;
  },

  'sync: una modifica fatta durante un giro lento parte subito dopo': async () => {
    const d = fakeDropbox();
    const s = await open();
    const { page } = s;
    await connect(s, d, true);
    await seed(page, { foods: [food('f1', 'Pasta')], weights: [weight('2026-12-01', 80)], entries: [entry('e1', '2026-12-01')] });
    d.delay = 1500;
    const first = syncNow(page);
    await until('diario caricato', () => d.files.has('/diary/2026-12.enc'));
    const rev = d.files.get('/diary/2026-12.enc').rev;
    await seed(page, { entries: [entry('e2', '2026-12-02')] });
    const second = syncNow(page); // come il timer che scatta mentre il giro è in corso
    await first;
    await second;
    d.delay = 0;
    await until('seconda voce su Dropbox', () => d.files.get('/diary/2026-12.enc').rev !== rev);
    return s;
  },

  'sync: un file con dati non validi non ferma gli altri': async () => {
    const d = fakeDropbox();
    const a = await open({ batch: { weights: [weight('2026-12-01', 80)] } });
    await connect(a, d, true);
    // Una ricetta non valida arrivata su Dropbox: cifrata con la chiave giusta, contenuto da rifiutare.
    const bytes = await a.page.evaluate(async () => {
      const [db, c] = await Promise.all([import('/js/db.js'), import('/js/crypto.js')]);
      const { key } = await db.get('kv', 'sync-key');
      const bad = { id: 'r1', name: 'Rotta', ingredients: [], servings: 1, createdAt: 1, updatedAt: 1 };
      return JSON.stringify(await c.encryptJSON(key, { app: 'MacroCaloriesTrack', format: 1, kind: 'recipes', records: [bad] }, '/recipes.enc'));
    });
    d.put('/recipes.enc', Buffer.from(bytes));
    await syncNow(a.page);
    const b = await open();
    await connect(b, d, false);
    await syncNow(b.page);
    assert.equal((await all(b.page, 'weights')).length, 1, 'le pesate arrivano');
    await go(b.page, '#/impostazioni', '.dropbox .sync-line');
    assert.match(await text(b.page, '.sync-line'), /^Sincronizzato tutto tranne ricette: .*“Rotta”/);
    await a.ctx.close();
    b.problems.push(...a.problems);
    return b;
  },
};

let failed = 0;
const only = process.argv[2];
const queue = Object.entries(cases).filter(([name]) => !only || name.includes(only));
/** I casi non condividono niente (un contesto del browser ciascuno): ne girano quattro alla volta. */
async function worker() {
  for (let next = queue.shift(); next; next = queue.shift()) await runCase(...next);
}
async function runCase(name, run) {
  const t = Date.now();
  try {
    const { ctx, problems } = await run();
    assert.deepEqual(problems, [], 'errori in console');
    await ctx.close();
    console.log(`ok   ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${name}\n${e.stack ?? e}`);
  }
}
await Promise.all([1, 2, 3, 4].map(worker));
await browser.close();
server.kill();
console.log(failed ? `casi: ${failed} falliti` : 'casi: tutti superati');
process.exit(failed ? 1 : 0);
