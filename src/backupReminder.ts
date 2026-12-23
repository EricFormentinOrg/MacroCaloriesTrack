// Promemoria mensile di backup. Modulo puro: decide solo se è il momento di mostrarlo.
import { addDays, toISODate } from './dates.js';

/** Giorni dall'ultimo backup (o dal primo uso dell'app su questo dispositivo) dopo cui compare il promemoria. */
export const REMIND_AFTER_DAYS = 30;
/** Giorni di pausa dopo "Più tardi". */
export const SNOOZE_DAYS = 7;

/** Date di questo dispositivo, in millisecondi: niente backup né sincronizzazione. */
export interface BackupMarks {
  lastExport?: number;
  snoozedAt?: number;
}

/** Giorno locale in cui scade un periodo di `days` giorni iniziato all'istante `at`. */
const dueOn = (at: number, days: number): string => addDays(toISODate(new Date(at)), days);

/** `since`: primo uso dell'app su questo dispositivo. `today`: data locale AAAA-MM-GG. */
export function isBackupDue(marks: BackupMarks, since: number, today: string): boolean {
  if (dueOn(marks.lastExport ?? since, REMIND_AFTER_DAYS) > today) return false;
  return marks.snoozedAt === undefined || dueOn(marks.snoozedAt, SNOOZE_DAYS) <= today;
}
