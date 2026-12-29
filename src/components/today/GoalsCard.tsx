'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { differenceInCalendarDays, parseISO } from 'date-fns';
import { Check, Target } from 'lucide-react';
import { TodayCard } from '@/components/today/TodayCard';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type Milestone = { text: string; done: boolean };
type Goal = {
  _id: string;
  title: string;
  category: string;
  targetDate?: string | null;
  status: 'active' | 'done' | 'paused';
  milestones: Milestone[];
};

const MAX_SHOWN = 3;

function progressOf(goal: Goal) {
  const total = goal.milestones.length;
  if (total === 0) return 0;
  return Math.round((goal.milestones.filter((m) => m.done).length / total) * 100);
}

function daysLeftLabel(goal: Goal) {
  if (!goal.targetDate) return null;
  const days = differenceInCalendarDays(parseISO(goal.targetDate), new Date());
  if (days < 0) return { text: `${-days}d overdue`, late: true };
  if (days === 0) return { text: 'Due today', late: false };
  return { text: `${days}d left`, late: false };
}

/** Active goals on the Today page: nearest deadline first, with the next milestone to tick off. */
export function GoalsCard() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [goals, setGoals] = useState<Goal[] | null>(null);
  // Per-goal request counter so a slow response can't overwrite a newer tick.
  const seq = useRef<Record<string, number>>({});

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    apiFetch<Goal[]>('/goals')
      .then((docs) => !cancelled && setGoals(docs))
      .catch(() => {
        if (cancelled) return;
        setGoals([]);
        toast({ variant: 'destructive', title: 'Could not load your goals' });
      });
    return () => {
      cancelled = true;
    };
  }, [user, toast]);

  const shown = useMemo(
    () =>
      (goals ?? [])
        .filter((g) => g.status === 'active')
        .sort((a, b) => (a.targetDate ?? '9999-12-31').localeCompare(b.targetDate ?? '9999-12-31'))
        .slice(0, MAX_SHOWN),
    [goals],
  );

  const completeNext = useCallback(
    async (goal: Goal) => {
      const index = goal.milestones.findIndex((m) => !m.done);
      if (index === -1) return;
      const milestones = goal.milestones.map((m, i) => (i === index ? { ...m, done: true } : m));
      const mine = (seq.current[goal._id] = (seq.current[goal._id] ?? 0) + 1);
      setGoals((cur) => (cur ?? []).map((g) => (g._id === goal._id ? { ...g, milestones } : g)));
      try {
        await apiFetch(`/goals/${goal._id}`, { method: 'PATCH', body: JSON.stringify({ milestones }) });
      } catch {
        if (seq.current[goal._id] === mine) {
          setGoals((cur) => (cur ?? []).map((g) => (g._id === goal._id ? goal : g)));
        }
        toast({ variant: 'destructive', title: 'Could not update the goal' });
      }
    },
    [toast],
  );

  return (
    <TodayCard
      title="Goals"
      icon={<Target className="h-4 w-4" />}
      action={
        <Link href="/goals" className="-m-2 p-2 text-xs text-muted-foreground transition-colors hover:text-primary">
          See all
        </Link>
      }
    >
      {goals === null ? (
        <div className="space-y-3">
          <Skeleton className="h-14 w-full rounded-2xl" />
          <Skeleton className="h-14 w-full rounded-2xl" />
        </div>
      ) : shown.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">
          No active goals yet.{' '}
          <Link href="/goals" className="text-primary underline-offset-2 hover:underline">
            Set one
          </Link>
        </p>
      ) : (
        <ul className="space-y-4">
          {shown.map((goal) => {
            const pct = progressOf(goal);
            const left = daysLeftLabel(goal);
            const next = goal.milestones.find((m) => !m.done);
            return (
              <li key={goal._id} className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 truncate text-sm font-medium">{goal.title}</p>
                  {left && (
                    <span
                      className={cn(
                        'shrink-0 rounded-full px-2 py-0.5 text-xs',
                        left.late ? 'bg-destructive/15 text-destructive' : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {left.text}
                    </span>
                  )}
                </div>
                <div
                  className="h-2 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${goal.title} progress`}
                >
                  <div className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out" style={{ width: `${pct}%` }} />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  {next ? (
                    <button
                      type="button"
                      onClick={() => completeNext(goal)}
                      className="group flex min-w-0 items-center gap-2 text-left"
                      aria-label={`Mark "${next.text}" done`}
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-border/80 transition-colors group-hover:border-primary group-hover:bg-primary group-hover:text-primary-foreground">
                        <Check className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" />
                      </span>
                      <span className="truncate">Next: {next.text}</span>
                    </button>
                  ) : (
                    <span>{goal.milestones.length === 0 ? 'No milestones yet' : 'All milestones done'}</span>
                  )}
                  <span className="shrink-0 tabular-nums">{pct}%</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </TodayCard>
  );
}
