// Shared types and pure calculations for the Study dashboard.
// Every number on screen is derived from stored data through the functions below,
// so the same session or topic always produces the same percentage everywhere.

import { addDays as dfAddDays, format, parseISO } from 'date-fns';

export type Mastery = 'not_started' | 'learning' | 'needs_revision' | 'mastered';
export type Rating = 'again' | 'good' | 'easy';

export interface StudySubject {
  _id: string;
  name: string;
  /** Total hours planned for the whole syllabus. 0 means "not planned yet". */
  plannedHours: number;
  /** Weekly focus target for this subject in hours. 0 means unset. */
  weeklyTargetHours: number;
}

export interface StudyTopic {
  _id: string;
  subjectId: string;
  name: string;
  /** Syllabus progress: has this topic/chapter been covered? */
  completed: boolean;
  /** Mastery level: how well it is known. Independent of `completed`. */
  mastery: Mastery;
  revisionStage: number;
  /** YYYY-MM-DD of the next scheduled revision, or null when none is scheduled. */
  nextRevision: string | null;
  lastRevised: string | null;
  /** Dates (YYYY-MM-DD) on which the topic was revised. */
  revisionLog: string[];
  notes?: string;
}

export interface StudySessionDoc {
  _id: string;
  date: string;
  /** Subject name as typed or chosen. Kept for sessions logged before subjects existed. */
  subject: string;
  subjectId?: string | null;
  topicId?: string | null;
  /** Focused minutes only. Paused time is never included. */
  minutes: number;
  pausedMinutes?: number;
  notes?: string;
  source?: 'timer' | 'manual';
  createdAt?: string;
}

export interface StudyExam {
  _id: string;
  title: string;
  date: string;
  subjectId?: string | null;
  type: 'exam' | 'deadline';
}

export const MASTERY_LABEL: Record<Mastery, string> = {
  not_started: 'Not started',
  learning: 'Learning',
  needs_revision: 'Needs revision',
  mastered: 'Mastered',
};
export const MASTERY_ORDER: Mastery[] = ['not_started', 'learning', 'needs_revision', 'mastered'];

// ---------------------------------------------------------------- dates

export const DATE_FMT = 'yyyy-MM-dd';
export const todayKey = () => format(new Date(), DATE_FMT);
export const addDaysKey = (date: string, n: number) => format(dfAddDays(parseISO(date), n), DATE_FMT);

/** Monday..Sunday range of the week containing `date`. */
export function weekRange(date: string) {
  const d = parseISO(date);
  const offset = (d.getDay() + 6) % 7; // Monday = 0
  const start = format(dfAddDays(d, -offset), DATE_FMT);
  return { start, end: addDaysKey(start, 6) };
}

export const inRange = (date: string, start: string, end: string) => date >= start && date <= end;

// ---------------------------------------------------------------- basics

