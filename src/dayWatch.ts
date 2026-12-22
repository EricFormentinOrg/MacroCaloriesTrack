// Cambio di giorno con l'app aperta: su iPhone una PWA resta in memoria tutta la notte e al mattino
// ripresenta la stessa schermata, con "Oggi" fermo a ieri.
import { todayISO } from './dates.js';

type DayListener = (today: string, before: string) => void;

const listeners = new Set<DayListener>();
let known = todayISO();

/** Avvisa quando la data locale cambia. Restituisce la funzione per smettere. */
export function onDayChange(fn: DayListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function check(): void {
  const today = todayISO();
  if (today === known) return;
  // Con un foglio aperto non si tocca niente: si riprova al controllo successivo.
  if (document.querySelector('dialog[open]')) return;
  const before = known;
  known = today;
  for (const fn of [...listeners]) fn(today, before);
}

/**
 * Controllo periodico invece di un timer fino a mezzanotte: regge a sospensione, cambio dell'ora e di fuso.
 * Al ritorno in primo piano il controllo è immediato.
 */
export function startDayWatch(): void {
  window.setInterval(check, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  window.addEventListener('pageshow', check);
}
