'use client';

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { addDays, differenceInCalendarDays, format, getDaysInMonth, parseISO } from 'date-fns';
import {
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flame,
  GraduationCap,
  HeartPulse,
  ListChecks,
  StickyNote,
  Trophy,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type Source = 'habits' | 'expenses' | 'notes' | 'tasks' | 'journal' | 'study' | 'health';
type DayLog = Partial<Record<Source, number>>;
type Filter = 'all' | Source;

const SOURCES: Source[] = ['habits', 'expenses', 'notes', 'tasks', 'journal', 'study', 'health'];

const SOURCE_META: Record<Source, { label: string; unit: string; icon: LucideIcon }> = {
  habits: { label: 'Habits', unit: 'habits ticked', icon: CheckCircle2 },
  expenses: { label: 'Money', unit: 'expenses logged', icon: Wallet },
  notes: { label: 'Notes', unit: 'notes written', icon: StickyNote },
  tasks: { label: 'Tasks', unit: 'tasks done', icon: ListChecks },
  journal: { label: 'Journal', unit: 'journal entries', icon: BookOpen },
  study: { label: 'Study', unit: 'study sessions', icon: GraduationCap },
  health: { label: 'Health', unit: 'health check-ins', icon: HeartPulse },
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const UNIT_ONE: Record<Source, string> = {
  habits: 'habit ticked',
  expenses: 'expense logged',
  notes: 'note written',
  tasks: 'task done',
  journal: 'journal entry',
  study: 'study session',
  health: 'health check-in',
};

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

type HabitDoc = { completions?: Record<string, boolean | number> };
type ExpenseDoc = { date: string };
type NoteDoc = { createdAt: string };
type TaskDoc = { completed: boolean; updatedAt: string };
type DatedDoc = { date: string };
type StudyDoc = DatedDoc & { minutes: number };

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;
const localKey = (iso: string) => format(new Date(iso), 'yyyy-MM-dd');
const sum = (log?: DayLog) => (log ? Object.values(log).reduce((a, b) => a + (b ?? 0), 0) : 0);
const countFor = (log: DayLog | undefined, filter: Filter) => (filter === 'all' ? sum(log) : (log?.[filter] ?? 0));

function levelOf(count: number, filter: Filter) {
  if (count <= 0) return 0;
  if (filter === 'all') return count === 1 ? 1 : count <= 3 ? 2 : count <= 6 ? 3 : 4;
  return Math.min(4, count);
}
const LEVEL_BG = ['bg-muted/70', 'bg-primary/25', 'bg-primary/50', 'bg-primary/75', 'bg-primary'];
const LEVEL_TEXT = ['text-muted-foreground/70', 'text-foreground/70', 'text-foreground/80', 'text-primary-foreground', 'text-primary-foreground'];

export default function YearPage() {
  const { user } = useAuth();
  const todayKey = format(new Date(), 'yyyy-MM-dd');
  const [year, setYear] = useState(new Date().getFullYear());
  const [logs, setLogs] = useState<Record<string, DayLog>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string>(todayKey);

  useEffect(() => {
    if (!user) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    Promise.all([
      apiFetch<HabitDoc[]>('/habits'),
      apiFetch<ExpenseDoc[]>('/expenses/transactions'),
      apiFetch<NoteDoc[]>('/notes'),
      apiFetch<TaskDoc[]>('/tasks'),
      // The newer trackers are optional: a failure there must not blank the whole year.
      apiFetch<DatedDoc[]>('/journal').catch(() => [] as DatedDoc[]),
      apiFetch<StudyDoc[]>('/study').catch(() => [] as StudyDoc[]),
      apiFetch<DatedDoc[]>('/health-logs').catch(() => [] as DatedDoc[]),
    ])
      .then(([habits, expenses, notes, tasks, journal, study, health]) => {
        if (cancelled) return;
        const next: Record<string, DayLog> = {};
        const bump = (day: string, source: Source) => {
          const entry = (next[day] ??= {});
          entry[source] = (entry[source] ?? 0) + 1;
        };
        habits.forEach((h) =>
          Object.entries(h.completions ?? {}).forEach(([day, value]) => {
            if (value === true || (typeof value === 'number' && value > 0)) bump(day, 'habits');
          }),
        );
        expenses.forEach((e) => bump(e.date.slice(0, 10), 'expenses'));
        notes.forEach((n) => bump(localKey(n.createdAt), 'notes'));
        tasks.filter((t) => t.completed).forEach((t) => bump(localKey(t.updatedAt), 'tasks'));
        journal.forEach((j) => bump(j.date, 'journal'));
        study.forEach((s) => bump(s.date, 'study'));
        health.forEach((h) => bump(h.date, 'health'));
        setLogs(next);
        setFailed(false);
      })
      .catch((err) => {
        console.error('Failed to load year data:', err);
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Keep the selected day inside the year being shown.
  useEffect(() => {
    if (!selected.startsWith(`${year}-`)) setSelected(year === new Date().getFullYear() ? todayKey : `${year}-01-01`);
  }, [year, selected, todayKey]);

  const stats = useMemo(() => {
    const totals: Record<Source, number> = { habits: 0, expenses: 0, notes: 0, tasks: 0, journal: 0, study: 0, health: 0 };
    const monthDays: number[] = Array(12).fill(0);
    const weekdayDays: number[] = Array(7).fill(0);
    let daysLogged = 0;
    let best = 0;
    let run = 0;
    for (let m = 0; m < 12; m++) {
      const days = getDaysInMonth(new Date(year, m, 1));
      for (let d = 1; d <= days; d++) {
        const key = dayKey(year, m, d);
        const log = logs[key];
        if (sum(log) > 0) {
          daysLogged++;
          monthDays[m]++;
          weekdayDays[(new Date(year, m, d).getDay() + 6) % 7]++;
          run++;
          best = Math.max(best, run);
          (Object.keys(log!) as Source[]).forEach((s) => (totals[s] += log![s] ?? 0));
        } else {
          run = 0;
        }
      }
    }
    // Current streak: consecutive logged days ending today (or yesterday if today is still empty).
    let current = 0;
    let cursor = new Date();
    if (!logs[todayKey]) cursor = addDays(cursor, -1);
    while (logs[format(cursor, 'yyyy-MM-dd')]) {
      current++;
      cursor = addDays(cursor, -1);
    }
    const now = new Date();
    const yearLength = differenceInCalendarDays(new Date(year + 1, 0, 1), new Date(year, 0, 1));
    const elapsed = year < now.getFullYear() ? yearLength : year > now.getFullYear() ? 0 : differenceInCalendarDays(now, new Date(year, 0, 1)) + 1;
    const bestMonth = monthDays.indexOf(Math.max(...monthDays));
    const bestWeekday = weekdayDays.indexOf(Math.max(...weekdayDays));
    return { totals, monthDays, daysLogged, best, current, elapsed, yearLength, bestMonth: daysLogged ? bestMonth : -1, bestWeekday: daysLogged ? bestWeekday : -1 };
  }, [logs, year, todayKey]);

  const pctOfYear = stats.elapsed > 0 ? Math.min(100, Math.round((stats.daysLogged / stats.elapsed) * 100)) : 0;
  const maxTotal = Math.max(1, ...SOURCES.map((s) => stats.totals[s]));
  const selectedLog = logs[selected];
  const selectedTotal = sum(selectedLog);

  const moveSelection = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = format(addDays(parseISO(selected), step), 'yyyy-MM-dd');
    if (!next.startsWith(`${year}-`) || next > todayKey) return;
    setSelected(next);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus());
  };

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold font-headline">My year</h1>
            <p className="text-muted-foreground">Every day you showed up, at a glance.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Previous year" onClick={() => setYear((y) => y - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="w-14 text-center font-headline text-lg font-semibold">{year}</span>
            <Button variant="outline" size="icon" aria-label="Next year" onClick={() => setYear((y) => y + 1)} disabled={year >= new Date().getFullYear()}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </header>

        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-40 w-full rounded-3xl" />
            <Skeleton className="h-96 w-full rounded-3xl" />
          </div>
        ) : (
          <>
            {failed && <p className="text-sm text-destructive">Could not load your activity. Showing an empty year.</p>}

            {/* Hero: how much of the year you showed up */}
            <section className="today-card grid gap-5 sm:grid-cols-[1fr_auto] sm:items-center" aria-label="Year summary">
              <div className="space-y-3">
                <div className="flex items-baseline gap-2">
                  <span className="font-headline text-5xl font-bold tabular-nums leading-none">{stats.daysLogged}</span>
                  <span className="text-muted-foreground">{plural(stats.daysLogged, 'day', 'days')} with something logged</span>
                </div>
                <div className="space-y-1.5">
                  <div
                    className="h-2.5 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-valuenow={pctOfYear}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${pctOfYear}% of ${year} so far`}
                  >
                    <div className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out" style={{ width: `${pctOfYear}%` }} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {stats.elapsed > 0 ? (
                      <>
                        <span className="font-semibold text-foreground">{pctOfYear}%</span> of the {stats.elapsed} days of {year} so far
                      </>
                    ) : (
                      `${year} has not started yet`
                    )}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:w-72">
                <div className="rounded-2xl bg-muted/60 p-3">
                  <Flame className="mb-1 h-4 w-4 text-primary" aria-hidden="true" />
                  <p className="font-headline text-2xl font-bold tabular-nums">{stats.current}</p>
                  <p className="text-xs text-muted-foreground">Current streak</p>
                </div>
                <div className="rounded-2xl bg-muted/60 p-3">
                  <Trophy className="mb-1 h-4 w-4 text-primary" aria-hidden="true" />
                  <p className="font-headline text-2xl font-bold tabular-nums">{stats.best}</p>
                  <p className="text-xs text-muted-foreground">Best streak</p>
                </div>
              </div>
            </section>

            {/* Insights */}
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Insights">
              <div className="today-card !p-4">
                <p className="text-xs text-muted-foreground">Most active month</p>
                <p className="font-headline text-xl font-semibold">{stats.bestMonth >= 0 ? format(new Date(year, stats.bestMonth, 1), 'MMMM') : '–'}</p>
                <p className="text-xs text-muted-foreground">{stats.bestMonth >= 0 ? `${stats.monthDays[stats.bestMonth]} active ${plural(stats.monthDays[stats.bestMonth], 'day', 'days')}` : 'Nothing logged yet'}</p>
              </div>
              <div className="today-card !p-4">
                <p className="text-xs text-muted-foreground">Busiest weekday</p>
                <p className="font-headline text-xl font-semibold">{stats.bestWeekday >= 0 ? WEEKDAY_NAMES[stats.bestWeekday] : '–'}</p>
                <p className="text-xs text-muted-foreground">Where most of your active days fall</p>
              </div>
              <div className="today-card !p-4">
                <p className="text-xs text-muted-foreground">Things logged</p>
                <p className="font-headline text-xl font-semibold tabular-nums">{SOURCES.reduce((t, s) => t + stats.totals[s], 0).toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">Across habits, money, study and more</p>
              </div>
            </section>

            {/* Filter */}
            <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="radiogroup" aria-label="Show activity">
              <div className="flex w-max gap-2 sm:w-auto sm:flex-wrap">
                {(['all', ...SOURCES] as Filter[]).map((f) => {
                  const Icon = f === 'all' ? CalendarDays : SOURCE_META[f].icon;
                  const active = filter === f;
                  return (
                    <button
                      key={f}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setFilter(f)}
                      className={cn(
                        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'border-primary bg-primary text-primary-foreground' : 'bg-card/80 hover:bg-muted',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {f === 'all' ? 'Everything' : SOURCE_META[f].label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* The selected day */}
            <section className="today-card !p-4" aria-live="polite" aria-label="Selected day">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-headline text-lg font-semibold">{format(parseISO(selected), 'EEEE, d MMMM yyyy')}</p>
                <span className="text-sm text-muted-foreground">{selectedTotal > 0 ? `${selectedTotal} logged` : 'Nothing logged'}</span>
              </div>
              {selectedTotal > 0 ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {SOURCES.filter((s) => (selectedLog?.[s] ?? 0) > 0).map((s) => {
                    const Icon = SOURCE_META[s].icon;
                    return (
                      <li key={s} className="inline-flex items-center gap-1.5 rounded-full bg-muted/70 px-3 py-1 text-sm">
                        <Icon className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                        {selectedLog?.[s]} {selectedLog?.[s] === 1 ? UNIT_ONE[s] : SOURCE_META[s].unit}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-muted-foreground">Tap any day below to see what you did.</p>
              )}
            </section>

            {/* Months */}
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-4" aria-label={`${year} by month`}>
              {Array.from({ length: 12 }, (_, m) => {
                const first = new Date(year, m, 1);
                const lead = (first.getDay() + 6) % 7;
                const days = getDaysInMonth(first);
                return (
                  <div key={m} className="today-card !p-3 sm:!p-4">
                    <div className="mb-2 flex items-baseline justify-between gap-1">
                      <h2 className="font-headline text-sm font-semibold sm:text-base">{format(first, 'MMMM')}</h2>
                      <span className="text-[11px] text-muted-foreground tabular-nums">{stats.monthDays[m]} {plural(stats.monthDays[m], 'day', 'days')}</span>
                    </div>
                    <div className="mb-1 grid grid-cols-7 gap-[3px] text-center text-[9px] text-muted-foreground sm:gap-1" aria-hidden="true">
                      {WEEKDAYS.map((w, i) => (
                        <span key={i}>{w}</span>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-[3px] sm:gap-1" role="group" aria-label={format(first, 'MMMM yyyy')} onKeyDown={moveSelection}>
                      {Array.from({ length: lead }, (_, i) => (
                        <span key={`b${i}`} aria-hidden="true" />
                      ))}
                      {Array.from({ length: days }, (_, i) => {
                        const d = i + 1;
                        const key = dayKey(year, m, d);
                        const future = key > todayKey;
                        const count = countFor(logs[key], filter);
                        const lvl = levelOf(count, filter);
                        const isToday = key === todayKey;
                        const isSelected = key === selected;
                        return (
                          <button
                            key={key}
                            type="button"
                            data-day={key}
                            disabled={future}
                            tabIndex={isSelected ? 0 : -1}
                            onClick={() => setSelected(key)}
                            aria-label={`${format(new Date(year, m, d), 'EEEE d MMMM')}: ${sum(logs[key])} logged`}
                            aria-pressed={isSelected}
                            className={cn(
                              'flex aspect-square items-center justify-center rounded-[5px] text-[9px] font-medium leading-none transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:rounded-md sm:text-[10px]',
                              LEVEL_BG[lvl],
                              LEVEL_TEXT[lvl],
                              future && 'opacity-30',
                              !future && 'hover:scale-110',
                              isToday && 'ring-2 ring-primary ring-offset-1 ring-offset-background',
                              isSelected && !isToday && 'ring-2 ring-foreground/60 ring-offset-1 ring-offset-background',
                            )}
                          >
                            <span className="hidden sm:inline">{d}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </section>

            {/* Legend */}
            <div className="flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
              Less
              {LEVEL_BG.map((c) => (
                <span key={c} className={cn('h-3.5 w-3.5 rounded-[4px] border border-border/60', c)} aria-hidden="true" />
              ))}
              More
            </div>

            {/* Where the time went */}
            <section className="today-card" aria-label="By activity">
              <h2 className="mb-3 font-headline text-base font-semibold">What you logged in {year}</h2>
              <ul className="space-y-3">
                {SOURCES.map((s) => {
                  const Icon = SOURCE_META[s].icon;
                  return (
                    <li key={s} className="grid grid-cols-[7rem_1fr_3rem] items-center gap-3 text-sm">
                      <span className="flex items-center gap-2">
                        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        {SOURCE_META[s].label}
                      </span>
                      <span className="h-2 overflow-hidden rounded-full bg-muted">
                        <span className="block h-full rounded-full bg-primary/80 transition-[width] duration-700 ease-out" style={{ width: `${(stats.totals[s] / maxTotal) * 100}%` }} />
                      </span>
                      <span className="text-right tabular-nums text-muted-foreground">{stats.totals[s]}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </div>
    </AppLayout>
  );
}