/** Whole-number percentage, safe for zero totals and never above 100 or below 0. */
export function pct(done: number, total: number) {
  if (!Number.isFinite(done) || !Number.isFinite(total) || total <= 0 || done <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

export const hoursOf = (minutes: number) => minutes / 60;

export function formatDuration(minutes: number) {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  return r === 0 ? `${h}h` : `${h}h ${r}m`;
}

/** Hours with at most one decimal, e.g. 12.5 or 8. */
export const formatHours = (hours: number) => `${Math.round(hours * 10) / 10}`;

const norm = (s: string) => s.trim().toLowerCase();

/** A session belongs to a subject by id, or by name for sessions logged before ids existed. */
export function sessionBelongsTo(session: StudySessionDoc, subject: StudySubject) {
  if (session.subjectId) return session.subjectId === subject._id;
  return norm(session.subject) === norm(subject.name);
}

export const sumMinutes = (sessions: StudySessionDoc[]) => sessions.reduce((t, s) => t + (s.minutes > 0 ? s.minutes : 0), 0);

// ---------------------------------------------------------------- time progress

export interface TimeProgress {
  plannedHours: number;
  focusedHours: number;
  /** Focused hours counted towards the plan (never more than planned). */
  countedHours: number;
  remainingHours: number;
  completedPct: number;
  remainingPct: number;
  /** False when no planned hours are set, so the UI can ask for a plan instead of showing 0%. */
  hasPlan: boolean;
}

function timeProgressFor(plannedHours: number, focusedHours: number): TimeProgress {
  const hasPlan = plannedHours > 0;
  const countedHours = hasPlan ? Math.min(focusedHours, plannedHours) : 0;
  const completedPct = hasPlan ? pct(focusedHours, plannedHours) : 0;
  return {
    plannedHours,
    focusedHours,
    countedHours,
    remainingHours: hasPlan ? Math.max(0, plannedHours - focusedHours) : 0,
    completedPct,
    remainingPct: hasPlan ? 100 - completedPct : 0,
    hasPlan,
  };
}

/** Time-based progress for one subject: focused hours / planned hours. */
export function subjectTimeProgress(subject: StudySubject, sessions: StudySessionDoc[]) {
  const focused = hoursOf(sumMinutes(sessions.filter((s) => sessionBelongsTo(s, subject))));
  return timeProgressFor(subject.plannedHours, focused);
}

/**
 * Overall time progress across every subject that has a plan. Each subject contributes at most
 * its own planned hours, so over-studying one subject cannot hide a gap in another.
 */
export function overallTimeProgress(subjects: StudySubject[], sessions: StudySessionDoc[]) {
  let planned = 0;
  let counted = 0;
  let focused = 0;
  for (const subject of subjects) {
    if (subject.plannedHours <= 0) continue;
    const p = subjectTimeProgress(subject, sessions);
    planned += p.plannedHours;
    counted += p.countedHours;
    focused += p.focusedHours;
  }
  const completedPct = pct(counted, planned);
  return {
    plannedHours: planned,
    focusedHours: focused,
    countedHours: counted,
    remainingHours: Math.max(0, planned - counted),
    completedPct,
    remainingPct: planned > 0 ? 100 - completedPct : 0,
    hasPlan: planned > 0,
  } satisfies TimeProgress;
}

// ---------------------------------------------------------------- syllabus progress

export function syllabusProgress(topics: StudyTopic[]) {
  const total = topics.length;
  const done = topics.filter((t) => t.completed).length;
  const completedPct = pct(done, total);
  return { total, done, remaining: total - done, completedPct, remainingPct: total > 0 ? 100 - completedPct : 0 };
}

export const topicsOf = (topics: StudyTopic[], subjectId: string) => topics.filter((t) => t.subjectId === subjectId);

// ---------------------------------------------------------------- daily / weekly

export function dailyProgress(sessions: StudySessionDoc[], targetMinutes: number, date = todayKey()) {
  const minutes = sumMinutes(sessions.filter((s) => s.date === date));
  return { minutes, targetMinutes, completedPct: pct(minutes, targetMinutes) };
}

export function weeklyProgress(sessions: StudySessionDoc[], targetHours: number, date = todayKey()) {
  const { start, end } = weekRange(date);
  const minutes = sumMinutes(sessions.filter((s) => inRange(s.date, start, end)));
  return { minutes, targetHours, completedPct: pct(minutes, targetHours * 60), start, end };
}

// ---------------------------------------------------------------- activity: heatmap + streaks

export function minutesByDate(sessions: StudySessionDoc[]) {
  const map = new Map<string, number>();
  for (const s of sessions) if (s.minutes > 0) map.set(s.date, (map.get(s.date) ?? 0) + s.minutes);
  return map;
}

/** 0 = nothing, 1..4 = darker as more focus time is logged relative to the daily target. */
export function heatLevel(minutes: number, dailyTargetMinutes: number): 0 | 1 | 2 | 3 | 4 {
  if (minutes <= 0) return 0;
  const target = dailyTargetMinutes > 0 ? dailyTargetMinutes : 60;
  const ratio = minutes / target;
  if (ratio < 0.25) return 1;
  if (ratio < 0.5) return 2;
  if (ratio < 1) return 3;
  return 4;
}

export function streaks(sessions: StudySessionDoc[], today = todayKey()) {
  const days = [...minutesByDate(sessions).keys()].sort();
  const set = new Set(days);

  let longest = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of days) {
    run = prev && addDaysKey(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }

  // The current streak survives until the end of today: it counts back from yesterday if today is empty.
  let cursor = set.has(today) ? today : addDaysKey(today, -1);
  let current = 0;
  while (set.has(cursor)) {
    current++;
    cursor = addDaysKey(cursor, -1);
  }
  return { current, longest };
}

// ---------------------------------------------------------------- revision + mastery

export function revisionGroups(topics: StudyTopic[], today = todayKey()) {
  const scheduled = topics.filter((t) => t.nextRevision);
  return {
    due: scheduled.filter((t) => (t.nextRevision as string) <= today).sort((a, b) => (a.nextRevision as string).localeCompare(b.nextRevision as string)),
    upcoming: scheduled.filter((t) => (t.nextRevision as string) > today).sort((a, b) => (a.nextRevision as string).localeCompare(b.nextRevision as string)),
    completed: topics.filter((t) => t.revisionLog.length > 0).sort((a, b) => (b.lastRevised ?? '').localeCompare(a.lastRevised ?? '')),
  };
}

export function masteryCounts(topics: StudyTopic[]) {
  const counts: Record<Mastery, number> = { not_started: 0, learning: 0, needs_revision: 0, mastered: 0 };
  for (const t of topics) counts[t.mastery] += 1;
  return counts;
}

/** Topics that need attention first: flagged for revision, or overdue for a scheduled revision. */
export function weakTopics(topics: StudyTopic[], today = todayKey()) {
  return topics.filter((t) => t.mastery === 'needs_revision' || (t.nextRevision !== null && t.nextRevision < today && t.mastery !== 'mastered'));
}

// ---------------------------------------------------------------- exams

export function upcomingExams(exams: StudyExam[], today = todayKey()) {
  return exams.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

export function daysUntil(date: string, today = todayKey()) {
  return Math.round((parseISO(date).getTime() - parseISO(today).getTime()) / 86400000);
}
