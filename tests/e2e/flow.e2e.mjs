// Test end-to-end del flusso completo, in Chromium headless con viewport da iPhone.
// Requisiti (una tantum): npm i -D playwright && npx playwright install chromium
// Uso: npm run build && npm run e2e
// Fallisce su qualunque errore JavaScript o violazione CSP. Le schermate vanno in tests/e2e/screens/.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const PORT = 8181;
const BASE = `http://localhost:${PORT}/`;
const SHOTS = 'tests/e2e/screens';
mkdirSync(SHOTS, { recursive: true });

const server = spawn(process.execPath, ['scripts/serve.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  try {
    if ((await fetch(BASE)).ok) break;
  } catch {
    await new Promise((r) => setTimeout(r, 100));
  }
}

const problems = [];
// E2E_TZ e E2E_LOCALE riproducono l'ambiente della CI (UTC, en-US) su un computer configurato diversamente.
const envContext = {
  ...(process.env.E2E_TZ ? { timezoneId: process.env.E2E_TZ } : {}),
  ...(process.env.E2E_LOCALE ? { locale: process.env.E2E_LOCALE } : {}),
};
const browser = await chromium.launch();
let failed = false;

try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, acceptDownloads: true, ...envContext });
  await ctx.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (e) => console.error('CSP-VIOLATION', e.violatedDirective, e.blockedURI)),
  );
  const page = await ctx.newPage();
  // E2E_CPU_THROTTLE=4 rallenta la CPU come su un runner lento: utile per scovare gare tra test e app.
  const throttle = Number(process.env.E2E_CPU_THROTTLE ?? 0);
  if (throttle > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  const shot = (n) => page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });
  // Aspetta il toast con il testo atteso: un toast precedente ancora visibile non deve passare per quello nuovo.
  const toast = async (expected) => {
    await page.waitForFunction((src) => {
      const t = document.querySelector('#toast');
      return !!t && t.classList.contains('show') && new RegExp(src).test(t.textContent ?? '');
    }, expected.source, { timeout: 15000 });
    return page.textContent('#toast');
  };
  const today = await (async () => {
    await page.goto(BASE);
    return page.evaluate(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    });
  })();

  // Diario vuoto
  await page.waitForSelector('.diary');
  assert.match(await page.textContent('.hero-line'), /^0\s*kcal$/);
  await shot('01-diario-vuoto');

  // Profilo: uomo, nato il giorno dopo oggi di 36 anni fa → 35 anni
  const birth = `${Number(today.slice(0, 4)) - 36}${today.slice(4)}`;
  const birthNext = await page.evaluate((b) => {
    const [y, m, d] = b.split('-').map(Number);
    const x = new Date(y, m - 1, d + 1);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  }, birth);
  await page.click('a[data-tab="profilo"]');
  await page.waitForSelector('.profile');
  await page.click('.seg-opt:has-text("Uomo")');
  await page.fill('input[type=date]', birthNext);
  const dec = page.locator('.profile input[inputmode=decimal]');
  await dec.nth(0).fill('180');
  await dec.nth(1).fill('82,4');
  await page.selectOption('.profile select >> nth=0', '1.55');
  await page.click('.seg-opt:has-text("Perdere")');
  await dec.nth(2).fill('76');
  // BMR 10×82,4 + 6,25×180 − 5×35 + 5 = 1779; ×1,55 − 550 = 2207
  assert.match(await page.textContent('.plan-target'), /2\.?207/);
  await shot('02-profilo');
  await page.click('text=Salva profilo');
  await toast(/^Profilo salvato$/);

  // Alimenti
  const order = ['kcal', 'kj', 'fat', 'satFat', 'carbs', 'sugars', 'fiber', 'protein', 'salt'];
  async function fillFood(name, brand, vals, servings = []) {
    await page.goto(BASE + '#/alimento/nuovo');
    await page.waitForSelector('.food-edit');
    await page.fill('.food-edit .field input >> nth=0', name);
    if (brand) await page.fill('.food-edit .field input >> nth=1', brand);
    const rows = page.locator('.nrow input');
    for (const [k, v] of Object.entries(vals)) await rows.nth(order.indexOf(k)).fill(v);
    for (const [l, q] of servings) {
      await page.click('text=Aggiungi una porzione');
      const s = page.locator('.serving').last();
      await s.locator('input').nth(0).fill(l);
      await s.locator('input').nth(1).fill(q);
    }
  }
  async function saveFood() {
    await page.click('button:has-text("Crea alimento")');
    await page.waitForSelector('.foods');
  }

  await fillFood('Yogurt greco 0%', 'Fage', { kcal: '54', fat: '0', carbs: '3', sugars: '3', protein: '10,3', salt: '0,1' }, [['vasetto', '170']]);
  await shot('03-nuovo-alimento');
  await saveFood();

  await fillFood('Spaghetti', 'Barilla', { kj: '1521', fat: '2', satFat: '0,5', carbs: '71,2', sugars: '3,5', fiber: '3', protein: '12,5', salt: '0,01' });
  assert.equal(await page.inputValue('.nrow input >> nth=0'), '364', 'conversione kJ → kcal');
  await saveFood();

  await fillFood('Olio extravergine', '', { kcal: '500', fat: '100', carbs: '0', protein: '0' });
  assert.match(await page.textContent('.checks'), /circa 900 kcal, non 500/);
  await page.fill('.nrow input >> nth=0', '899');
  assert.equal((await page.textContent('.checks')).trim(), '');
  await saveFood();
  await shot('04-alimenti');

  await page.goto(BASE + '#/alimento/nuovo');
  await page.waitForSelector('.food-edit');
  await page.click('button:has-text("Crea alimento")');
  assert.match(await page.textContent('.errors'), /Inserisci il nome/);

  // Aggiunte al diario
  async function add(meal, food, qty, servingIdx) {
    await page.goto(`${BASE}#/aggiungi/${today}/${meal}`);
    await page.waitForSelector('.add');
    await page.fill('.search', food.split(' ')[0].toLowerCase());
    await page.click(`.results [data-src="mine"] .row:has-text("${food}")`);
    await page.waitForSelector('dialog.sheet[open]');
    if (servingIdx !== undefined) await page.selectOption('dialog .qty-unit', String(servingIdx));
    await page.fill('dialog .qty-input', qty);
    if (meal === 'breakfast') await shot('05-foglio-quantita');
    await page.click('dialog button:has-text("Aggiungi")');
    await page.waitForSelector('dialog.sheet', { state: 'detached' });
  }
  await add('breakfast', 'Yogurt greco 0%', '1', 0);
  await add('lunch', 'Spaghetti', '90');
  await add('lunch', 'Olio extravergine', '10');
  await add('dinner', 'Spaghetti', '80');
  await add('snack', 'Yogurt greco 0%', '0,5', 0);

  // Ricerca e "crea dalla ricerca"
  await page.goto(`${BASE}#/aggiungi/${today}/dinner`);
  await page.waitForSelector('.add');
  await page.fill('.search', 'olio extra');
  assert.equal(await page.locator('.results [data-src="mine"] .row').count(), 1);
  await page.fill('.search', 'Bresaola');
  await page.click('text=Crea un alimento');
  await page.waitForSelector('.food-edit');
  assert.equal(await page.inputValue('.food-edit .field input >> nth=0'), 'Bresaola');
  const rows = page.locator('.nrow input');
  await rows.nth(0).fill('151');
  await rows.nth(2).fill('2,6');
  await rows.nth(4).fill('0');
  await rows.nth(7).fill('32');
  await page.click('button:has-text("Crea alimento")');
  await page.waitForSelector('dialog.sheet[open]');
  assert.equal(await page.inputValue('dialog .qty-input'), '100');
  await page.fill('dialog .qty-input', '60');
  await page.click('dialog button:has-text("Aggiungi")');
  await page.waitForSelector('dialog.sheet', { state: 'detached' });

  // Totale: 91,8 + 327,6 + 89,9 + 291,2 + 45,9 + 90,6 = 937,0 kcal
  await page.goto(BASE + '#/');
  await page.waitForSelector('.diary');
  assert.match(await page.textContent('.hero-sub'), /^937 consumate su 2\.?207$/);
  assert.equal(await page.locator('.day-seg').count(), 4);
  await shot('06-diario');

  // Modifica: cena a 600 g → 2829,8 kcal, oltre di 623
  await page.click('.meal:has(h2:text("Cena")) .row:has-text("Spaghetti")');
  await page.waitForSelector('dialog.sheet[open]');
  await page.fill('dialog .qty-input', '600');
  await page.click('dialog button:has-text("Salva")');
  await page.waitForSelector('dialog.sheet', { state: 'detached' });
  await page.waitForSelector('.over-zone');
  assert.match(await page.textContent('.hero-line'), /^Oltre di 623\s*kcal$/);
  await shot('07-oltre-obiettivo');

  // Elimina e annulla
  const snackRows = () => page.locator('.meal:has(h2:text("Spuntino")) .row').count();
  await page.click('.meal:has(h2:text("Spuntino")) .row');
  await page.click('dialog button:has-text("Elimina")');
  await page.click('dialog:has-text("Sei sicuro di voler eliminare?") button:has-text("Elimina")');
  await page.waitForFunction(() => document.querySelectorAll('.meal .row').length === 5);
  assert.equal(await snackRows(), 0);
  await page.click('.toast-action');
  await page.waitForFunction(() => document.querySelectorAll('.meal .row').length === 6);
  assert.equal(await snackRows(), 1);

  // Navigazione giorni
  await page.click('a[aria-label="Giorno precedente"]');
  await page.waitForSelector('.jump-today');
  assert.equal(await page.textContent('.date-title h1'), 'Ieri');
  await page.click('.jump-today');
  await page.waitForSelector('.meal .row');

  // Export JSON e CSV, poi import senza modifiche
  await page.click('a[data-tab="impostazioni"]');
  await page.waitForSelector('.settings');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Esporta backup')]);
  const backupPath = `${SHOTS}/backup.json`;
  await dl.saveAs(backupPath);
  assert.match(dl.suggestedFilename(), /^macro-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('text=Esporta il diario in CSV')]);
  assert.match(dl2.suggestedFilename(), /\.csv$/);
  await page.setInputFiles('.settings input[type=file]', backupPath);
  await page.waitForSelector('dialog.sheet[open]');
  assert.match(await page.textContent('dialog p'), /4 alimenti, 6 voci di diario, 1 pesata e il profilo/);
  await page.click('dialog button:has-text("Unisci")');
  await toast(/Nessuna modifica/);

  // Cancella tutto e ripristina con "Sostituisci"
  await page.click('text=Cancella tutti i dati');
  await page.click('dialog button:has-text("Cancella tutto")');
  await page.waitForSelector('.diary');
  assert.match(await page.textContent('.hero-line'), /^0\s*kcal$/);
  await page.goto(BASE + '#/impostazioni');
  await page.waitForSelector('.settings');
  await page.setInputFiles('.settings input[type=file]', backupPath);
  await page.click('dialog button:has-text("Sostituisci")');
  await page.waitForSelector('dialog.sheet[open] >> text=Sostituire tutti i dati?');
  await page.click('dialog button:has-text("Sostituisci")');
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent?.startsWith('Importati'));
  await page.goto(BASE + '#/');
  await page.waitForSelector('.meal .row');
  assert.match(await page.textContent('.hero-line'), /^Oltre di 623\s*kcal$/);

  // Offline
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForSelector('.diary');
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('.meal .row', { timeout: 5000 });
  await ctx.setOffline(false);

  // ---- Settimana, peso, copia, andamento
  const yesterday = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.goto(BASE + '#/');
  await page.waitForSelector('.week-strip');
  assert.equal(await page.locator('.week-strip .wk-day').count(), 7);
  assert.equal(await page.locator('.week-strip .wk-sel.wk-today.wk-over').count(), 1, 'oggi selezionato e oltre l’obiettivo');

  // Peso dal diario: valore non valido, poi corretto; l'obiettivo si ricalcola.
  assert.match(await page.textContent('.weight-row'), /82,4\s*kg/);
  await page.click('.weight-row button:has-text("Modifica")');
  await page.waitForSelector('dialog.sheet[open]');
  await page.fill('dialog .qty-input', '5');
  await page.click('dialog button:has-text("Salva")');
  assert.match(await page.textContent('dialog .form-error'), /tra 20 e 400 kg/);
  await page.fill('dialog .qty-input', '81,9');
  await page.click('dialog button:has-text("Salva")');
  await page.waitForSelector('dialog.sheet', { state: 'detached' });
  await page.waitForSelector('.weight-row :text("81,9 kg")');
  // BMR 10×81,9 + 6,25×180 − 5×35 + 5 = 1774; ×1,55 − 550 = 2199,7 → 2200
  assert.match(await page.textContent('.hero-sub'), /su 2\.?200$/);

  // Pesata di ieri, dalla settimana (lunedì–domenica). Di lunedì ieri è nella settimana prima:
  // si arriva con "Giorno precedente". Prima il test falliva ogni lunedì (CI del 30/11/2026).
  const strip = page.locator(`.week-strip a[href="#/diario/${yesterday}"]`);
  if (await strip.count()) await strip.click();
  else await page.click('a[aria-label="Giorno precedente"]');
  await page.waitForURL(`**#/diario/${yesterday}`);
  await page.waitForSelector('.weight-row button:has-text("Registra")');
  assert.match(await page.textContent('.weight-row'), /non registrato/, 'nessuna pesata prima di ieri');
  await page.click('.weight-row button:has-text("Registra")');
  await page.fill('dialog .qty-input', '82,6');
  await page.click('dialog button:has-text("Salva")');
  await page.waitForSelector('.weight-row :text("82,6 kg")');

  // Copia di un pasto su domani (scelta predefinita da oggi), poi di un pasto su un altro pasto con "Annulla".
  await page.goto(BASE + '#/');
  await page.waitForSelector('.meal-copy');
  await page.click('.meal:has(h2:text("Colazione")) .meal-copy');
  await page.waitForSelector('dialog.sheet[open]');
  assert.equal(await page.inputValue('dialog input[type=date]'), tomorrow);
  await page.click('dialog button:has-text("Copia")');
  await toast(/Copiato su colazione di domani/);
  await page.click('.meal:has(h2:text("Pranzo")) .meal-copy');
  await page.waitForSelector('dialog.sheet[open]');
  await page.click('dialog .seg-opt:has-text("Cena")');
  await page.click('dialog button:has-text("Copia")');
  await page.waitForSelector('#toast.show:has-text("cena di domani")');
  await page.click('.toast-action');
  await page.goto(`${BASE}#/diario/${tomorrow}`);
  await page.waitForSelector('.diary');
  assert.equal(await page.locator('.meal:has(h2:text("Colazione")) .row').count(), 1);
  assert.equal(await page.locator('.meal:has(h2:text("Cena")) .row').count(), 0, 'copia annullata');

  // Copia del giorno intero su ieri.
  await page.goto(BASE + '#/');
  await page.click('button:has-text("Copia il giorno")');
  await page.waitForSelector('dialog.sheet[open]');
  await page.click('dialog .chip:has-text("Ieri")');
  await page.click('dialog button:has-text("Copia")');
  await toast(/Copiato su ieri/);
  await page.goto(`${BASE}#/diario/${yesterday}`);
  await page.waitForSelector('.diary');
  assert.equal(await page.locator('.meal .row').count(), 6);

  // Suggerimenti dallo stesso pasto dei giorni scorsi: ieri e oggi pranzo con spaghetti 90 g e olio 10 g.
  await page.goto(`${BASE}#/aggiungi/${tomorrow}/lunch`);
  await page.waitForSelector('.add');
  const habit = page.locator('.results [data-src="habit"]');
  assert.match(await habit.locator('.list-title').textContent(), /^Mangiati a pranzo di recente$/);
  assert.equal(await habit.locator('.row').count(), 2);
  assert.match(await habit.locator('.row >> nth=0').textContent(), /Spaghetti.*2 volte, l’ultima oggi: 90 g/, 'ordine del pasto');
  const pastMeals = page.locator('.results [data-src="past-meals"]');
  assert.match(await pastMeals.locator('.list-title').textContent(), /^Pranzi dei giorni scorsi$/);
  assert.equal(await pastMeals.locator('.past-meal').count(), 1, 'stessa combinazione di ieri: mostrata una volta');
  assert.match(await pastMeals.locator('.past-meal').textContent(), /Oggi, 41[78] kcal.*Spaghetti.*Olio extravergine.*Uguale anche un altro giorno/);
  assert.equal(await page.locator('.results [data-src="recent"] .row:has-text("Spaghetti")').count(), 0, 'non ripetuti tra i recenti');
  await page.screenshot({ path: `${SHOTS}/21-suggerimenti-pasto.png`, fullPage: true });
  await habit.locator('.row:has-text("Spaghetti")').click();
  await page.waitForSelector('dialog.sheet[open]');
  assert.equal(await page.inputValue('dialog .qty-input'), '90', 'ultima quantità a pranzo');
  await page.fill('dialog .qty-input', '70');
  await page.click('dialog button:has-text("Aggiungi")');
  await page.waitForSelector('dialog.sheet', { state: 'detached' });
  await toast(/Aggiunto a Pranzo/);
  // Ricerca: il suggerimento compare in cima e non si ripete tra i propri alimenti.
  await page.fill('.search', 'spag');
  assert.equal(await habit.locator('.row').count(), 1);
  assert.equal(await page.locator('.results [data-src="mine"] .row:has-text("Spaghetti")').count(), 0);
  await page.fill('.search', '');
  // Pasto intero: aggiunta e annullamento.
  await pastMeals.locator('button:has-text("Aggiungi tutto")').click();
  await page.waitForSelector('.diary');
  await toast(/Aggiunte 2 voci a Pranzo/);
  assert.equal(await page.locator('.meal:has(h2:text("Pranzo")) .row').count(), 3);
  await page.click('.toast-action');
  await page.waitForFunction(() => [...document.querySelectorAll('.meal')].find((m) => m.querySelector('h2')?.textContent === 'Pranzo')?.querySelectorAll('.row').length === 1);

  await page.goto(BASE + '#/');
  await page.waitForSelector('.week-strip');
  await page.screenshot({ path: `${SHOTS}/16-diario-settimana.png`, fullPage: true });

  // Andamento: grafici del peso e delle calorie, settimane, cambio di periodo.
  await page.click('a[data-tab="andamento"]');
  await page.waitForSelector('.trends');
  assert.equal(await page.locator('.trends svg.chart').count(), 2, 'grafico del peso e delle calorie');
  assert.match(await page.textContent('.trends .trend-big'), /81,9\s*kg/);
  assert.ok(await page.locator('.weeks-table tbody tr').count() >= 1);
  await page.click('.trends .seg-opt:has-text("2 settimane")');
  await page.waitForSelector('.trends .seg-opt input[value="14"]:checked');
  assert.equal(await page.locator('.trends svg.chart').count(), 2);
  await page.screenshot({ path: `${SHOTS}/17-andamento.png`, fullPage: true });

  // ---- Fase 2: banca dati svizzera, Open Food Facts (simulato), preferiti.
  // Contesto nuovo senza service worker: page.route intercetta in modo affidabile e la CI non chiama mai OFF.
  const off = { calls: [] };
  const spaghetti = {
    code: '8000000000017', product_name_it: 'Spaghetti integrali', brands: 'Pastificio Esempio', product_quantity_unit: 'g', serving_quantity: 80,
    nutriments: { 'energy-kcal_100g': 350, fat_100g: 2.5, 'saturated-fat_100g': 0.5, carbohydrates_100g: 64, sugars_100g: 3, fiber_100g: 8, proteins_100g: 14, salt_100g: 0.01 },
  };
  const biscotti = { code: '8000000000031', product_name: 'Biscotti al cacao', brands: 'Forno Esempio', nutriments: { 'energy-kcal_100g': 480, fat_100g: 20 } };
  const passata = {
    code: '8000000000062', product_name_it: 'Passata di pomodoro', brands: 'Conserve Esempio', quantity: '700 g',
    nutriments: { 'energy-kcal_100g': 36, fat_100g: 0.2, carbohydrates_100g: 6, sugars_100g: 5, proteins_100g: 1.4, salt_100g: 0.4 },
  };
  const nutella = {
    code: '8000500310427', product_name_it: 'Nutella', brands: 'Ferrero', product_quantity_unit: 'g', quantity: '450 g', serving_quantity: 15,
    nutriments: { 'energy-kcal_100g': 539, fat_100g: 30.9, 'saturated-fat_100g': 10.6, carbohydrates_100g: 57.5, sugars_100g: 56.3, proteins_100g: 6.3, salt_100g: 0.107 },
  };
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, serviceWorkers: 'block' });
  await ctx2.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (e) => console.error('CSP-VIOLATION', e.violatedDirective, e.blockedURI)),
  );
  await ctx2.route('https://world.openfoodfacts.org/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'X-User-Agent' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    off.calls.push({ path: u.pathname, q: u.searchParams.get('search_terms'), ua: req.headers()['x-user-agent'] });
    const json = (body) => route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: cors, body: JSON.stringify(body) });
    if (u.pathname === '/cgi/search.pl' && u.searchParams.get('search_terms') === 'spaghetti integrali') {
      return json({ count: 2, page: 1, page_size: 24, products: [spaghetti, biscotti] });
    }
    if (u.pathname === '/cgi/search.pl' && u.searchParams.get('search_terms') === 'pasta fresca') {
      // Prima risposta vuota (servizio in difficoltà), poi il prodotto: il vuoto non deve restare in cache.
      off.fresh = (off.fresh ?? 0) + 1;
      return json({ count: off.fresh === 1 ? 0 : 1, page: 1, page_size: 24, products: off.fresh === 1 ? [] : [{ ...passata, code: '8000000000079', product_name_it: 'Tagliatelle fresche' }] });
    }
    if (u.pathname === '/cgi/search.pl' && ['nutella', 'cioccolato fondente'].includes(u.searchParams.get('search_terms'))) {
      // Come il servizio reale: pagina HTML senza header CORS, che il browser blocca.
      return route.fulfill({ status: 503, contentType: 'text/html', body: '<!DOCTYPE html><title>Page temporarily unavailable</title>' });
    }
    if (u.pathname === '/api/v2/product/8000000000062.json') return json({ code: '8000000000062', status: 1, product: passata });
    if (u.pathname === '/api/v2/product/8000500310427.json') return json({ code: '8000500310427', status: 1, product: nutella });
    problems.push(`richiesta OFF inattesa: ${req.url()}`);
    return route.fulfill({ status: 404, headers: cors, body: '' });
  });
  // Search-a-licious, riserva della ricerca per nome. Come quello vero (27/11/2026): CORS che rimanda l'origine,
  // documenti con marchi a prefisso "xx:" e senza nutrienti.
  const sal = { calls: [] };
  await ctx2.route('https://search.openfoodfacts.org/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const scors = { 'Access-Control-Allow-Origin': 'http://localhost:8181', 'Access-Control-Allow-Headers': 'x-user-agent', Vary: 'Origin' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: scors });
    sal.calls.push({ q: u.searchParams.get('q'), langs: u.searchParams.get('langs'), fields: u.searchParams.get('fields'), order: off.calls.length });
    const page = { page: 1, page_size: 24, page_count: 1, took: 3, timed_out: false, is_count_exact: true };
    if (u.searchParams.get('q') === 'nutella') {
      return route.fulfill({ status: 200, contentType: 'application/json', headers: scors, body: JSON.stringify({ ...page, count: 1,
        hits: [{ code: '8000500310427', product_name: 'Nutella', product_name_it: 'Nutella', brands: ['xx:Ferrero'], quantity: '450 g', product_quantity_unit: 'g', nutriments: null }] }) });
    }
    if (u.searchParams.get('q') === 'cioccolato fondente') {
      return route.fulfill({ status: 500, contentType: 'application/json', headers: scors, body: JSON.stringify({ errors: [{ title: 'Internal error' }] }) });
    }
    problems.push(`richiesta Search-a-licious inattesa: ${req.url()}`);
    return route.fulfill({ status: 404, headers: scors, body: '' });
  });
  const p2 = await ctx2.newPage();
  p2.on('console', (m) => {
    if (m.type() !== 'error' || /status of 503|blocked by CORS policy|net::ERR_FAILED/.test(m.text())) return;
    // Il 500 di Search-a-licious è voluto: riserva anch'essa giù.
    if (/status of 500/.test(m.text()) && (m.location()?.url ?? '').startsWith('https://search.openfoodfacts.org/')) return;
    // Il 400 di Gemini è voluto: simula lo schema rifiutato. Il 429 di OpenRouter simula il limite del fornitore.
    if (/status of 400/.test(m.text()) && (m.location()?.url ?? '').startsWith('https://generativelanguage.googleapis.com/')) return;
    if (/status of 429/.test(m.text()) && (m.location()?.url ?? '').startsWith('https://openrouter.ai/')) return;
    // Il 500 di OpenRouter è voluto: simula il servizio non disponibile quando è il primo da provare.
    if (/status of 500/.test(m.text()) && (m.location()?.url ?? '').startsWith('https://openrouter.ai/')) return;
    problems.push(`(fase 2) ${m.text()}`);
  });
  p2.on('pageerror', (e) => problems.push(`pageerror(fase 2): ${e.message}`));
  const qty = async (value) => {
    await p2.waitForSelector('dialog.sheet[open]');
    await p2.fill('dialog .qty-input', value);
    await p2.click('dialog button:has-text("Aggiungi")');
    await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  };

  // Banca dati: primo uso = copia tra gli alimenti personali
  await p2.goto(`${BASE}#/aggiungi/${today}/snack`);
  await p2.waitForSelector('.add');
  await p2.fill('.search', 'mela cruda');
  await p2.click('[data-src="ch"] .row:has-text("Mela, cruda")');
  await qty('150');
  await p2.waitForSelector('[data-src="mine"] .row:has-text("Mela, cruda")');
  assert.equal(await p2.locator('[data-src="ch"] .row:has-text("Mela, cruda")').count(), 0, 'la copia sostituisce la voce della banca dati');
  await p2.screenshot({ path: `${SHOTS}/09-banca-dati.png`, fullPage: true });

  // Preferito dalla banca dati
  await p2.fill('.search', 'kiwi');
  await p2.click('[data-src="ch"] li:has-text("Kiwi, crudo") .fav-toggle');
  await p2.waitForSelector('[data-src="mine"] li:has-text("Kiwi, crudo") .fav-toggle[aria-pressed="true"]');
  await p2.fill('.search', '');
  await p2.waitForSelector('[data-src="fav"] .row:has-text("Kiwi, crudo")');

  // Open Food Facts: ricerca testuale, prodotto completo e prodotto da controllare
  await p2.fill('.search', 'spaghetti integrali');
  await p2.click('.off-cta');
  await p2.waitForSelector('[data-src="off"] .row:has-text("Spaghetti integrali")');
  assert.match(await p2.textContent('[data-src="off"] li:has-text("Biscotti al cacao") .row-sub'), /da controllare/);
  assert.match(off.calls[0].ua ?? '', /^MacroCaloriesTrack\/[0-9a-f]{10} \(\+http:\/\/localhost:8181\/\)$/, 'X-User-Agent');
  await p2.screenshot({ path: `${SHOTS}/10-open-food-facts.png`, fullPage: true });
  await p2.click('[data-src="off"] .row:has-text("Spaghetti integrali")');
  await p2.waitForSelector('dialog .qty-unit option:has-text("porzione (80 g)")', { state: 'attached' });
  await qty('80');
  await p2.click('[data-src="off"] .row:has-text("Biscotti al cacao")');
  await p2.waitForSelector('.food-edit .review');
  assert.equal(await p2.inputValue('.food-edit .field input >> nth=0'), 'Biscotti al cacao');
  assert.equal(await p2.inputValue('.food-edit .field input >> nth=1'), 'Forno Esempio');
  await p2.screenshot({ path: `${SHOTS}/11-da-controllare.png`, fullPage: true });
  const r2 = p2.locator('.nrow input');
  await r2.nth(4).fill('65');
  await r2.nth(7).fill('7');
  await p2.click('button:has-text("Crea alimento")');
  await qty('30');

  // Codice a barre, poi la stessa richiesta servita dalla cache
  await p2.fill('.search', '8000000000062');
  assert.match(await p2.textContent('.off-cta'), /codice a barre/);
  await p2.click('.off-cta');
  await p2.waitForSelector('[data-src="off"] .row:has-text("Passata di pomodoro")');
  const callsBefore = off.calls.length;
  await p2.reload();
  await p2.waitForSelector('.add');
  await p2.fill('.search', '8000000000062');
  await p2.click('.off-cta');
  await p2.waitForSelector('[data-src="off"] .row:has-text("Passata di pomodoro")');
  assert.equal(off.calls.length, callsBefore, 'seconda richiesta servita dalla cache');

  // Risultato vuoto: non resta in cache, la ricerca successiva torna a chiedere a OFF
  await p2.fill('.search', 'pasta fresca');
  await p2.click('.off-cta');
  await p2.waitForSelector('[data-src="off"] .empty:has-text("Nessun prodotto trovato")');
  await p2.reload();
  await p2.waitForSelector('.add');
  await p2.fill('.search', 'pasta fresca');
  await p2.click('.off-cta');
  await p2.waitForSelector('[data-src="off"] .row:has-text("Tagliatelle fresche")');
  assert.equal(off.fresh, 2, 'risultato vuoto non servito dalla cache');

  // Ricerca principale non disponibile (503 senza CORS): risultati da Search-a-licious, valori dalla scheda prodotto.
  const mainBefore = off.calls.length;
  await p2.fill('.search', 'nutella');
  await p2.click('.off-cta');
  await p2.waitForSelector('[data-src="off"] .row:has-text("Nutella")');
  assert.equal(off.calls.length, mainBefore + 1, 'prima la ricerca principale');
  assert.deepEqual(sal.calls.map((c) => [c.q, c.langs]), [['nutella', 'it']]);
  assert.match(sal.calls[0].fields, /nutriments/);
  assert.match(await p2.textContent('[data-src="off"] .off-alt'), /motore di ricerca alternativo/);
  assert.equal(await p2.textContent('[data-src="off"] .row:has-text("Nutella") .row-sub'), 'Ferrero, valori alla scelta', 'marchio senza prefisso');
  assert.equal(await p2.locator('[data-src="off"] li:has-text("Nutella") .fav-toggle').count(), 0, 'niente preferito senza valori');
  await p2.screenshot({ path: `${SHOTS}/10b-ricerca-alternativa.png`, fullPage: true });
  await p2.click('[data-src="off"] .row:has-text("Nutella")');
  await p2.waitForSelector('dialog.sheet[open] .qty-input');
  assert.equal(off.calls[off.calls.length - 1].path, '/api/v2/product/8000500310427.json', 'valori dalla scheda prodotto');
  assert.match(await p2.textContent('dialog.sheet[open]'), /Nutella/);
  await p2.fill('dialog .qty-input', '100');
  assert.match(await p2.textContent('dialog.sheet[open]'), /539\s*kcal/);
  await p2.click('dialog button:has-text("Annulla")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });

  // Ricerca principale in pausa dopo l'errore: si va dritti alla riserva. Se anche lei fallisce, la principale
  // viene riprovata e resta il suo messaggio.
  await p2.fill('.search', 'cioccolato fondente');
  await p2.click('.off-cta');
  await p2.waitForSelector('[data-src="off"] .form-error');
  assert.match(await p2.textContent('[data-src="off"] .form-error'), /non accetta ricerche in questo momento: il loro servizio/);
  const sc = sal.calls.find((c) => c.q === 'cioccolato fondente');
  const mainCalls = off.calls.filter((c) => c.q === 'cioccolato fondente');
  assert.ok(sc, 'riserva provata');
  assert.equal(mainCalls.length, 1);
  assert.equal(off.calls.indexOf(mainCalls[0]), sc.order, 'riserva prima della principale, che era in pausa');

  // Alimenti: preferiti e provenienza
  await p2.click('a[data-tab="alimenti"]');
  await p2.waitForSelector('.foods [data-src="fav"] .row:has-text("Kiwi, crudo")');
  await p2.click('.foods [data-src="fav"] li:has-text("Kiwi, crudo") .fav-toggle');
  await p2.waitForFunction(() => !document.querySelector('.foods [data-src="fav"]'));
  await p2.click('.foods .row:has-text("Mela, cruda")');
  await p2.waitForSelector('.food-edit .source-note');
  assert.match(await p2.textContent('.source-note'), /Banca dati svizzera.*ID 378/);

  // Diario: tre voci nello spuntino, valori copiati.
  // Mela 150 g (78 kcal) + spaghetti 80 g (280) + biscotti 30 g (144) = 502 kcal
  await p2.goto(BASE + '#/');
  await p2.waitForSelector('.diary');
  assert.equal(await p2.locator('.meal:has(h2:text("Spuntino")) .row').count(), 3);
  assert.match(await p2.textContent('.meal:has(h2:text("Spuntino")) .meal-kcal'), /^502\s*kcal$/);

  // ---- Ricette: ingredienti propri e della banca dati, peso finale, porzioni, preparazione.
  await p2.click('a[data-tab="alimenti"]');
  await p2.waitForSelector('.foods .lib-nav');
  await p2.click('.lib-nav a:has-text("Ricette")');
  await p2.waitForSelector('.recipes .empty');
  assert.equal(await p2.getAttribute('.lib-nav a:has-text("Ricette")', 'aria-current'), 'page');
  await p2.click('a:has-text("Nuova ricetta")');
  await p2.waitForSelector('.recipe-edit');
  await p2.click('.recipe-edit button:has-text("Crea ricetta")');
  assert.match(await p2.textContent('.recipe-edit .errors'), /Scrivi il nome.*Aggiungi almeno un ingrediente/);
  await p2.fill('.recipe-edit input[type=text] >> nth=0', 'Pasta al pomodoro');
  const addIngredient = async (q, rowText, qtyValue) => {
    await p2.click('.recipe-edit button:has-text("Aggiungi ingrediente")');
    await p2.waitForSelector('dialog.sheet[open] .pick .search');
    await p2.fill('dialog .pick .search', q);
    await p2.click(`dialog .pick .row:has-text("${rowText}")`);
    await p2.waitForSelector('dialog.sheet[open] .qty-input');
    assert.equal(await p2.locator('dialog.sheet[open] .seg').count(), 0, 'niente scelta del pasto per un ingrediente');
    await p2.fill('dialog .qty-input', qtyValue);
    await p2.click('dialog button:has-text("Aggiungi")');
    await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  };
  await addIngredient('spaghetti', 'Spaghetti integrali', '80');
  await addIngredient('olio', "Olio d'oliva", '10');
  assert.equal(await p2.locator('.recipe-edit .ref-row').count(), 2);
  assert.equal(await p2.locator('.recipe-edit .ref-note').count(), 0, 'alimento appena copiato dalla banca dati: non risulta eliminato');
  assert.match(await p2.textContent('.recipe-edit .ref-summary'), /Totale\s*370\s*kcal/);
  await p2.fill('.recipe-edit .recipe-nums input >> nth=0', '250');
  await p2.fill('.recipe-edit .recipe-nums input >> nth=1', '2');
  await p2.fill('.recipe-edit .recipe-steps', 'Cuoci la pasta.\nCondisci con l’olio.');
  // 370 kcal su 250 g = 148 per 100 g; porzione da 125 g = 185
  const rsum = await p2.textContent('.recipe-edit .ref-summary');
  assert.match(rsum, /Per 100 g\s*148\s*kcal/);
  assert.match(rsum, /Per porzione\s*185\s*kcal.*125\s*g/);
  await p2.screenshot({ path: `${SHOTS}/23-ricetta.png`, fullPage: true });
  await p2.click('.recipe-edit button:has-text("Crea ricetta")');
  await p2.waitForSelector('.recipes .row:has-text("Pasta al pomodoro")');
  assert.match(await p2.textContent('.recipes .row:has-text("Pasta al pomodoro") .row-sub'), /2 porzioni da 125 g, 185 kcal l’una/);

  // La ricetta si aggiunge al diario come un alimento, a porzioni.
  await p2.goto(`${BASE}#/aggiungi/${today}/breakfast`);
  await p2.waitForSelector('.add [data-src="recipes-all"] .row:has-text("Pasta al pomodoro")');
  await p2.click('[data-src="recipes-all"] .row:has-text("Pasta al pomodoro")');
  await p2.waitForSelector('dialog.sheet[open] .qty-input');
  assert.equal(await p2.inputValue('dialog .qty-input'), '1', 'una porzione proposta');
  assert.match(await p2.textContent('dialog .qty-unit option:checked'), /porzione \(125 g\)/);
  await p2.click('dialog button:has-text("Aggiungi")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  await p2.fill('.search', 'mela cruda');
  await p2.click('[data-src="mine"] .row:has-text("Mela, cruda")');
  await qty('150');
  await p2.goto(BASE + '#/');
  await p2.waitForSelector('.meal:has(h2:text("Colazione")) .row:has-text("Pasta al pomodoro")');
  // 185 + mela 150 g × 52 = 78 → 263
  assert.match(await p2.textContent('.meal:has(h2:text("Colazione")) .meal-kcal'), /^263\s*kcal$/);

  // ---- Routine dal pasto del diario: icona di copia, "Salva come routine".
  await p2.click('.meal:has(h2:text("Colazione")) .meal-copy');
  await p2.click('dialog button.copy-routine');
  await p2.waitForSelector('dialog.sheet[open] input[aria-label="Nome della routine"]');
  assert.equal(await p2.inputValue('dialog input[aria-label="Nome della routine"]'), 'Colazione');
  await p2.fill('dialog input[aria-label="Nome della routine"]', 'Colazione di sempre');
  await p2.click('dialog button:has-text("Salva")');
  await p2.waitForSelector('#toast:has-text("Routine “Colazione di sempre” salvata")');

  // I valori seguono gli alimenti: spaghetti corretti a 340 kcal → ricetta e routine si aggiornano, il diario no.
  await p2.click('a[data-tab="alimenti"]');
  await p2.click('.foods .row:has-text("Spaghetti integrali")');
  await p2.waitForSelector('.food-edit');
  await p2.fill('.nrow input >> nth=0', '340');
  await p2.click('.food-edit button:has-text("Salva")');
  await p2.waitForSelector('.foods .lib-nav');
  await p2.click('.lib-nav a:has-text("Routine")');
  await p2.waitForSelector('.routines .row:has-text("Colazione di sempre")');
  // 0,8 × 340 + 90 = 362 su 250 g = 145 per 100 g; 125 g = 181,25; + mela 78 = 259
  assert.match(await p2.textContent('.routines .row:has-text("Colazione di sempre") .row-sub'), /2 alimenti, 259 kcal/);
  await p2.click('.routines .row:has-text("Colazione di sempre")');
  await p2.waitForSelector('.routine-edit .ref-row >> nth=1');
  assert.match(await p2.textContent('.routine-edit .ref-row >> nth=0'), /Pasta al pomodoro · ricetta/);
  assert.match(await p2.textContent('.routine-edit .ref-row >> nth=0'), /1 × porzione/);
  await p2.screenshot({ path: `${SHOTS}/24-routine.png`, fullPage: true });
  await p2.goto(BASE + '#/');
  await p2.waitForSelector('.diary');
  assert.match(await p2.textContent('.meal:has(h2:text("Colazione")) .meal-kcal'), /^263\s*kcal$/, 'voci già registrate invariate');

  // Routine aggiunta a un pasto: foglio di conferma con quantità modificabili, una sola transazione, Annulla.
  await p2.goto(`${BASE}#/aggiungi/${tomorrow}/breakfast`);
  await p2.waitForSelector('.add [data-src="routines"] .row:has-text("Colazione di sempre")');
  await p2.click('[data-src="routines"] .row:has-text("Colazione di sempre")');
  await p2.waitForSelector('dialog.sheet[open] .routine-sheet .ref-row >> nth=1');
  assert.match(await p2.textContent('dialog .routine-sheet .ref-summary'), /Totale\s*259\s*kcal/);
  await p2.fill('dialog .ref-row:has-text("Mela") .ref-qty', '0');
  assert.equal(await p2.isDisabled('dialog button:has-text("Aggiungi a Colazione")'), true, 'quantità non valida');
  await p2.fill('dialog .ref-row:has-text("Mela") .ref-qty', '200');
  // 181,25 + 200 × 0,52 = 285,25
  assert.match(await p2.textContent('dialog .routine-sheet .ref-summary'), /Totale\s*285\s*kcal/);
  await p2.screenshot({ path: `${SHOTS}/25-routine-conferma.png`, animations: 'disabled' });
  await p2.click('dialog button:has-text("Aggiungi a Colazione")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  await p2.waitForSelector('.diary');
  assert.match(await p2.textContent('#toast'), /Aggiunte 2 voci a Colazione/);
  assert.match(await p2.textContent('.meal:has(h2:text("Colazione")) .meal-kcal'), /^285\s*kcal$/);
  assert.match(await p2.textContent('.meal:has(h2:text("Colazione")) .row:has-text("Pasta al pomodoro") .row-sub'), /1 × porzione \(125 g\)/);
  assert.match(await p2.textContent('.meal:has(h2:text("Colazione")) .row:has-text("Mela") .row-sub'), /200 g/);
  await p2.click('#toast .toast-action');
  await p2.waitForFunction(() => !document.querySelector('.meal .row'), null, { timeout: 5000 }).catch(() => {});
  assert.equal(await p2.locator('.meal:has(h2:text("Colazione")) .row').count(), 0, 'Annulla toglie tutte le voci della routine');

  // Ricetta eliminata e ripristinata con Annulla.
  await p2.goto(BASE + '#/ricette');
  await p2.click('.recipes .row:has-text("Pasta al pomodoro")');
  await p2.waitForSelector('.recipe-edit');
  assert.equal(await p2.inputValue('.recipe-edit .recipe-steps'), 'Cuoci la pasta.\nCondisci con l’olio.');
  await p2.click('.recipe-edit button:has-text("Elimina")');
  await p2.click('dialog button:has-text("Elimina")');
  await p2.waitForSelector('.recipes .empty');
  await p2.click('#toast .toast-action');
  await p2.waitForSelector('.recipes .row:has-text("Pasta al pomodoro")');

  // Fase 4: valori dal testo dell'etichetta (Testo live), con campi dubbi evidenziati.
  await p2.goto(BASE + '#/alimento/nuovo');
  await p2.waitForSelector('.food-edit');
  await p2.click('button:has-text("Leggi dall’etichetta")');
  await p2.waitForSelector('dialog.sheet[open] textarea');
  await p2.fill('dialog textarea', 'Valori medi per 100 ml\nEnergia 195 kJ / 46 kcal\nGrassi <0,5 g\ndi cui saturi 0,3 g\nCarboidrati 4,9 g\ndi cui zuccheri 4,9 g\nProteine 3,3 g\nSale 0,13 g');
  await p2.click('dialog button:has-text("Compila")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  const lab = await p2.$$eval('.nrow input', (els) => els.map((e) => e.value));
  assert.deepEqual(lab, ['46', '', '0,3', '0,3', '4,9', '4,9', '', '3,3', '0,13'], 'kcal, kJ, grassi, saturi, carboidrati, zuccheri, fibre, proteine, sale');
  assert.equal((await p2.textContent('.food-edit .checks')).trim(), '', 'nessun falso avviso di coerenza');
  assert.equal(await p2.isChecked('.seg-opt input[value="ml"]'), true, 'unità ml riconosciuta');
  assert.equal(await p2.locator('.nrow input.doubt').count(), 1, 'grassi "<0,5" da controllare');
  assert.match(await p2.textContent('.food-edit .review'), /Grassi: indicato come “< 0,5”: inserito 0,3/);
  await p2.screenshot({ path: `${SHOTS}/15-etichetta.png`, fullPage: true });
  await p2.fill('.nrow input >> nth=2', '0,4');
  assert.equal(await p2.locator('.nrow input.doubt').count(), 0, 'correggere il campo toglie l’evidenza');

  // ---- Foto del piatto con Gemini (simulato): chiave dell'utente, revisione, conferma.
  const gem = { calls: [] };
  const KEY = 'AIzaSyTEST-chiave-di-prova-0123456789ab';
  await ctx2.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const req = route.request();
    const gcors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,x-goog-api-key' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: gcors });
    const body = JSON.parse(req.postData() ?? '{}');
    gem.calls.push({ url: req.url(), key: req.headers()['x-goog-api-key'], body });
    const busy = () => route.fulfill({ status: 503, contentType: 'application/json', headers: gcors,
      body: JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.', status: 'UNAVAILABLE' } }) });
    if (gem.down) return busy();
    // Primo tentativo: schema rifiutato, come farebbe un'API che non conosce il campo.
    if (gem.calls.length === 1) {
      return route.fulfill({ status: 400, contentType: 'application/json', headers: gcors,
        body: JSON.stringify({ error: { code: 400, message: 'Invalid JSON payload received. Unknown name "responseJsonSchema"', status: 'INVALID_ARGUMENT' } }) });
    }
    // Poi il modello scelto è sovraccarico (risposta vera del 26/11/2026): l'app passa al modello di riserva.
    if (/gemini-3\.8-flash:/.test(req.url())) return busy();
    const dishJson = { items: [
      { name: 'Mela', search: 'mela cruda', grams: 150, unit: 'g', confidence: 'alta', per100: { kcal: 50, fat: 0.2, carbs: 12, protein: 0.3 } },
      { name: 'Piatto misto della casa', search: 'piatto misto della casa', grams: 300, unit: 'g', confidence: 'bassa', note: 'condimento non visibile',
        per100: { kcal: 180, fat: 8, satFat: 2, carbs: 18, sugars: 2, fiber: 2, protein: 9, salt: 0.8 } },
      { name: '', grams: 10, unit: 'g', per100: {} },
    ], notes: 'Stima indicativa.' };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: gcors,
      body: JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(dishJson) }] }, finishReason: 'STOP' }] }) });
  });
  await p2.goto(BASE + '#/impostazioni');
  await p2.waitForSelector('.settings');
  const gemSection = p2.locator('section.gemini-set');
  assert.equal(await gemSection.locator('h2').textContent(), 'Gemini');
  await gemSection.locator('input[type=password]').fill('corta');
  await gemSection.locator('button:has-text("Salva la chiave")').click();
  assert.match(await gemSection.locator('.form-error').textContent(), /troppo corta/);
  await gemSection.locator('input[type=password]').fill(KEY);
  await gemSection.locator('button:has-text("Salva la chiave")').click();
  await gemSection.locator(':text("…89ab")').waitFor();
  assert.match(await gemSection.textContent(), /riprova da sola con Gemini 3\.5 Flash-Lite/);

  await p2.goto(`${BASE}#/aggiungi/${today}/lunch`);
  await p2.waitForSelector('.add');
  const [chooser] = await Promise.all([p2.waitForEvent('filechooser'), p2.click('button:has-text("Foto del piatto")')]);
  await chooser.setFiles('public/icons/icon-512.png');
  await p2.waitForSelector('dialog.sheet[open] .dish-preview');
  await p2.fill('dialog .dish-hint', 'mela e piatto del giorno');
  await p2.click('dialog button:has-text("Analizza")');
  await p2.waitForSelector('dialog .dish-row >> nth=1');
  assert.equal(gem.calls.length, 3, 'schema rifiutato, poi sovraccarico, poi modello di riserva');
  for (const c of gem.calls) {
    assert.equal(c.key, KEY, 'chiave nell’header');
    assert.doesNotMatch(c.url, /key=/, 'mai nell’URL');
    assert.equal(c.body.contents[0].parts[1].inline_data.mime_type, 'image/jpeg', 'foto ricodificata in JPEG');
    assert.ok(c.body.contents[0].parts[1].inline_data.data.length > 1000);
    assert.match(c.body.contents[0].parts[0].text, /mela e piatto del giorno/);
  }
  assert.match(gem.calls[0].url, /\/v1beta\/models\/gemini-3\.8-flash:generateContent$/);
  assert.match(gem.calls[1].url, /\/v1beta\/models\/gemini-3\.8-flash:generateContent$/);
  assert.match(gem.calls[2].url, /\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.ok(gem.calls[0].body.generationConfig.responseJsonSchema);
  assert.equal(gem.calls[1].body.generationConfig.responseJsonSchema, undefined);
  assert.ok(gem.calls[2].body.generationConfig.responseJsonSchema, 'il modello di riserva riparte con lo schema');
  assert.match(await p2.textContent('dialog .dish-fallback'), /Stima fatta con Gemini 3\.5 Flash-Lite: Gemini 3\.8 Flash non era disponibile/);
  assert.equal(await p2.locator('dialog .dish-row').count(), 2, 'voce non valida scartata');
  assert.match(await p2.textContent('dialog .dish-body'), /1 voce scartata/);
  assert.equal(await p2.inputValue('dialog .dish-row >> nth=0 >> select'), 'db', 'mela: valori della banca dati');
  assert.match(await p2.textContent('dialog .dish-row >> nth=0 >> select'), /Banca dati: Mela, cruda/);
  assert.equal(await p2.inputValue('dialog .dish-row >> nth=1 >> select'), 'ai');
  assert.match(await p2.textContent('dialog .dish-row >> nth=1 >> select'), /Stima dalla foto/);
  await p2.fill('dialog .dish-row >> nth=1 >> .dish-qty', '200');
  // Mela 150 g × 52 kcal (banca dati) = 78; piatto 200 g × 180 = 360 → 438
  assert.match(await p2.textContent('dialog .dish-total'), /Totale 438 kcal/);
  await p2.screenshot({ path: `${SHOTS}/19-foto-piatto.png`, fullPage: true });
  // Valori per 100 g corretti a mano: i campi partono da quelli in uso, la correzione cambia totale e fonte.
  const row1 = p2.locator('dialog .dish-row >> nth=1');
  await row1.locator('.dish-values summary').click();
  assert.equal(await row1.locator('.dish-values .nrow input >> nth=0').inputValue(), '180');
  assert.equal(await row1.locator('.dish-values .nrow input >> nth=6').inputValue(), '9', 'proteine');
  const row0 = p2.locator('dialog .dish-row >> nth=0');
  await row0.locator('.dish-values summary').click();
  assert.equal(await row0.locator('.dish-values .nrow input >> nth=0').inputValue(), '52', 'mela: valori della banca dati');
  await row0.locator('.dish-values summary').click();
  await row1.locator('.dish-values .nrow input >> nth=0').fill('200');
  assert.equal(await row1.locator('select').inputValue(), 'edit');
  // 78 + 200 g × 200 kcal = 478
  assert.match(await p2.textContent('dialog .dish-total'), /Totale 478 kcal/);
  await row1.locator('.dish-values .nrow input >> nth=6').fill('');
  assert.match(await row1.locator('.dish-values .form-error').textContent(), /Inserisci proteine/);
  assert.equal(await p2.isDisabled('dialog button:has-text("Aggiungi a Pranzo")'), true, 'valori non validi: niente aggiunta');
  await row1.locator('.dish-values .nrow input >> nth=6').fill('9,5');
  assert.equal(await p2.isEnabled('dialog button:has-text("Aggiungi a Pranzo")'), true);
  await p2.screenshot({ path: `${SHOTS}/19b-valori-corretti.png`, fullPage: true });
  await p2.click('dialog button:has-text("Aggiungi a Pranzo")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  await p2.waitForSelector('.diary');
  assert.match(await p2.textContent('#toast'), /Aggiunte 2 voci a Pranzo/);
  const pranzo = p2.locator('.meal:has(h2:text("Pranzo")) .row');
  assert.equal(await pranzo.count(), 2);
  assert.equal(await p2.locator('.meal:has(h2:text("Pranzo")) .row-sub:has-text("stima da foto")').count(), 2);
  assert.match(await p2.textContent('.meal:has(h2:text("Pranzo")) .meal-kcal'), /^478\s*kcal$/);

  // ---- OpenRouter come riserva (simulato): Gemini sovraccarico su entrambi i modelli, risponde OpenRouter.
  const orr = { calls: [] };
  const OR_KEY = 'sk-or-v1-chiave-di-prova-0123456789abcdef';
  await ctx2.route('https://openrouter.ai/**', async (route) => {
    const req = route.request();
    const ocors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization,Content-Type' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: ocors });
    const body = JSON.parse(req.postData() ?? '{}');
    orr.calls.push({ url: req.url(), auth: req.headers()['authorization'], referer: req.headers()['referer'], body });
    if (orr.down) {
      return route.fulfill({ status: 500, contentType: 'application/json', headers: ocors, body: JSON.stringify({ error: { message: 'Internal Server Error', code: 500 } }) });
    }
    if (body.messages[0].content.length === 1) {
      // Descrizione scritta: nessuna foto nella richiesta.
      const textJson = { items: [
        { name: 'Pizza margherita', search: 'pizza margherita', grams: 250, unit: 'g', confidence: 'media', note: '2 fette di una pizza media',
          per100: { kcal: 250, fat: 9, satFat: 4, carbs: 32, sugars: 3, fiber: 2, protein: 11, salt: 1.2 } },
        { name: 'Birra', search: 'birra', grams: 400, unit: 'ml', confidence: 'alta', per100: { kcal: 43, fat: 0, carbs: 3.6, protein: 0.5 } },
      ] };
      return route.fulfill({ status: 200, contentType: 'application/json', headers: ocors,
        body: JSON.stringify({ id: 'gen-2', model: 'openrouter/free', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(textJson) } }] }) });
    }
    // Primo invio: modello gratuito al limite presso il fornitore (risposta vera del 26/11/2026). L'app riprova da sola.
    if (orr.calls.length === 1) {
      return route.fulfill({ status: 429, contentType: 'application/json', headers: ocors,
        body: JSON.stringify({ error: { message: 'Provider returned error', code: 429, metadata: {
          raw: 'inclusionai/ling-3.2-flash:free is temporarily rate-limited upstream. Please retry shortly.', limit_source: 'upstream_provider_shared_pool' } } }) });
    }
    const dishJson = { items: [{ name: 'Insalata mista', search: 'insalata mista', grams: 120, unit: 'g', confidence: 'media',
      per100: { kcal: 20, fat: 0.2, carbs: 3, protein: 1.2 } }] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: ocors,
      body: JSON.stringify({ id: 'gen-1', model: 'nvidia/nemotron-3.5-super-vl:free',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(dishJson) } }] }) });
  });
  gem.down = true;
  await p2.goto(BASE + '#/impostazioni');
  await p2.waitForSelector('.settings');
  const orSection = p2.locator('section.openrouter-set');
  assert.equal(await orSection.locator('select').inputValue(), 'openrouter/free', 'modelli gratuiti come scelta iniziale');
  await orSection.locator('input[type=password]').fill(OR_KEY);
  await orSection.locator('button:has-text("Salva la chiave")').click();
  await orSection.locator(':text("…cdef")').waitFor();
  const gemBefore = gem.calls.length;
  await p2.goto(`${BASE}#/aggiungi/${today}/dinner`);
  await p2.waitForSelector('.add');
  const [chooser2] = await Promise.all([p2.waitForEvent('filechooser'), p2.click('button:has-text("Foto del piatto")')]);
  await chooser2.setFiles('public/icons/icon-512.png');
  await p2.waitForSelector('dialog.sheet[open] .dish-preview');
  assert.match(await p2.textContent('dialog .dish-body'), /a Google Gemini e, se non risponde, a OpenRouter/);
  await p2.click('dialog button:has-text("Analizza")');
  await p2.waitForSelector('dialog .dish-row');
  assert.equal(gem.calls.length - gemBefore, 2, 'Gemini: modello scelto e Flash-Lite, entrambi sovraccarichi');
  assert.equal(orr.calls.length, 2, '429 del fornitore: nuovo tentativo automatico');
  assert.deepEqual(orr.calls[1].body, orr.calls[0].body, 'stessa richiesta');
  const oc = orr.calls[1];
  assert.equal(oc.url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(oc.auth, `Bearer ${OR_KEY}`, 'chiave solo nell’header');
  assert.equal(oc.referer, undefined, 'nessun referrer');
  assert.equal(oc.body.model, 'openrouter/free');
  assert.match(oc.body.messages[0].content[1].image_url.url, /^data:image\/jpeg;base64,/);
  assert.equal(oc.body.response_format.type, 'json_schema');
  assert.equal(oc.body.provider.require_parameters, true);
  assert.match(await p2.textContent('dialog .dish-fallback'),
    /Stima fatta con OpenRouter, nvidia\/nemotron-3\.5-super-vl:free: Gemini 3\.8 Flash non era disponibile/);
  assert.match(await p2.textContent('dialog .dish-row'), /Insalata mista/);
  await p2.screenshot({ path: `${SHOTS}/20-foto-openrouter.png`, fullPage: true });
  await p2.click('dialog .sheet-actions button:has-text("Annulla")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });

  // ---- Descrizione del pasto, con OpenRouter scelto come primo servizio.
  await p2.goto(BASE + '#/impostazioni');
  await p2.waitForSelector('.settings');
  const aiSet = p2.locator('section.ai-set');
  assert.equal(await aiSet.locator('input[value="gemini"]').isChecked(), true, 'Gemini per primo: predefinito');
  await aiSet.locator('.seg-opt:has-text("OpenRouter")').click();
  await p2.waitForSelector('#toast:has-text("OpenRouter verrà provato per primo")');
  await p2.reload();
  await p2.waitForSelector('.settings');
  assert.equal(await p2.locator('section.ai-set input[value="openrouter"]').isChecked(), true, 'scelta salvata');
  await p2.locator('section.ai-set').screenshot({ path: `${SHOTS}/22-precedenza.png` });
  gem.down = false;
  const gemBefore2 = gem.calls.length;
  const orBefore = orr.calls.length;
  await p2.goto(`${BASE}#/aggiungi/${today}/dinner`);
  await p2.waitForSelector('.add');
  await p2.click('button:has-text("Descrivi il pasto")');
  await p2.waitForSelector('dialog.sheet[open] .dish-text');
  assert.match(await p2.textContent('dialog .dish-body'), /La descrizione viene inviata a OpenRouter e, se non risponde, a Google Gemini/);
  await p2.click('dialog button:has-text("Analizza")');
  assert.match(await p2.textContent('dialog .dish-body .form-error'), /Scrivi cosa hai mangiato/);
  assert.equal(orr.calls.length, orBefore, 'descrizione vuota: nessuna richiesta');
  await p2.fill('dialog .dish-text', '2 fette di pizza margherita e una birra media');
  await p2.click('dialog button:has-text("Analizza")');
  await p2.waitForSelector('dialog .dish-row >> nth=1');
  assert.equal(orr.calls.length, orBefore + 1, 'OpenRouter per primo');
  assert.equal(gem.calls.length, gemBefore2, 'Gemini non chiamato');
  const tc = orr.calls[orr.calls.length - 1].body;
  assert.equal(tc.messages[0].content.length, 1, 'nessuna foto');
  assert.match(tc.messages[0].content[0].text, /Descrizione dell’utente: «2 fette di pizza margherita e una birra media»/);
  assert.equal(await p2.locator('dialog .dish-fallback').count(), 0);
  assert.match(await p2.textContent('dialog .dish-row >> nth=0 >> select'), /Stima dalla descrizione/);
  assert.match(await p2.textContent('dialog .dish-row >> nth=0'), /2 fette di una pizza media/);
  // Tutte e due abbinate alla banca dati: "Pizza Margherita, cotta nel forno" (238 kcal) e "Birra, lager" (42 kcal).
  assert.equal(await p2.inputValue('dialog .dish-row >> nth=0 >> select'), 'db');
  assert.equal(await p2.inputValue('dialog .dish-row >> nth=1 >> select'), 'db');
  assert.match(await p2.textContent('dialog .dish-row >> nth=1 >> select'), /Banca dati: Birra, lager/);
  // Pizza 250 g × 238 = 595; birra 400 ml × 42 = 168 → 763
  assert.match(await p2.textContent('dialog .dish-total'), /Totale 763 kcal/);
  // Tornando alla stima: 250 g × 250 = 625 → 793
  await p2.selectOption('dialog .dish-row >> nth=0 >> select', 'ai');
  assert.match(await p2.textContent('dialog .dish-total'), /Totale 793 kcal/);
  await p2.fill('dialog .dish-row >> nth=1 >> .dish-qty', '330');
  // 625 + 330 × 42 / 100 = 625 + 138,6 → 764
  assert.match(await p2.textContent('dialog .dish-total'), /Totale 764 kcal/);
  await p2.screenshot({ path: `${SHOTS}/21-descrizione.png`, fullPage: true });
  assert.equal(await p2.locator('dialog .dish-row >> nth=1 >> .warn').count(), 0, 'nessun avviso kcal/macro sui valori della banca dati (alcol)');
  // Indietro: la descrizione resta, si può correggere e rifare la stima.
  await p2.click('dialog button.dish-back:has-text("Modifica la descrizione")');
  assert.equal(await p2.inputValue('dialog .dish-text'), '2 fette di pizza margherita e una birra media');
  await p2.click('dialog button:has-text("Analizza")');
  await p2.waitForSelector('dialog .dish-row >> nth=1');
  await p2.fill('dialog .dish-row >> nth=1 >> .dish-qty', '330');
  await p2.click('dialog button:has-text("Aggiungi a Cena")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  await p2.waitForSelector('.diary');
  assert.match(await p2.textContent('#toast'), /Aggiunte 2 voci a Cena/);
  assert.equal(await p2.locator('.meal:has(h2:text("Cena")) .row-sub:has-text("stima da descrizione")').count(), 2);
  // Nuova stima, di nuovo con i valori della banca dati: 595 + 138,6 → 734
  assert.match(await p2.textContent('.meal:has(h2:text("Cena")) .meal-kcal'), /^734\s*kcal$/);

  // OpenRouter per primo ma non disponibile: si passa a Gemini (modello scelto sovraccarico, poi Flash-Lite).
  orr.down = true;
  await p2.goto(`${BASE}#/aggiungi/${today}/snack`);
  await p2.waitForSelector('.add');
  await p2.click('button:has-text("Descrivi il pasto")');
  await p2.fill('dialog .dish-text', 'una mela');
  await p2.click('dialog button:has-text("Analizza")');
  await p2.waitForSelector('dialog .dish-row');
  assert.match(await p2.textContent('dialog .dish-fallback'), /Stima fatta con Gemini 3\.5 Flash-Lite: OpenRouter, Modelli gratuiti non era disponibile/);
  const lastGem = gem.calls[gem.calls.length - 1];
  assert.equal(lastGem.body.contents[0].parts.length, 1, 'Gemini: solo testo');
  assert.match(lastGem.body.contents[0].parts[0].text, /«una mela»/);
  await p2.click('dialog .sheet-actions button:has-text("Annulla")');
  await p2.waitForSelector('dialog.sheet', { state: 'detached' });
  await ctx2.close();

  // ---- Fase 3: Dropbox dell'utente (App key personale) e sincronizzazione cifrata tra due dispositivi.
  // Dropbox simulato con revisioni e conflitti come quello vero; nessuna chiamata reale.
  const dbx = { calls: [], files: new Map(), challenge: '', revoked: 0, rev: 0 };
  const dcors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Dropbox-API-Arg',
    'Access-Control-Expose-Headers': 'Dropbox-API-Result',
  };
  const fileMeta = (path, f) => ({ name: path.split('/').pop(), path_lower: path, rev: f.rev, size: f.data.length, server_modified: '2026-11-12T08:00:00Z' });
  async function dropboxRoute(route) {
    const req = route.request();
    const u = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: dcors });
    dbx.calls.push(`${u.host}${u.pathname}`);
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: dcors, body: JSON.stringify(body) });
    if (u.host === 'dropbox.com' && u.pathname === '/oauth2/authorize') {
      dbx.challenge = u.searchParams.get('code_challenge');
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Codice: CODICE-DI-PROVA-123</p>' });
    }
    if (u.pathname === '/oauth2/token') {
      const p = new URLSearchParams(req.postData() ?? '');
      if (p.get('grant_type') !== 'authorization_code' || p.get('code') !== 'CODICE-DI-PROVA-123' || p.get('client_id') !== 'abc123def456ghi') {
        return json({ error: 'invalid_grant' }, 400);
      }
      const challenge = createHash('sha256').update(p.get('code_verifier') ?? '').digest('base64url');
      if (challenge !== dbx.challenge) return json({ error: 'invalid_grant', error_description: 'PKCE' }, 400);
      return json({ access_token: 'sl.prova', token_type: 'bearer', expires_in: 14400, refresh_token: 'rt.prova', account_id: 'dbid:prova',
        scope: 'account_info.read files.content.read files.content.write files.metadata.read' });
    }
    if (req.headers()['authorization'] !== 'Bearer sl.prova') return json({ error_summary: 'invalid_access_token/' }, 401);
    const arg = JSON.parse(req.headers()['dropbox-api-arg'] ?? 'null');
    switch (u.pathname) {
      case '/2/files/list_folder':
        return json({ entries: [...dbx.files].map(([path, f]) => ({ '.tag': 'file', ...fileMeta(path, f) })), cursor: 'c1', has_more: false });
      case '/2/files/upload': {
        const cur = dbx.files.get(arg.path);
        const mode = arg.mode;
        if ((mode === 'add' && cur) || (mode?.['.tag'] === 'update' && (!cur || cur.rev !== mode.update))) {
          return json({ error_summary: 'path/conflict/file/..' }, 409);
        }
        const f = { rev: (++dbx.rev).toString(16).padStart(9, '0'), data: req.postDataBuffer() ?? Buffer.alloc(0) };
        dbx.files.set(arg.path, f);
        return json(fileMeta(arg.path, f));
      }
      case '/2/files/download': {
        const f = dbx.files.get(arg.path);
        if (!f) return json({ error_summary: 'path/not_found/.' }, 409);
        return route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { ...dcors, 'Dropbox-API-Result': JSON.stringify(fileMeta(arg.path, f)) }, body: f.data });
      }
      case '/2/files/delete_v2':
        dbx.files.delete(JSON.parse(req.postData()).path);
        return json({ metadata: {} });
      case '/2/auth/token/revoke':
        dbx.revoked++;
        return route.fulfill({ status: 200, headers: dcors, body: '' });
    }
    problems.push(`richiesta Dropbox inattesa: ${req.url()}`);
    return json({ error_summary: 'other/' }, 400);
  }
  async function device(name) {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, serviceWorkers: 'block' });
    await c.addInitScript(() =>
      document.addEventListener('securitypolicyviolation', (e) => console.error('CSP-VIOLATION', e.violatedDirective, e.blockedURI)),
    );
    await c.route(/^https:\/\/(dropbox\.com|api\.dropboxapi\.com|content\.dropboxapi\.com)\//, dropboxRoute);
    const pg = await c.newPage();
    pg.on('console', (m) => { if (m.type() === 'error') problems.push(`(${name}) ${m.text()}`); });
    pg.on('pageerror', (e) => problems.push(`pageerror(${name}): ${e.message}`));
    return { c, pg };
  }
  const until = async (fn, what, ms = 10000) => {
    for (const t0 = Date.now(); !(await fn());) {
      if (Date.now() - t0 > ms) throw new Error(`timeout: ${what}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  async function connect(pg, c, checks = false) {
    await pg.goto(BASE + '#/impostazioni');
    await pg.waitForSelector('.dropbox');
    if (checks) {
      await pg.fill('.dropbox input', 'ABC 123');
      await pg.click('.dropbox button:has-text("Continua")');
      assert.match(await pg.textContent('.dropbox .form-error'), /App key non sembra valida/);
    }
    await pg.fill('.dropbox input', 'abc123def456ghi');
    await pg.click('.dropbox button:has-text("Continua")');
    const link = pg.locator('.dropbox a:has-text("Apri Dropbox")');
    await link.waitFor();
    const href = await link.getAttribute('href');
    if (checks) {
      const au = new URL(href);
      assert.equal(au.searchParams.get('client_id'), 'abc123def456ghi');
      assert.equal(au.searchParams.get('code_challenge_method'), 'S256');
      assert.equal(au.searchParams.get('token_access_type'), 'offline');
    }
    const [popup] = await Promise.all([c.waitForEvent('page'), link.click()]);
    await popup.waitForLoadState();
    assert.match(await popup.textContent('body'), /CODICE-DI-PROVA-123/);
    await popup.close();
    if (checks) {
      // iOS può ricaricare la PWA mentre si è su Dropbox: il challenge deve restare lo stesso.
      await pg.reload();
      await pg.waitForSelector('.dropbox a:has-text("Apri Dropbox")');
      assert.equal(await pg.getAttribute('.dropbox a:has-text("Apri Dropbox")', 'href'), href);
      await pg.screenshot({ path: `${SHOTS}/12-dropbox-codice.png`, fullPage: true });
    }
    await pg.fill('.dropbox .dbx-code input', '  CODICE-DI-PROVA-123 ');
    await pg.click('.dropbox button:has-text("Collega")');
    await pg.waitForSelector('.dropbox :text("Collegato")');
  }
  const month = today.slice(0, 7);
  const PASS = 'cavallo batteria graffetta corretta';

  // Dispositivo A: collega, prova la connessione, crea la passphrase.
  const A = await device('A');
  await connect(A.pg, A.c, true);
  await A.pg.click('.dropbox button:has-text("Prova la connessione")');
  await A.pg.waitForSelector('.dropbox [role=status]:has-text("Connessione riuscita")');
  assert.equal(dbx.files.size, 0, 'il file di prova viene cancellato');
  const passA = A.pg.locator('.dropbox input[type=password]');
  await passA.nth(0).fill(PASS);
  await passA.nth(1).fill(PASS + 'x');
  await A.pg.click('.dropbox button:has-text("Attiva la sincronizzazione")');
  assert.match(await A.pg.textContent('.dropbox .form-error'), /non coincidono/);
  await passA.nth(1).fill(PASS);
  await A.pg.click('.dropbox button:has-text("Attiva la sincronizzazione")');
  await A.pg.waitForSelector('.dropbox .sync-line:has-text("Ultima sincronizzazione")');
  assert.ok(dbx.files.has('/meta.json'));
  assert.doesNotMatch(dbx.files.get('/meta.json').data.toString(), /cavallo/, 'la passphrase non lascia il dispositivo');
  await A.pg.screenshot({ path: `${SHOTS}/13-sync-attiva.png`, fullPage: true });

  // A aggiunge una voce: la sincronizzazione automatica la carica, cifrata.
  await A.pg.goto(`${BASE}#/aggiungi/${today}/breakfast`);
  await A.pg.waitForSelector('.add');
  await A.pg.fill('.search', 'mela cruda');
  await A.pg.click('[data-src="ch"] .row:has-text("Mela, cruda")');
  await A.pg.waitForSelector('dialog.sheet[open]');
  await A.pg.fill('dialog .qty-input', '150');
  await A.pg.click('dialog button:has-text("Aggiungi")');
  await until(() => dbx.files.has(`/diary/${month}.enc`) && dbx.files.has('/foods.enc'), 'upload automatico di diario e alimenti');
  for (const [path, f] of dbx.files) assert.doesNotMatch(f.data.toString(), /Mela/, `${path} in chiaro`);

  // Dispositivo B: collega lo stesso Dropbox, passphrase sbagliata poi giusta, riceve i dati di A.
  const B = await device('B');
  await connect(B.pg, B.c);
  const passB = B.pg.locator('.dropbox input[type=password]');
  await passB.fill('passphrase sbagliata');
  await B.pg.click('.dropbox button:has-text("Sblocca e sincronizza")');
  await B.pg.waitForSelector('.dropbox .form-error:has-text("Passphrase errata")');
  await passB.fill(PASS);
  await B.pg.click('.dropbox button:has-text("Sblocca e sincronizza")');
  await B.pg.waitForSelector('.dropbox .sync-line:has-text("Ultima sincronizzazione")');
  await B.pg.goto(BASE + '#/');
  await B.pg.waitForSelector('.meal:has(h2:text("Colazione")) .row:has-text("Mela, cruda")');

  // B aggiunge una voce; A la riceve con "Sincronizza ora".
  await B.pg.goto(`${BASE}#/aggiungi/${today}/snack`);
  await B.pg.waitForSelector('.add');
  await B.pg.fill('.search', 'kiwi');
  await B.pg.click('[data-src="ch"] .row:has-text("Kiwi, crudo")');
  await B.pg.waitForSelector('dialog.sheet[open]');
  await B.pg.fill('dialog .qty-input', '100');
  await B.pg.click('dialog button:has-text("Aggiungi")');
  const revBefore = dbx.files.get(`/diary/${month}.enc`).rev;
  await until(() => dbx.files.get(`/diary/${month}.enc`).rev !== revBefore, 'upload automatico da B');
  await A.pg.goto(BASE + '#/impostazioni');
  // All'apertura l'app si sincronizza da sola: "Sincronizza ora" può trovare tutto già aggiornato.
  await A.pg.waitForSelector('.dropbox button:has-text("Sincronizza ora")');
  await A.pg.click('.dropbox button:has-text("Sincronizza ora")');
  await A.pg.waitForSelector('.dropbox p[role=status]:not(.sync-line):text-matches("Sincronizzat|non avviata")');
  assert.equal(await A.pg.locator('.dropbox .form-error:visible').count(), 0, 'nessun errore di sincronizzazione');
  await A.pg.goto(BASE + '#/');
  await A.pg.waitForSelector('.meal:has(h2:text("Spuntino")) .row:has-text("Kiwi, crudo")');
  await A.pg.screenshot({ path: `${SHOTS}/14-sync-ricevuto.png`, fullPage: true });

  // Scollega su A: token revocato, chiave dimenticata, dati locali intatti.
  await A.pg.goto(BASE + '#/impostazioni');
  await A.pg.click('.dropbox button:has-text("Scollega Dropbox")');
  await A.pg.click('dialog button:has-text("Scollega")');
  await A.pg.waitForSelector('.dropbox button:has-text("Continua")');
  assert.equal(dbx.revoked, 1, 'token revocato');
  assert.equal(await A.pg.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('macro-calories-track');
    r.onsuccess = () => { const g = r.result.transaction('kv').objectStore('kv').get('sync-key'); g.onsuccess = () => res(g.result === undefined); };
  })), true, 'chiave cancellata');
  await A.pg.goto(BASE + '#/');
  await A.pg.waitForSelector('.meal .row:has-text("Kiwi, crudo")');
  await A.c.close();
  await B.c.close();

  // Tema scuro (contesto nuovo = database vuoto: reimporta il backup)
  const dark = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark' });
  const dp = await dark.newPage();
  dp.on('pageerror', (e) => problems.push(`pageerror(dark): ${e.message}`));
  await dp.goto(BASE + '#/impostazioni');
  await dp.waitForSelector('.settings');
  await dp.setInputFiles('.settings input[type=file]', backupPath);
  await dp.click('dialog button:has-text("Unisci")');
  await dp.waitForSelector('#toast.show');
  await dp.goto(BASE + '#/');
  await dp.waitForSelector('.meal .row');
  await dp.screenshot({ path: `${SHOTS}/08-tema-scuro.png`, fullPage: true });
  await dp.click('a[data-tab="andamento"]');
  await dp.waitForSelector('.trends');
  await dp.screenshot({ path: `${SHOTS}/18-andamento-scuro.png`, fullPage: true });

  assert.deepEqual(problems, [], 'errori JavaScript o violazioni CSP');
  console.log('e2e: tutti i controlli superati');
} catch (e) {
  failed = true;
  console.error(e);
  if (problems.length) console.error('Problemi raccolti:', problems);
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
