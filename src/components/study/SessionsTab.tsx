'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { AlertCircle, Check, Pause, Pencil, Play, Square, Timer, Trash2, X } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Progress } from '@/components/ui/progress';
import { usePreferences } from '@/hooks/use-preferences';
import { useToast } from '@/hooks/use-toast';
import { ApiError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { dailyProgress, formatDuration, sumMinutes, todayKey, topicsOf, weeklyProgress } from '@/lib/study';
import type { StudyData } from '@/hooks/use-study-data';
import { useStudyTimer } from './useStudyTimer';

const OTHER = '__other';
const selectCls = 'pill-input disabled:cursor-not-allowed disabled:opacity-60';
const btnBase =
  'inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:pointer-events-none disabled:opacity-50';
const btnPrimary = cn(btnBase, 'bg-primary text-primary-foreground hover:bg-primary/90');
const btnGhost = cn(btnBase, 'border border-border/70 bg-background/70 text-foreground hover:bg-muted');

const pad = (n: number) => String(n).padStart(2, '0');
function clock(ms: number) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
}
const errMsg = (err: unknown, fallback: string) => (err instanceof ApiError || err instanceof Error ? err.message : fallback);

interface Pick {
  choice: string; // subject id, OTHER or ''
  other: string;
  topicId: string;
}

