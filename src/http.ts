// fetch con un tempo massimo che vale fino all'ultimo byte. Con il solo timer sugli header, un server che
// risponde e poi non manda il corpo lascerebbe la richiesta appesa per sempre (e con lei la sincronizzazione).

export class TimeoutError extends Error {
  constructor() {
    super('Tempo massimo superato');
  }
}

/** Stati per cui il costruttore di Response non accetta un corpo. */
const NO_BODY = new Set([204, 205, 304]);

/**
 * Come fetch, ma la risposta arriva già scaricata per intero: json(), text() e arrayBuffer() non attendono la rete.
 * Lancia TimeoutError oltre `timeoutMs`, altrimenti l'errore originale di fetch.
 */
export async function fetchWithin(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    ctl.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    const body = await res.arrayBuffer();
    return new Response(NO_BODY.has(res.status) ? null : body, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (e) {
    throw expired ? new TimeoutError() : e;
  } finally {
    clearTimeout(timer);
  }
}
