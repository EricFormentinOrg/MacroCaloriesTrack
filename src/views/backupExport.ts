// Esportazione del backup, usata da Impostazioni e dal promemoria mensile nel diario.
import { buildBackup } from '../backup.js';
import { plainDate, toISODate, todayISO } from '../dates.js';
import { refresh } from '../nav.js';
import * as repo from '../repo.js';
import { h, toast } from '../ui.js';

const isAppleMobile = (): boolean =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

/**
 * Su iPhone il foglio di condivisione permette di salvare in File o Dropbox; altrove, download classico.
 * Restituisce false se l'utente chiude il foglio senza salvare.
 */
export async function saveFile(name: string, mime: string, content: string): Promise<boolean> {
  const file = new File([content], name, { type: mime });
  if (isAppleMobile() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/** Esporta il backup JSON e ne segna la data; false se l'utente ha annullato. */
export async function exportBackup(): Promise<boolean> {
  const data = await repo.exportAll();
  const saved = await saveFile(`macro-backup-${todayISO()}.json`, 'application/json', JSON.stringify(buildBackup(data)));
  if (saved) await repo.markBackupExported();
  return saved;
}

/** Data dell'ultimo backup da questo dispositivo, per i testi. */
export async function lastBackupText(): Promise<string> {
  const { lastExport } = await repo.backupMarks();
  return lastExport === undefined
    ? 'Da questo dispositivo non risulta nessun backup.'
    : `Ultimo backup da questo dispositivo: ${plainDate(toISODate(new Date(lastExport)))}.`;
}

/** Promemoria mensile, o undefined se non è il momento. */
export async function backupNotice(): Promise<HTMLElement | undefined> {
  if (!(await repo.backupDue(todayISO()))) return undefined;
  const save = h('button', {
    type: 'button',
    class: 'btn btn-secondary',
    onClick: async () => {
      save.disabled = true;
      try {
        if (!(await exportBackup())) return;
        toast('Backup esportato');
        refresh();
      } finally {
        save.disabled = false;
      }
    },
  }, 'Esporta backup');
  return h('section', { class: 'warn backup-notice', 'aria-label': 'Promemoria di backup' },
    h('p', null, await lastBackupText(), ' Un file al mese ti salva i dati se perdi il telefono o la passphrase di Dropbox.'),
    h('div', { class: 'backup-actions' },
      save,
      h('button', {
        type: 'button',
        class: 'btn btn-quiet',
        onClick: async () => {
          await repo.snoozeBackup();
          toast('Te lo ricordo tra una settimana');
          refresh();
        },
      }, 'Più tardi'),
    ),
  );
}