function SubjectPicker({
  data,
  value,
  onChange,
  disabled,
  idPrefix,
}: {
  data: StudyData;
  value: Pick;
  onChange: (v: Pick) => void;
  disabled?: boolean;
  idPrefix: string;
}) {
  const noSubjects = data.subjects.length === 0;
  const showOther = noSubjects || value.choice === OTHER;
  const topics = value.choice && value.choice !== OTHER ? topicsOf(data.topics, value.choice) : [];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-subject`} className="text-xs font-medium text-muted-foreground">
          Subject
        </label>
        {!noSubjects && (
          <select
            id={`${idPrefix}-subject`}
            className={selectCls}
            disabled={disabled}
            value={value.choice}
            onChange={(e) => onChange({ choice: e.target.value, other: value.other, topicId: '' })}
          >
            <option value="">Choose a subject</option>
            {data.subjects.map((s) => (
              <option key={s._id} value={s._id}>
                {s.name}
              </option>
            ))}
            <option value={OTHER}>Other...</option>
          </select>
        )}
        {showOther && (
          <input
            id={noSubjects ? `${idPrefix}-subject` : `${idPrefix}-other`}
            className={selectCls}
            disabled={disabled}
            maxLength={100}
            value={value.other}
            placeholder="Type a subject name"
            autoComplete="off"
            aria-label="New subject name"
            onChange={(e) => onChange({ choice: noSubjects ? OTHER : value.choice, other: e.target.value, topicId: '' })}
          />
        )}
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-topic`} className="text-xs font-medium text-muted-foreground">
          Topic (optional)
        </label>
        <select
          id={`${idPrefix}-topic`}
          className={selectCls}
          disabled={disabled || topics.length === 0}
          value={value.topicId}
          onChange={(e) => onChange({ ...value, topicId: e.target.value })}
        >
          <option value="">{topics.length === 0 ? 'No topics' : 'No specific topic'}</option>
          {topics.map((t) => (
            <option key={t._id} value={t._id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Resolve a picker value to the fields stored on a session, or null when no subject is chosen. */
function resolvePick(data: StudyData, p: Pick) {
  if (p.choice && p.choice !== OTHER) {
    const s = data.subjects.find((x) => x._id === p.choice);
    if (!s) return null;
    return { subject: s.name, subjectId: s._id as string | null, topicId: (p.topicId || null) as string | null };
  }
  const name = p.other.trim();
  if (!name) return null;
  return { subject: name, subjectId: null as string | null, topicId: null as string | null };
}

export function SessionsTab({ data }: { data: StudyData }) {
  const { toast } = useToast();
  const { preferences } = usePreferences();
  const timer = useStudyTimer();
  const active = timer.status !== 'idle';

  const [pick, setPick] = useState<Pick>({ choice: '', other: '', topicId: '' });
  const [timerNotes, setTimerNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Mirror a restored timer into the picker.
  // Wait for the subjects to load first, otherwise a known subject looks like "Other...".
  const mirrored = useRef(false);
  useEffect(() => {
    if (mirrored.current || !timer.ready || data.isLoading) return;
    mirrored.current = true;
    if (timer.status === 'idle') return;
    const s = timer.state;
    const known = s.subjectId && data.subjects.some((x) => x._id === s.subjectId);
    setPick(known ? { choice: s.subjectId as string, other: '', topicId: s.topicId ?? '' } : { choice: OTHER, other: s.subject, topicId: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timer.ready, data.isLoading]);

  const daily = dailyProgress(data.sessions, preferences.targets.studyMinutes);
  const weekly = weeklyProgress(data.sessions, preferences.targets.studyWeeklyHours);

  const startTimer = () => {
    const r = resolvePick(data, pick);
    if (!r) return;
    timer.start(r);
  };

  const stopAndSave = async () => {
    if (savingRef.current) return;
    if (data.isLoading) {
      toast({ title: 'Still loading', description: 'Wait a moment for your subjects to load, then save.' });
      return;
    }
    const snap = timer.snapshot();
    const minutes = Math.round(snap.focusedMs / 60000);
    if (minutes < 1) {
      toast({ title: 'Too short to save', description: 'Sessions under 1 minute of focus are not saved.' });
      if (window.confirm('Less than a minute focused. Discard this session? (Cancel keeps the timer.)')) {
        timer.reset();
        setTimerNotes('');
      }
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      // The subject/topic may have been deleted since the timer started; the API rejects unknown ids.
      const subjectOk = !!snap.subjectId && data.subjects.some((s) => s._id === snap.subjectId);
      const topicOk = subjectOk && !!snap.topicId && data.topics.some((t) => t._id === snap.topicId);
      const saved = Math.min(1440, minutes);
      await data.addSession({
        date: snap.startDay || todayKey(),
        subject: snap.subject.slice(0, 100),
        subjectId: subjectOk ? snap.subjectId : null,
        topicId: topicOk ? snap.topicId : null,
        minutes: saved,
        pausedMinutes: Math.min(1440, Math.round(snap.pausedMs / 60000)),
        source: 'timer',
        notes: timerNotes.trim() || undefined,
      });
      toast(
        minutes > saved
          ? { title: `Saved ${formatDuration(saved)} of ${snap.subject}`, description: 'A single session can hold at most 24 hours, so the rest was not saved.' }
          : { title: `Saved ${formatDuration(minutes)} of ${snap.subject}` },
      );
      timer.reset();
      setTimerNotes('');
    } catch (err) {
      toast({ variant: 'destructive', title: 'Could not save session', description: errMsg(err, 'Your timer is still running, try again.') });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const discard = () => {
    if (!window.confirm('Discard this session? The focused time will not be saved.')) return;
    timer.reset();
    setTimerNotes('');
  };

  // ------------------------------------------------------------ manual form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [mPick, setMPick] = useState<Pick>({ choice: '', other: '', topicId: '' });
  const [mMinutes, setMMinutes] = useState('');
  const [mDate, setMDate] = useState(todayKey());
  const [mNotes, setMNotes] = useState('');
  const [mSaving, setMSaving] = useState(false);

  const resetForm = () => {
    setEditingId(null);
    setMPick({ choice: '', other: '', topicId: '' });
    setMMinutes('');
    setMDate(todayKey());
    setMNotes('');
  };

  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = resolvePick(data, mPick);
    const mins = parseInt(mMinutes, 10);
    if (!r || isNaN(mins) || mins < 1 || mins > 1440 || !mDate || mDate > todayKey()) {
      toast({ variant: 'destructive', title: 'Check the form', description: 'Choose a subject, minutes between 1 and 1440, and a date that is not in the future.' });
      return;
    }
    setMSaving(true);
    try {
      if (editingId) {
        await data.updateSession(editingId, { date: mDate, ...r, minutes: mins, notes: mNotes.trim() });
        toast({ title: 'Session updated' });
      } else {
        await data.addSession({ date: mDate, ...r, minutes: mins, notes: mNotes.trim() || undefined, source: 'manual' });
        toast({ title: 'Session logged' });
      }
      resetForm();
    } catch (err) {
      toast({ variant: 'destructive', title: 'Failed to save session', description: errMsg(err, 'Please try again.') });
    } finally {
      setMSaving(false);
    }
  };

  const startEdit = (s: StudyData['sessions'][number]) => {
    const known = s.subjectId && data.subjects.some((x) => x._id === s.subjectId);
    setEditingId(s._id);
    setMPick(known ? { choice: s.subjectId as string, other: '', topicId: s.topicId ?? '' } : { choice: OTHER, other: s.subject, topicId: '' });
    setMMinutes(String(s.minutes));
    setMDate(s.date);
    setMNotes(s.notes ?? '');
    document.getElementById('manual-log')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const remove = async (s: StudyData['sessions'][number]) => {
    if (!window.confirm(`Delete this ${formatDuration(s.minutes)} ${s.subject} session?`)) return;
    try {
      await data.deleteSession(s._id);
      if (editingId === s._id) resetForm();
      toast({ title: 'Session deleted' });
    } catch (err) {
      toast({ variant: 'destructive', title: 'Failed to delete', description: errMsg(err, 'Please try again.') });
    }
  };

  // ------------------------------------------------------------ history
  const [filter, setFilter] = useState('');
  const [dayLimit, setDayLimit] = useState(30);
  const topicName = useMemo(() => new Map(data.topics.map((t) => [t._id, t.name])), [data.topics]);
  const filterNames = useMemo(() => [...new Set(data.sessions.map((s) => s.subject))].sort((a, b) => a.localeCompare(b)), [data.sessions]);

  const days = useMemo(() => {
    const groups = new Map<string, typeof data.sessions>();
    for (const s of data.sessions) {
      if (filter && s.subject !== filter) continue;
      const list = groups.get(s.date);
      if (list) list.push(s);
      else groups.set(s.date, [s]);
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [data.sessions, filter]);

  const caption = `Focused ${formatDuration(timer.focusedMs / 60000)}${
    timer.pausedMs >= 1000 || timer.status === 'paused' ? ` · paused ${formatDuration(timer.pausedMs / 60000)}` : ''
  }`;
  const canStart = !!resolvePick(data, pick);

  return (
    <div className="space-y-4">
      {/* Targets */}
      <section className="today-card !p-4" aria-label="Study targets">
        <div className="grid gap-4 sm:grid-cols-2">
          <TargetBar label="Today" value={formatDuration(daily.minutes)} target={formatDuration(daily.targetMinutes)} pct={daily.completedPct} loading={data.isLoading} />
          <TargetBar
            label="This week"
            value={formatDuration(weekly.minutes)}
            target={`${weekly.targetHours}h`}
            pct={weekly.completedPct}
            loading={data.isLoading}
          />
        </div>
      </section>

      {/* Timer */}
      <section className="today-card" aria-label="Focus timer">
        <h2 className="today-card-title">
          <Timer className="h-4 w-4 text-primary" aria-hidden="true" /> Focus timer
        </h2>
        <div className="mt-4 space-y-4">
          <SubjectPicker data={data} value={pick} onChange={setPick} disabled={active} idPrefix="timer" />
          <div className="flex flex-col items-center gap-1 py-2">
            <div className="flex items-center gap-2">
              {timer.status === 'running' && (
                <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-primary" />
                </span>
              )}
              <span
                role="timer"
                aria-live="off"
                className={cn('font-mono text-5xl font-semibold tabular-nums tracking-tight sm:text-6xl', timer.status === 'paused' && 'text-muted-foreground')}
              >
                {clock(timer.focusedMs)}
              </span>
            </div>
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {active ? caption : 'Only focused time is counted.'}
            </p>
          </div>
          {active && (
            <input
              className="pill-input"
              value={timerNotes}
              maxLength={1000}
              placeholder="Notes (optional)"
              aria-label="Session notes"
              onChange={(e) => setTimerNotes(e.target.value)}
            />
          )}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {timer.status === 'idle' && (
              <button type="button" className={btnPrimary} disabled={!canStart || !timer.ready} onClick={startTimer}>
                <Play className="h-4 w-4" aria-hidden="true" /> Start
              </button>
            )}
            {timer.status === 'running' && (
              <button type="button" className={btnGhost} onClick={timer.pause}>
                <Pause className="h-4 w-4" aria-hidden="true" /> Pause
              </button>
            )}
            {timer.status === 'paused' && (
              <button type="button" className={btnPrimary} onClick={timer.resume}>
                <Play className="h-4 w-4" aria-hidden="true" /> Resume
              </button>
            )}
            {active && (
              <>
                <button type="button" className={btnPrimary} disabled={saving} onClick={stopAndSave}>
                  <Square className="h-4 w-4" aria-hidden="true" /> {saving ? 'Saving...' : 'Stop & save'}
                </button>
                <button type="button" className={btnGhost} disabled={saving} onClick={discard}>
                  <X className="h-4 w-4" aria-hidden="true" /> Discard
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Manual log */}
      <section id="manual-log" className="today-card" aria-label={editingId ? 'Edit session' : 'Log a session'}>
        <h2 className="today-card-title">
          <Pencil className="h-4 w-4 text-primary" aria-hidden="true" /> {editingId ? 'Edit session' : 'Log a session'}
        </h2>
        <form onSubmit={submitManual} className="mt-4 space-y-3">
          <SubjectPicker data={data} value={mPick} onChange={setMPick} idPrefix="manual" />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="manual-minutes" className="text-xs font-medium text-muted-foreground">
                Minutes
              </label>
              <input
                id="manual-minutes"
                className="pill-input"
                type="number"
                inputMode="numeric"
                min={1}
                max={1440}
                value={mMinutes}
                placeholder="e.g. 45"
                onChange={(e) => setMMinutes(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="manual-date" className="text-xs font-medium text-muted-foreground">
                Date
              </label>
              <input id="manual-date" className="pill-input" type="date" max={todayKey()} value={mDate} onChange={(e) => setMDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="manual-notes" className="text-xs font-medium text-muted-foreground">
              Notes (optional)
            </label>
            <textarea
              id="manual-notes"
              rows={2}
              maxLength={1000}
              value={mNotes}
              placeholder="What did you cover?"
              onChange={(e) => setMNotes(e.target.value)}
              className="w-full rounded-2xl border border-border/70 bg-background/70 px-4 py-2 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/40"
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" className={btnPrimary} disabled={mSaving}>
              <Check className="h-4 w-4" aria-hidden="true" /> {mSaving ? 'Saving...' : editingId ? 'Save changes' : 'Log session'}
            </button>
            {editingId && (
              <button type="button" className={btnGhost} onClick={resetForm}>
                <X className="h-4 w-4" aria-hidden="true" /> Cancel
              </button>
            )}
          </div>
        </form>
      </section>

      {/* History */}
      <section className="today-card" aria-label="Session history">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="today-card-title">History</h2>
          {data.sessions.length > 0 && (
            <select
              className="pill-input !w-auto max-w-[12rem]"
              aria-label="Filter by subject"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setDayLimit(30);
              }}
            >
              <option value="">All subjects</option>
              {filterNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="mt-4">
          {data.error ? (
            <div role="alert" className="flex flex-col items-center gap-2 rounded-2xl border border-destructive/40 p-5 text-center">
              <AlertCircle className="h-5 w-5 text-destructive" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">{data.error}</p>
              <button type="button" className={btnGhost} onClick={data.reload}>
                Retry
              </button>
            </div>
          ) : data.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-14 w-full rounded-2xl" />
              <Skeleton className="h-14 w-full rounded-2xl" />
              <Skeleton className="h-14 w-full rounded-2xl" />
            </div>
          ) : days.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {data.sessions.length === 0 ? 'No sessions yet. Start the timer or log one above.' : 'No sessions for this subject.'}
            </p>
          ) : (
            <div className="space-y-5">
              {days.slice(0, dayLimit).map(([date, list]) => (
                <div key={date}>
                  <div className="mb-1.5 flex items-baseline justify-between px-1">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{format(parseISO(date), 'EEE, d MMM yyyy')}</h3>
                    <span className="text-xs font-medium text-muted-foreground">{formatDuration(sumMinutes(list))}</span>
                  </div>
                  <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">
                    {list.map((s) => (
                      <li key={s._id} className="flex items-start justify-between gap-2 bg-background/40 p-3 transition-colors hover:bg-muted/40">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">
                            {s.subject}
                            {s.topicId && topicName.get(s.topicId) && <span className="font-normal text-muted-foreground"> &middot; {topicName.get(s.topicId)}</span>}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {formatDuration(s.minutes)} focused
                            {(s.pausedMinutes ?? 0) > 0 && <> &middot; paused {formatDuration(s.pausedMinutes as number)}</>} &middot; {s.source === 'timer' ? 'timer' : 'manual'}
                          </p>
                          {s.notes && <p className="mt-1 break-words text-xs text-muted-foreground">{s.notes}</p>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button type="button" className="round-btn" aria-label={`Edit ${s.subject} session`} onClick={() => startEdit(s)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" className="round-btn hover:!bg-destructive hover:!text-destructive-foreground" aria-label={`Delete ${s.subject} session`} onClick={() => remove(s)}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {days.length > dayLimit && (
                <div className="flex justify-center">
                  <button type="button" className={btnGhost} onClick={() => setDayLimit((n) => n + 30)}>
                    Show more
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function TargetBar({ label, value, target, pct, loading }: { label: string; value: string; target: string; pct: number; loading: boolean }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold">{label}</span>
        <span className="text-xs text-muted-foreground">{loading ? 'Loading...' : `${value} of ${target} · ${pct}%`}</span>
      </div>
      {loading ? <Skeleton className="h-2 w-full rounded-full" /> : <Progress value={pct} className="h-2" aria-label={`${label} study target`} />}
    </div>
  );
}
