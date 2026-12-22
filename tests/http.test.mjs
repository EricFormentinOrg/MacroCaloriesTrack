import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { TimeoutError, fetchWithin } from '../dist/js/http.js';

let server;
let base;
before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/ok') return res.writeHead(200, { 'Content-Type': 'application/json', 'X-Meta': 'abc' }).end('{"a":1}');
    if (req.url === '/errore') return res.writeHead(409).end('conflitto');
    if (req.url === '/vuota') return res.writeHead(204).end();
    if (req.url === '/muta') return undefined; // nemmeno gli header
    // Header e primo pezzo del corpo, poi più niente.
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.write('{"a":');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

test('risposta completa: stato, header e corpo restano leggibili', async () => {
  const r = await fetchWithin(`${base}/ok`, {}, 2000);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('X-Meta'), 'abc');
  assert.deepEqual(await r.json(), { a: 1 });
  const e = await fetchWithin(`${base}/errore`, {}, 2000);
  assert.equal(e.ok, false);
  assert.equal(await e.text(), 'conflitto');
  assert.equal((await fetchWithin(`${base}/vuota`, {}, 2000)).status, 204);
});

test('il tempo massimo vale anche per il corpo, non solo per gli header', async () => {
  const t = Date.now();
  await assert.rejects(fetchWithin(`${base}/muta`, {}, 150), TimeoutError);
  await assert.rejects(fetchWithin(`${base}/a-meta`, {}, 150), TimeoutError);
  assert.ok(Date.now() - t < 2000);
});

test('errore di rete: resta distinto dal tempo scaduto', async () => {
  await assert.rejects(fetchWithin('http://127.0.0.1:1/', {}, 2000), (e) => !(e instanceof TimeoutError));
});
