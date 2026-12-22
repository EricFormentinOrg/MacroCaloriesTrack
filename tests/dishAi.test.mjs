import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseCatalog } from '../dist/js/catalog.js';
import { DEFAULT_MODEL, FALLBACK_MODEL, GeminiError, TEXT_MAX, canTryNext, dishPlan, editedValues, geminiError, isAiProvider, isApiKey, matchCatalog, modelLabel, normalizeApiKey, parseDish, prompt, promptFor, requestBody, requestUrl, responseText, textPrompt, totalKcal } from '../dist/js/dishAi.js';

const photo = (hint = '') => ({ kind: 'photo', base64: 'QUJD', mimeType: 'image/jpeg', hint });

const geminiResponse = (text, extra = {}) => ({ candidates: [{ content: { parts: [{ text }], role: 'model' }, finishReason: 'STOP' }], usageMetadata: {}, ...extra });
const dish = {
  items: [
    { name: 'Spaghetti al pomodoro', search: 'pasta cotta', grams: 250, unit: 'g', confidence: 'media',
      per100: { kcal: 150, fat: 4, satFat: 0.7, carbs: 24, sugars: 3, fiber: 2, protein: 5, salt: 0.6 } },
    { name: 'Mela', search: 'mela cruda', grams: 150, unit: 'g', confidence: 'alta', per100: { kcal: 52, fat: 0.2, carbs: 12, protein: 0.3 } },
  ],
  notes: 'Olio non visibile, stimato.',
};

test('richiesta: URL senza chiave, immagine inline, JSON con schema', () => {
  const url = requestUrl(DEFAULT_MODEL);
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.doesNotMatch(url, /key=/, 'la chiave va nell’header, mai nell’URL');
  assert.throws(() => requestUrl('../../x'));
  const b = requestBody(photo('  porzione abbondante  '));
  assert.equal(b.contents[0].parts[1].inline_data.mime_type, 'image/jpeg');
  assert.equal(b.contents[0].parts[1].inline_data.data, 'QUJD');
  assert.equal(b.generationConfig.responseMimeType, 'application/json');
  assert.ok(b.generationConfig.responseJsonSchema.properties.items);
  assert.match(b.contents[0].parts[0].text, /Indicazioni dell’utente: porzione abbondante$/);
  assert.equal(requestBody(photo(), false).generationConfig.responseJsonSchema, undefined);
  assert.doesNotMatch(prompt(''), /Indicazioni/);
  assert.equal(prompt('x'.repeat(1000)).length < 1400, true, 'indicazioni limitate');
  assert.doesNotMatch(prompt('pasta\u0000\u202Eal\npomodoro'), /[\u0000\u202E\n]/, 'niente caratteri di controllo o invisibili');
  assert.equal(isApiKey('AIzaSyA-abcdefghijklmnopqrstuvwxyz0123'), true, 'chiave standard');
  assert.equal(isApiKey('AQ.Ab8RN6Lx9-fake_auth.key/with+other=chars_0123456789'), true, 'formato diverso: accettato, lo verifica Google');
  assert.equal(isApiKey('x'.repeat(300)), true);
  assert.equal(isApiKey('corta'), false);
  assert.equal(isApiKey('chiave con spazi 0123456789'), false);
  assert.equal(isApiKey('chiave-accentata-èèèèèèèèèèèèèè'), false, 'un header HTTP non la accetterebbe');
  assert.equal(normalizeApiKey(['  "AIzaSyA-abc', 'def"  '].join('\n')), 'AIzaSyA-abcdef', 'spazi, a capo e virgolette incollati per errore');
});

test('descrizione: solo testo, quantità dell’utente, lunghezza limitata', () => {
  const input = { kind: 'text', text: '  2 fette di pizza margherita\ne una birra media  ' };
  const b = requestBody(input);
  assert.equal(b.contents[0].parts.length, 1, 'nessuna immagine');
  const t = b.contents[0].parts[0].text;
  assert.equal(t, promptFor(input));
  assert.match(t, /L’utente descrive cosa ha mangiato/);
  assert.match(t, /usa quella scritta dall’utente/);
  assert.match(t, /Descrizione dell’utente: «2 fette di pizza margherita e una birra media»$/);
  assert.doesNotMatch(t, /Nella foto/);
  assert.ok(b.generationConfig.responseJsonSchema);
  assert.equal(TEXT_MAX, 1000);
  const long = textPrompt('a'.repeat(5000));
  assert.equal((long.match(/a{2,}/g) ?? []).reduce((n, m) => Math.max(n, m.length), 0), TEXT_MAX, 'descrizione tagliata');
  assert.match(promptFor(photo('x')), /Nella foto/);
});

