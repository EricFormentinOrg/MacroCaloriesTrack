// Obiettivo valido in un giorno. L'obiettivo in corso sta nel profilo; quando cambia, quello precedente viene
// salvato con la data del cambio, così i giorni passati continuano a confrontarsi con l'obiettivo di allora.
// Modulo puro.
import { clean } from './model.js';
import type { GoalSettings, PastGoal, Profile, Weight } from './model.js';
import { computePlan } from './nutrition.js';
import type { Plan } from './nutrition.js';
import { stableStringify } from './merge.js';
import { weightAt } from './stats.js';

export function goalOf(p: GoalSettings): GoalSettings {
  return clean({
    activity: p.activity,
    goal: p.goal,
    rateKgWeek: p.rateKgWeek,
    proteinPerKg: p.proteinPerKg,
    fatPct: p.fatPct,
    manual: p.manual,
    manualTargets: p.manualTargets ? { ...p.manualTargets } : undefined,
  });
}

/** Ciò che determina calorie e macro: con gli obiettivi a mano il resto non conta. */
const effective = (p: GoalSettings): unknown =>
  p.manual && p.manualTargets ? p.manualTargets : clean({ ...goalOf(p), manualTargets: undefined });

export const sameGoal = (a: GoalSettings, b: GoalSettings): boolean => stableStringify(effective(a)) === stableStringify(effective(b));

/**
 * Record da salvare quando il profilo passa da `prev` a `next` nel giorno `date`: l'obiettivo valido fino al
 * giorno prima. Niente se l'obiettivo non cambia, se è il primo profilo o se oggi è già cambiato: in quel caso
 * il record di oggi contiene già l'obiettivo valido fino a ieri.
 */
export function closedGoal(prev: Profile | undefined, next: GoalSettings, date: string, existing: ReadonlyArray<PastGoal>, now: number): PastGoal | undefined {
  if (!prev || sameGoal(prev, next) || existing.some((g) => g.date === date && !g.deleted)) return undefined;
  return { id: date, date, updatedAt: now, ...goalOf(prev) };
}

/** Profilo con l'obiettivo valido in quel giorno: sesso, nascita e altezza sono sempre quelli attuali. */
export function profileOn(profile: Profile, past: ReadonlyArray<PastGoal>, date: string): Profile {
  let found: PastGoal | undefined;
  for (const g of past) if (!g.deleted && g.date > date && (!found || g.date < found.date)) found = g;
  if (!found) return profile;
  // clean: senza obiettivi a mano allora, quelli attuali non devono restare.
  return clean({ ...profile, manualTargets: undefined, ...goalOf(found) });
}

/** Piano di un giorno, con il peso e l'obiettivo di allora. `weights` in ordine di data. */
export function planOn(profile: Profile | undefined, past: ReadonlyArray<PastGoal>, weights: ReadonlyArray<Weight>, date: string): Plan | undefined {
  const w = weightAt(weights, date);
  return profile && w ? computePlan(profileOn(profile, past, date), w.kg, date) : undefined;
}
