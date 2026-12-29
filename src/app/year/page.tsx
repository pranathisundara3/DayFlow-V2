'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { differenceInCalendarDays, format, getDaysInMonth } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type Source = 'habits' | 'expenses' | 'notes' | 'tasks' | 'journal' | 'study' | 'health';
type DayLog = Partial<Record<Source, number>>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SOURCE_LABEL: Record<Source, string> = {
  habits: 'habits ticked',
  expenses: 'expenses logged',
  notes: 'notes written',
  tasks: 'tasks done',
  journal: 'journal entries',
  study: 'study sessions',
  health: 'health check-ins',
};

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

function level(total: number) {
  if (total <= 0) return 0;
  if (total === 1) return 1;
  if (total <= 3) return 2;
  if (total <= 6) return 3;
  return 4;
}
const LEVEL_CLASS = ['bg-muted', 'bg-primary/25', 'bg-primary/50', 'bg-primary/75', 'bg-primary'];

export default function YearPage() {
  const { user } = useAuth();
  const [year, setYear] = useState(new Date().getFullYear());
  const [logs, setLogs] = useState<Record<string, DayLog>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);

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

  const today = format(new Date(), 'yyyy-MM-dd');

  // On a phone the grid is wider than the screen: start with today's column in view instead of January's.
  const gridScroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = gridScroll.current;
    const now = new Date();
    if (isLoading || !el || year !== now.getFullYear() || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft = Math.max(0, (now.getDate() / 31) * el.scrollWidth - el.clientWidth / 2);
  }, [isLoading, year]);

  const stats = useMemo(() => {
    const totals: Record<Source, number> = { habits: 0, expenses: 0, notes: 0, tasks: 0, journal: 0, study: 0, health: 0 };
    let daysLogged = 0;
    let best = 0;
    let run = 0;
    for (let m = 0; m < 12; m++) {
      const days = getDaysInMonth(new Date(year, m, 1));
      for (let d = 1; d <= days; d++) {
        const log = logs[dayKey(year, m, d)];
        if (sum(log) > 0) {
          daysLogged++;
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
    const cursor = new Date();
    if (!logs[today]) cursor.setDate(cursor.getDate() - 1);
    while (logs[format(cursor, 'yyyy-MM-dd')]) {
      current++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return { daysLogged, best, current, totals };
  }, [logs, year, today]);

  const intro = useMemo(() => {
    const now = new Date();
    if (year === now.getFullYear()) {
      const start = new Date(year, 0, 1);
      // Calendar-day maths: raw millisecond division drifts by an hour across DST changes.
      const dayOfYear = differenceInCalendarDays(now, start) + 1;
      const total = differenceInCalendarDays(new Date(year + 1, 0, 1), start);
      return `Day ${dayOfYear} of ${total}. Every square is a day waiting to be filled.`;
    }
    return year > now.getFullYear()
      ? `${year} hasn't started yet. Every square is a day waiting to be filled.`
      : `Your ${year} in review.`;
  }, [year]);

  const statCards: [string, number][] = [
    ['Days logged', stats.daysLogged],
    ['Current streak', stats.current],
    ['Best streak', stats.best],
    ['Habits ticked', stats.totals.habits],
    ['Expenses logged', stats.totals.expenses],
    ['Notes written', stats.totals.notes],
    ['Tasks done', stats.totals.tasks],
    ['Journal entries', stats.totals.journal],
    ['Study sessions', stats.totals.study],
    ['Health check-ins', stats.totals.health],
  ];

  return (
    <AppLayout>
      <div className="space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold font-headline">My year</h1>
            <p className="text-muted-foreground">{intro}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Previous year" onClick={() => setYear((y) => y - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="w-14 text-center font-headline text-lg font-semibold">{year}</span>
            <Button variant="outline" size="icon" aria-label="Next year" onClick={() => setYear((y) => y + 1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <Card>
          <CardContent className="p-4 sm:p-6">
            {isLoading ? (
              <Skeleton className="h-72 w-full" />
            ) : (
              <>
                {failed && <p className="mb-3 text-sm text-destructive">Could not load your activity. Showing an empty year.</p>}
                <div ref={gridScroll} className="overflow-x-auto">
                  <div className="min-w-[640px] space-y-1.5">
                    {MONTHS.map((label, m) => {
                      const days = getDaysInMonth(new Date(year, m, 1));
                      return (
                        <div key={label} className="flex items-center gap-2">
                          <span className="w-9 shrink-0 text-xs text-muted-foreground">{label}</span>
                          <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: 'repeat(31, minmax(0, 1fr))' }}>
                            {Array.from({ length: 31 }, (_, i) => {
                              const day = i + 1;
                              if (day > days) return <span key={day} />;
                              const k = dayKey(year, m, day);
                              const log = logs[k];
                              const detail = log
                                ? (Object.keys(log) as Source[]).map((s) => `${log[s]} ${SOURCE_LABEL[s]}`).join(', ')
                                : 'Nothing logged';
                              return (
                                <span
                                  key={day}
                                  title={`${format(new Date(year, m, day), 'EEE d MMM yyyy')}: ${detail}`}
                                  className={cn(
                                    'aspect-square rounded-[4px] border border-border/60',
                                    LEVEL_CLASS[level(sum(log))],
                                    k === today && 'ring-2 ring-primary ring-offset-1 ring-offset-background',
                                  )}
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
                  Less
                  {LEVEL_CLASS.map((c) => (
                    <span key={c} className={cn('h-3.5 w-3.5 rounded-[3px] border border-border/60', c)} />
                  ))}
                  More
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="font-headline">{year} so far</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {statCards.map(([label, value]) => (
              <div key={label}>
                <p className="text-2xl font-bold font-headline">{isLoading ? '–' : value}</p>
                <p className="text-sm text-muted-foreground">{label}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