test('risposta: testo, rifiuti e troncamenti', () => {
  assert.equal(responseText(geminiResponse('{"items":[]}')), '{"items":[]}');
  const withThought = { candidates: [{ content: { parts: [{ text: 'ragionamento', thought: true }, { text: '{"items":[]}' }] }, finishReason: 'STOP' }] };
  assert.equal(responseText(withThought), '{"items":[]}', 'le parti di ragionamento non entrano nel JSON');
  assert.throws(() => responseText({ promptFeedback: { blockReason: 'SAFETY' } }), /rifiutato/);
  assert.throws(() => responseText({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }), /rifiutato/);
  assert.throws(() => responseText({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"ite' }] } }] }), /troncata/);
  assert.throws(() => responseText({ promptFeedback: { blockReason: 'SAFETY' } }, 'text'), /rifiutato la descrizione/);
  assert.throws(() => responseText({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [] } }] }, 'text'), /meno alimenti/);
  assert.throws(() => responseText({ candidates: [] }), GeminiError);
  assert.throws(() => responseText('<html>'), GeminiError);
});

test('errori HTTP tradotti in istruzioni', () => {
  const body = (message) => JSON.stringify({ error: { code: 400, message, status: 'INVALID_ARGUMENT' } });
  assert.match(geminiError(400, body('API key not valid. Please pass a valid API key.')).message, /chiave Gemini non è valida/);
  const schema = geminiError(400, body('Invalid JSON payload received. Unknown name "responseJsonSchema"'));
  assert.equal(schema.retryWithoutSchema, true, 'schema rifiutato: si riprova senza');
  assert.equal(schema.tryOtherModel, false);
  assert.match(geminiError(429, '').message, /Limite/);
  assert.match(geminiError(403, '').message, /abilitala/);
  assert.match(geminiError(404, '').message, /Modello/);
  // Risposta vera del 26/11/2026 con i modelli Flash sovraccarichi.
  const busy = JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.', status: 'UNAVAILABLE' } });
  assert.match(geminiError(503, busy).message, /sovraccarico/);
  assert.match(geminiError(503, '<html>').message, /sovraccarico/);
  assert.match(geminiError(500, '').message, /non risponde/);
});

test('tentativi: ordine e passaggio al successivo solo per errori del servizio o del modello', () => {
  const body = (message) => JSON.stringify({ error: { code: 400, message, status: 'INVALID_ARGUMENT' } });
  assert.notEqual(FALLBACK_MODEL, DEFAULT_MODEL);
  const g = (model) => ({ provider: 'gemini', model });
  const or = { provider: 'openrouter', model: 'openrouter/free' };
  assert.deepEqual(dishPlan(DEFAULT_MODEL), [g(DEFAULT_MODEL), g(FALLBACK_MODEL)]);
  assert.deepEqual(dishPlan(FALLBACK_MODEL), [g(FALLBACK_MODEL)], 'già sul modello di riserva');
  assert.deepEqual(dishPlan(DEFAULT_MODEL, 'openrouter/free'), [g(DEFAULT_MODEL), g(FALLBACK_MODEL), or]);
  assert.deepEqual(dishPlan(undefined, 'openrouter/free'), [or], 'solo OpenRouter');
  assert.deepEqual(dishPlan(), []);
  assert.deepEqual(dishPlan(DEFAULT_MODEL, 'openrouter/free', 'gemini'), [g(DEFAULT_MODEL), g(FALLBACK_MODEL), or], 'Gemini per primo: predefinito');
  assert.deepEqual(dishPlan(DEFAULT_MODEL, 'openrouter/free', 'openrouter'), [or, g(DEFAULT_MODEL), g(FALLBACK_MODEL)], 'OpenRouter per primo');
  assert.deepEqual(dishPlan(DEFAULT_MODEL, undefined, 'openrouter'), [g(DEFAULT_MODEL), g(FALLBACK_MODEL)], 'senza chiave OpenRouter conta solo Gemini');
  assert.deepEqual(dishPlan(undefined, 'openrouter/free', 'gemini'), [or]);
  assert.equal(isAiProvider('openrouter'), true);
  assert.equal(isAiProvider('claude'), false);
  assert.equal(isAiProvider(undefined), false);
  for (const status of [404, 429, 500, 503, 504]) assert.equal(canTryNext(geminiError(status, '')), true, `stato ${status}`);
  assert.equal(canTryNext(new GeminiError('rete', { tryOtherModel: true })), true, 'rete o tempo scaduto');
  assert.equal(canTryNext(geminiError(400, body('API key not valid. Please pass a valid API key.'))), false, 'chiave sbagliata: nessun ripiego');
  assert.equal(canTryNext(geminiError(403, '')), false);
  assert.equal(canTryNext(new GeminiError('Sei offline')), false);
  assert.equal(canTryNext(new Error('x')), false);
  assert.equal(modelLabel(DEFAULT_MODEL), 'Gemini 3.8 Flash');
  assert.equal(modelLabel(FALLBACK_MODEL), 'Gemini 3.5 Flash-Lite');
  assert.equal(modelLabel('gemini-9-pro'), 'gemini-9-pro');
});

