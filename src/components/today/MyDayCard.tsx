'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, Repeat, X } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/hooks/use-toast';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { PlannerItem } from '@/types';
import { TodayCard } from './TodayCard';

interface MyDayCardProps {
  date: string;
  refreshKey?: number;
  /** Called after a toggle or delete so sibling counts (header, week strip) can refresh. */
  onChanged?: () => void;
}

interface AgendaItem {
  _id: string;
  date: string;
  title: string;
  time?: string;
  done: boolean;
}

function formatTime(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function byTime(a: AgendaItem, b: AgendaItem): number {
  if (a.time && b.time) return a.time.localeCompare(b.time);
  if (a.time) return -1;
  if (b.time) return 1;
  return 0;
}

export function MyDayCard({ date, refreshKey, onChanged }: MyDayCardProps) {
  const { toast } = useToast();
  const [items, setItems] = useState<AgendaItem[]>([]);
  const [routine, setRoutine] = useState<PlannerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    const [y, m, d] = date.split('-').map(Number);
    const weekday = new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' });
    try {
      const [agenda, planner] = await Promise.all([
        apiFetch<AgendaItem[]>(`/agenda?from=${date}&to=${date}`),
        apiFetch<{ days: Record<string, PlannerItem[]> }>('/planner').catch(() => ({ days: {} as Record<string, PlannerItem[]> })),
      ]);
      if (id !== requestId.current) return;
      setItems([...agenda].sort(byTime));
      const key = Object.keys(planner.days ?? {}).find((k) => k.toLowerCase() === weekday.toLowerCase());
      setRoutine([...(key ? planner.days[key] : [])].sort((a, b) => a.startTime.localeCompare(b.startTime)));
    } catch (err) {
      if (id !== requestId.current) return;
      toast({ variant: 'destructive', title: 'Could not load your day', description: err instanceof Error ? err.message : undefined });
    } finally {
      if (id === requestId.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const toggle = async (item: AgendaItem) => {
    const next = !item.done;
    setItems((prev) => prev.map((i) => (i._id === item._id ? { ...i, done: next } : i)));
    try {
      await apiFetch(`/agenda/${item._id}`, { method: 'PATCH', body: JSON.stringify({ done: next }) });
    } catch (err) {
      setItems((prev) => prev.map((i) => (i._id === item._id ? { ...i, done: item.done } : i)));
      toast({ variant: 'destructive', title: 'Could not update item', description: err instanceof Error ? err.message : undefined });
    }
  };

  const remove = async (item: AgendaItem) => {
    const snapshot = items;
    setItems((prev) => prev.filter((i) => i._id !== item._id));
    try {
      await apiFetch(`/agenda/${item._id}`, { method: 'DELETE' });
      onChanged?.();
    } catch (err) {
      setItems(snapshot);
      toast({ variant: 'destructive', title: 'Could not delete item', description: err instanceof Error ? err.message : undefined });
    }
  };

  const empty = !loading && items.length === 0 && routine.length === 0;

  return (
    <TodayCard title="My day" icon={<CalendarDays className="h-5 w-5" />}>
      {loading ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-11 w-full rounded-2xl" />
          <Skeleton className="h-11 w-full rounded-2xl" />
          <Skeleton className="h-11 w-3/4 rounded-2xl" />
        </div>
      ) : empty ? (
        <p className="animate-fade-up py-6 text-center text-sm text-muted-foreground">
          Nothing planned. Type something in the box above, like &quot;gym 7am&quot;.
        </p>
      ) : (
        <div className="space-y-3">
          {items.length > 0 && (
            <ul className="space-y-2">
              {items.map((item) => (
                <li
                  key={item._id}
                  className="group animate-fade-up flex items-center gap-3 rounded-2xl bg-muted/50 px-3 py-2 transition-all duration-200 hover:-translate-y-0.5 hover:bg-muted motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={item.done}
                    aria-label={`${item.done ? 'Mark not done' : 'Mark done'}: ${item.title}`}
                    onClick={() => toggle(item)}
                    className={cn(
                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      item.done ? 'animate-pop border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-primary',
                    )}
                  >
                    {item.done && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                  {item.time && (
                    <span className="shrink-0 rounded-full bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground">{formatTime(item.time)}</span>
                  )}
                  <span
                    className={cn(
                      'min-w-0 flex-1 break-words text-sm transition-all duration-300',
                      item.done ? 'text-muted-foreground line-through decoration-primary/60' : 'text-foreground',
                    )}
                  >
                    {item.title}
                  </span>
                  <button
                    type="button"
                    aria-label={`Delete ${item.title}`}
                    onClick={() => remove(item)}
                    className="shrink-0 rounded-full p-1 text-muted-foreground opacity-100 transition-opacity hover:text-destructive focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:opacity-0 sm:group-hover:opacity-100"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {routine.length > 0 && (
            <div>
              <p className="mb-1 flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <Repeat className="h-3 w-3" aria-hidden="true" /> Routine
              </p>
              <ul className="space-y-1">
                {routine.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 px-3 py-1 text-sm text-muted-foreground">
                    <span className="shrink-0 text-xs tabular-nums">{formatTime(r.startTime)}</span>
                    <span className="min-w-0 flex-1 break-words">{r.title}</span>
                    {r.tag && <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px]">{r.tag}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </TodayCard>
  );
}
