export type Mastery = 'not_started' | 'learning' | 'needs_revision' | 'mastered';
export type Rating = 'again' | 'good' | 'easy';

export const MASTERIES: Mastery[] = ['not_started', 'learning', 'needs_revision', 'mastered'];
export const RATINGS: Rating[] = ['again', 'good', 'easy'];
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Revision gaps in days, indexed by stage (stage 7 reuses the last gap). */
export const REVISION_INTERVALS = [1, 3, 7, 14, 30, 60, 120];
export const MAX_STAGE = 7;

export function isValidDate(date: string): boolean {
  if (!DATE_REGEX.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  // An impossible date such as 2027-13-40 parses to Invalid Date, whose toISOString() throws.
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}

/** Timezone-safe: pure UTC arithmetic on a YYYY-MM-DD string. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface RevisionResult {
  revisionStage: number;
  mastery: Mastery;
  lastRevised: string;
  nextRevision: string;
}

export function computeRevision(stage: number, date: string, rating: Rating): RevisionResult {
  let newStage: number;
  let mastery: Mastery;
  if (rating === 'again') {
    // "Again" restarts the schedule (the UI promises this): a forgotten topic must come back tomorrow, not in a month.
    newStage = 0;
    mastery = 'needs_revision';
  } else {
    newStage = Math.min(MAX_STAGE, stage + (rating === 'easy' ? 2 : 1));
    mastery = newStage >= 4 ? 'mastered' : 'learning';
  }
  const interval = REVISION_INTERVALS[Math.min(newStage, REVISION_INTERVALS.length - 1)];
  return {
    revisionStage: newStage,
    mastery,
    lastRevised: date,
    nextRevision: addDays(date, interval),
  };
}