test('piatto: validazione rigorosa e voci scartate', () => {
  const d = parseDish(JSON.stringify(dish));
  assert.equal(d.items.length, 2);
  assert.equal(d.dropped, 0);
  assert.equal(d.items[0].qty, 250);
  assert.deepEqual(d.items[0].per100, dish.items[0].per100);
  assert.equal(d.notes, 'Olio non visibile, stimato.');
  assert.equal(totalKcal(d.items[0].per100, d.items[0].qty), 375);
  assert.equal(parseDish('```json\n{"items":[]}\n```').items.length, 0, 'blocco di codice tollerato');
  const bad = parseDish(JSON.stringify({ items: [
    dish.items[0],
    { ...dish.items[0], grams: -5 },
    { ...dish.items[0], per100: { kcal: 5000, fat: 1, carbs: 1, protein: 1 } },
    { ...dish.items[0], per100: { kcal: 100, fat: 1, carbs: 1 } },
    { ...dish.items[0], name: '' },
    'testo',
  ] }));
  assert.equal(bad.items.length, 1);
  assert.equal(bad.dropped, 5);
  const evil = parseDish(JSON.stringify({ items: [{ ...dish.items[0], name: 'Pasta\u0000<img src=x onerror=alert(1)>'.padEnd(300, 'x'), confidence: 'certissima', unit: 'litri', extra: 1 }] }));
  assert.equal(evil.items[0].name.length, 120);
  assert.equal(evil.items[0].confidence, 'media');
  assert.equal(evil.items[0].unit, 'g');
  assert.equal('extra' in evil.items[0], false);
  const incoherent = parseDish(JSON.stringify({ items: [{ ...dish.items[0], per100: { kcal: 50, fat: 20, carbs: 30, protein: 10 } }] }));
  assert.match(incoherent.items[0].warnings[0], /kcal/);
  assert.throws(() => parseDish('non è json'), /non leggibile/);
  assert.throws(() => parseDish('{"piatto":1}'), /non valida/);
});

test('abbinamento con la banca dati: il nome deve dire la stessa cosa', () => {
  const cat = parseCatalog(JSON.parse(readFileSync('public/data/alimenti-ch.json', 'utf8')));
  const match = (search, kcal) => matchCatalog(search, cat.items, { kcal, fat: 0, carbs: 0, protein: 0 });
  const is = (search, kcal, name) => assert.deepEqual([match(search, kcal)?.item.name, match(search, kcal)?.close], [name, true], search);
  is('mela cruda', 52, 'Mela, cruda');
  // Prima finivano su "Torta di carote", "Panettone", "Yogurt, al caffè", "Acqua di cocco" e "Salmone, affumicato".
  is('carote', 41, 'Carota, cruda');
  is('pane', 265, 'Pane (media)');
  is('yogurt', 61, 'Yogurt, naturale');
  is('acqua', 0, 'Acqua potabile (valori medi in Svizzera)');
  is('salmone', 206, "Salmone d'allevamento, filetto, al vapore (senza aggiunta di grassi o sale)");
  // Crudo o cotto: lo dice il nome cercato o, se manca, l'energia stimata.
  is('riso bollito', 130, 'Riso raffinato, bollito in acqua salata (sale non iodato)');
  is('riso', 130, 'Riso raffinato, bollito in acqua salata (sale non iodato)');
  is('riso', 350, 'Riso raffinato, secco');
  is('spaghetti cotti', 158, 'Pasta, cotta in acqua salata (sale non iodato)');
  is('olio extravergine di oliva', 884, "Olio d'oliva");
  assert.equal(match('zucchine cotte', 17).item.name.includes('cruda'), false, 'mai il crudo se è cotto');
  for (const s of ['lasagne alla bolognese', 'spaghetti al pomodoro', 'pizza', 'formaggio', 'insalata mista', 'yogurt greco', 'grana padano', 'con', 'cruda', '']) {
    assert.equal(match(s, 200), undefined, `${s || '(vuoto)'}: resta la stima`);
  }
  // Nome giusto ma energia lontana: proposto, non predefinito.
  assert.equal(match('frutta secca', 600).close, false);
  assert.equal(match('tonno', 198).close, false);
});

test('valori corretti nel foglio di revisione', () => {
  const ok = editedValues({ kcal: '266', fat: '10,4', satFat: '4,5', carbs: '33', sugars: '', fiber: '2', protein: '11', salt: '1,25' });
  assert.deepEqual(ok, { per100: { kcal: 266, fat: 10.4, satFat: 4.5, carbs: 33, fiber: 2, protein: 11, salt: 1.25 } }, 'virgola decimale, facoltativi vuoti omessi');
  assert.deepEqual(editedValues({ kcal: '52,5', fat: '0', carbs: '12', protein: '0,3' }), { per100: { kcal: 52.5, fat: 0, carbs: 12, protein: 0.3 } }, 'valori come scritti');
  assert.equal(editedValues({ kcal: '100', fat: '', carbs: '', protein: '3' }).error, 'Inserisci grassi e carboidrati.');
  assert.match(editedValues({ kcal: '1200', fat: '1', carbs: '1', protein: '1' }).error, /energia/);
  assert.match(editedValues({ kcal: '100', fat: '1', carbs: '101', protein: '1' }).error, /carboidrati/);
  assert.match(editedValues({ kcal: '100', fat: '-1', carbs: '1', protein: '1' }).error, /grassi/);
  assert.match(editedValues({ kcal: 'abc', fat: '1', carbs: '1', protein: '1' }).error, /Valore non valido per energia/);
});
