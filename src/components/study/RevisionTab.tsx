'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarClock, History, RefreshCw, Repeat, Sparkles } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import type { StudyData } from '@/hooks/use-study-data';
import { daysUntil, revisionGroups, todayKey, type Rating, type StudyTopic } from '@/lib/study';
import { cn } from '@/lib/utils';

const RATINGS: { rating: Rating; label: string; hint: string }[] = [
  { rating: 'again', label: 'Again', hint: "Didn't remember: restarts the schedule" },
  { rating: 'good', label: 'Good', hint: 'Remembered: moves to the next step' },
  { rating: 'easy', label: 'Easy', hint: 'Effortless: skips ahead' },
];

const inDays = (n: number) => (n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
const fmt = (d: string) => format(parseISO(d), 'd MMM');

function withoutId(set: Set<string>, id: string) {
  const n = new Set(set);
  n.delete(id);
  return n;
}

export function RevisionTab({ data }: { data: StudyData }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);

  const today = todayKey();
  const groups = useMemo(() => revisionGroups(data.topics, today), [data.topics, today]);
  const subjectName = (id: string) => data.subjects.find((s) => s._id === id)?.name ?? 'Subject';
  const totalRevisions = data.topics.reduce((t, x) => t + x.revisionLog.length, 0);

  const upcomingVisible = showAll ? groups.upcoming : groups.upcoming.filter((t) => daysUntil(t.nextRevision as string, today) <= 30);
  const hiddenCount = groups.upcoming.length - upcomingVisible.length;

  const revise = async (t: StudyTopic, rating: Rating) => {
    setBusy((s) => new Set(s).add(t._id));
    try {
      const doc = await data.reviseTopic(t._id, { date: today, rating });
      setLeaving((s) => new Set(s).add(t._id));
      setTimeout(() => setLeaving((s) => withoutId(s, t._id)), 400);
      toast({ title: doc.nextRevision ? `Next revision ${inDays(daysUntil(doc.nextRevision, today))}` : 'Revision recorded', description: t.name });
    } catch (e) {
      toast({ variant: 'destructive', title: 'Could not save revision', description: e instanceof Error ? e.message : undefined });
    } finally {
      setBusy((s) => withoutId(s, t._id));
    }
  };

  if (data.isLoading)
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-20 rounded-3xl" />
        <Skeleton className="h-40 rounded-3xl" />
        <Skeleton className="h-32 rounded-3xl" />
      </div>
    );

  if (data.error)
    return (
      <div className="today-card flex flex-col items-center gap-3 py-10 text-center" role="alert">
        <AlertTriangle className="h-8 w-8 text-destructive" />
        <p className="text-sm font-medium">Could not load your revisions</p>
        <p className="text-xs text-muted-foreground">{data.error}</p>
        <Button variant="outline" className="rounded-full" onClick={() => data.reload()}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Retry
        </Button>
      </div>
    );

  const stats = [
    { label: 'Due today', value: groups.due.length, strong: groups.due.length > 0 },
    { label: 'Upcoming', value: groups.upcoming.length, strong: false },
    { label: 'Revisions done', value: totalRevisions, strong: false },
  ];

  const byDate = new Map<string, StudyTopic[]>();
  for (const t of upcomingVisible) byDate.set(t.nextRevision as string, [...(byDate.get(t.nextRevision as string) ?? []), t]);

  return (
    <div className="space-y-5">
      <section className="today-card space-y-3" aria-label="Revision summary">
        <div className="grid grid-cols-3 gap-3">
          {stats.map((s) => (
            <div key={s.label} className="rounded-2xl bg-muted/50 p-3 text-center">
              <p className={cn('text-2xl font-semibold', s.strong && 'text-destructive')}>{s.value}</p>
              <p className="text-xs text-muted-foreground">{s.label}</p>
            </div>
          ))}
        </div>
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Repeat className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Spaced repetition: a topic returns after 1, 3, 7, 14, 30, 60 then 120 days, and each time you remember it the gap grows.
        </p>
      </section>

      <section className="today-card space-y-3" aria-label="Due today or overdue">
        <h2 className="today-card-title">
          <Sparkles className="h-4 w-4 text-primary" /> Due today / overdue
        </h2>
        {groups.due.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{data.topics.length ? 'Nothing due today 🎉' : 'Complete a topic to start its revision schedule'}</p>
        ) : (
          <ul className="space-y-2">
            {groups.due.map((t) => {
              const late = daysUntil(t.nextRevision as string, today);
              const isBusy = busy.has(t._id);
              return (
                <li key={t._id} className={cn('space-y-2 rounded-2xl border border-border/60 bg-background/50 p-3 transition-all duration-300', leaving.has(t._id) && 'translate-x-4 opacity-0')}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="min-w-0 truncate text-sm font-medium">{t.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {subjectName(t.subjectId)}
                      {late < 0 && <span className="ml-2 font-medium text-destructive">{-late}d overdue</span>}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2" role="group" aria-label={`Rate revision of ${t.name}`}>
                    {RATINGS.map((r) => (
                      <Button key={r.rating} type="button" size="sm" variant={r.rating === 'good' ? 'default' : 'outline'} className="rounded-full" title={r.hint} disabled={isBusy} onClick={() => revise(t, r.rating)}>
                        {r.label}
                      </Button>
                    ))}
                  </div>
                  <p className="text-[11px] text-muted-foreground">Again: restarts the schedule · Good: next step · Easy: skips ahead</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="today-card space-y-3" aria-label="Upcoming revisions">
        <h2 className="today-card-title">
          <CalendarClock className="h-4 w-4 text-primary" /> Upcoming
        </h2>
        {groups.upcoming.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">No upcoming revisions. Complete a topic to start its schedule.</p>
        ) : (
          <div className="space-y-3">
            {[...byDate.entries()].map(([date, list]) => (
              <div key={date} className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground">
                  {fmt(date)} · {inDays(daysUntil(date, today))}
                </p>
                <ul className="space-y-1.5">
                  {list.map((t) => (
                    <li key={t._id} className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-2xl bg-muted/40 px-3 py-1.5 text-sm">
                      <span className="min-w-0 truncate">{t.name}</span>
                      <span className="text-xs text-muted-foreground">{subjectName(t.subjectId)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {(hiddenCount > 0 || showAll) && (
              <Button type="button" variant="ghost" size="sm" className="rounded-full" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show next 30 days only' : `Show all (${hiddenCount} later)`}
              </Button>
            )}
          </div>
        )}
      </section>

      <section className="today-card space-y-3" aria-label="Revision history">
        <h2 className="today-card-title">
          <History className="h-4 w-4 text-primary" /> Completed
        </h2>
        {groups.completed.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">Revisions you complete will appear here.</p>
        ) : (
          <ul className="space-y-1.5">
            {groups.completed.map((t) => (
              <li key={t._id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-2xl bg-muted/40 px-3 py-1.5 text-sm">
                <span className="min-w-0 truncate">
                  {t.name} <span className="text-xs text-muted-foreground">· {subjectName(t.subjectId)}</span>
                </span>
                <span className="text-xs text-muted-foreground">
                  {t.lastRevised ? `Last ${fmt(t.lastRevised)} · ` : ''}
                  {t.revisionLog.length}× · stage {t.revisionStage}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default RevisionTab;
