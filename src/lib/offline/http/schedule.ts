// Port of backend/src/modules/study/study-schedule.ts (computeRevision) and the PATCH/revise rules of study.service.ts,
// so offline topic edits produce the same fields the server will compute on replay.
export type Mastery = 'not_started' | 'learning' | 'needs_revision' | 'mastered';
export type Rating = 'again' | 'good' | 'easy';

export const REVISION_INTERVALS = [1, 3, 7, 14, 30, 60, 120];
export const MAX_STAGE = 7;
export const MAX_REVISION_LOG = 200;

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function computeRevision(stage: number, date: string, rating: Rating) {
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
  return { revisionStage: newStage, mastery, lastRevised: date, nextRevision: addDays(date, interval) };
}

type Doc = Record<string, any>;

/** Mirrors StudyService.updateTopic. Returns the updated topic (does not mutate the input). */
export function applyTopicPatch(topic: Doc, dto: Doc): Doc {
  const t: Doc = { ...topic };
  const today: string = dto.today ?? todayUtc();
  if (dto.name !== undefined) {
    const name = String(dto.name).trim();
    if (name) t.name = name;
  }
  if (dto.notes !== undefined) t.notes = dto.notes ?? '';
  if (dto.mastery !== undefined) {
    t.mastery = dto.mastery;
    if (dto.mastery === 'needs_revision' && (!t.nextRevision || t.nextRevision > today)) t.nextRevision = today;
  }
  if (dto.completed !== undefined) {
    const became = dto.completed && !t.completed;
    t.completed = dto.completed;
    if (became && !t.nextRevision) {
      if (t.mastery === 'not_started') t.mastery = 'learning';
      t.revisionStage = 0;
      t.nextRevision = addDays(today, 1);
    }
  }
  return t;
}

/** Mirrors StudyService.reviseTopic. */
export function applyRevise(topic: Doc, dto: { date: string; rating: Rating }): Doc {
  const r = computeRevision(topic.revisionStage ?? 0, dto.date, dto.rating);
  return {
    ...topic,
    ...r,
    revisionLog: [...(topic.revisionLog ?? []), dto.date].slice(-MAX_REVISION_LOG),
    completed: true,
  };
}
