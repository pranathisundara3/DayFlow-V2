'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Plus, Repeat, X } from 'lucide-react';
import { TodayCard } from './TodayCard';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

interface Habit {
  _id: string;
  name: string;
  icon: string;
  target?: number;
  completions: Record<string, boolean | number>;
}

const SUGGESTIONS = ['Read 10 minutes', 'Stretch 5 minutes', 'No phone before bed', 'Make the bed'];

function shiftDay(d: string, delta: number) {
  const [y, m, day] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, day + delta));
  return dt.toISOString().slice(0, 10);
}

function isDone(h: Habit, d: string) {
  const v = h.completions?.[d];
  return v === true || (typeof v === 'number' && v > 0);
}

function streakOf(h: Habit, date: string) {
  let cur = isDone(h, date) ? date : shiftDay(date, -1);
  let n = 0;
  while (isDone(h, cur) && n < 3650) {
    n++;
    cur = shiftDay(cur, -1);
  }
  return n;
}

export function HabitsCard({ date }: { date: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [habits, setHabits] = useState<Habit[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [popId, setPopId] = useState<string | null>(null);
  const reqRef = useRef(0);

  const fail = useCallback(
    (err: unknown, fallback: string) =>
      toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : fallback }),
    [toast]
  );

  useEffect(() => {
    if (!user) return;
    const id = ++reqRef.current;
    apiFetch<Habit[]>('/habits')
      .then((docs) => {
        if (id === reqRef.current) setHabits(docs);
      })
      .catch((err) => {
        if (id === reqRef.current) {
          setHabits((h) => h ?? []);
          fail(err, 'Failed to load habits.');
        }
      });
  }, [user, date, fail]);

  const patchLocal = (id: string, fn: (h: Habit) => Habit) =>
    setHabits((hs) => (hs ? hs.map((h) => (h._id === id ? fn(h) : h)) : hs));

  const toggle = async (h: Habit) => {
    const next = !isDone(h, date);
    const prev = h.completions?.[date];
    reqRef.current++;
    patchLocal(h._id, (x) => {
      const c = { ...x.completions };
      if (next) c[date] = true;
      else delete c[date];
      return { ...x, completions: c };
    });
    if (next) {
      setPopId(h._id);
      setTimeout(() => setPopId((p) => (p === h._id ? null : p)), 400);
    }
    try {
      await apiFetch(`/habits/${h._id}/completions`, {
        method: 'PATCH',
        body: JSON.stringify({ date, value: next ? true : null }),
      });
    } catch (err) {
      patchLocal(h._id, (x) => {
        const c = { ...x.completions };
        if (prev === undefined) delete c[date];
        else c[date] = prev;
        return { ...x, completions: c };
      });
      fail(err, 'Failed to update habit.');
    }
  };

  const create = async (raw: string) => {
    const n = raw.trim();
    if (!n) return;
    const tempId = `tmp-${Date.now()}`;
    const temp: Habit = { _id: tempId, name: n, icon: 'CheckCircle2', completions: {} };
    setHabits((hs) => [...(hs ?? []), temp]);
    setName('');
    setAdding(false);
    try {
      const created = await apiFetch<Habit>('/habits', {
        method: 'POST',
        body: JSON.stringify({ name: n, icon: 'CheckCircle2' }),
      });
      setHabits((hs) => (hs ? hs.map((h) => (h._id === tempId ? { ...created, completions: created.completions ?? {} } : h)) : hs));
    } catch (err) {
      setHabits((hs) => (hs ? hs.filter((h) => h._id !== tempId) : hs));
      fail(err, 'Failed to add habit.');
    }
  };

  const remove = async (h: Habit) => {
    if (!window.confirm(`Delete "${h.name}"?`)) return;
    const snapshot = habits;
    setHabits((hs) => (hs ? hs.filter((x) => x._id !== h._id) : hs));
    try {
      await apiFetch(`/habits/${h._id}`, { method: 'DELETE' });
    } catch (err) {
      setHabits(snapshot);
      fail(err, 'Failed to delete habit.');
    }
  };

  const visible = (habits ?? []).filter((h) => h.icon !== 'GlassWater' && !(typeof h.target === 'number' && h.target > 0));

  return (
    <TodayCard
      title="Habits"
      icon={<Repeat className="h-4 w-4" />}
      action={
        <button
          type="button"
          className="round-btn"
          aria-label={adding ? 'Cancel adding habit' : 'Add habit'}
          aria-expanded={adding}
          onClick={() => setAdding((a) => !a)}
        >
          <Plus className={cn('h-4 w-4 transition-transform duration-200 motion-reduce:transition-none', adding && 'rotate-45')} />
        </button>
      }
    >
      {adding && (
        <form
          className="mb-3 flex gap-2 animate-fade-up"
          onSubmit={(e) => {
            e.preventDefault();
            create(name);
          }}
        >
          <input
            autoFocus
            className="pill-input"
            placeholder="New habit"
            aria-label="New habit name"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            type="submit"
            disabled={!name.trim()}
            className="rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            Add
          </button>
        </form>
      )}

      {habits === null ? (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 animate-pulse rounded-full bg-muted" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="py-2">
          <p className="mb-3 text-sm text-muted-foreground">Pick a few to begin.</p>
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => create(s)}
                className="rounded-full border border-border/70 bg-muted px-3 py-1.5 text-xs text-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
              >
                + {s}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <ul className="space-y-1">
          {visible.map((h) => {
            const done = isDone(h, date);
            const streak = streakOf(h, date);
            return (
              <li key={h._id} className="group flex items-center gap-3 rounded-full px-1 py-1 transition-colors hover:bg-muted/60 focus-within:bg-muted/60">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={done}
                  aria-label={`${h.name}, ${done ? 'done' : 'not done'}`}
                  onClick={() => toggle(h)}
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-200 motion-reduce:transition-none',
                    done ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background/70 text-transparent hover:border-primary',
                    popId === h._id && 'animate-pop'
                  )}
                >
                  <Check className="h-4 w-4" strokeWidth={3} />
                </button>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-sm transition-colors',
                    done ? 'text-muted-foreground line-through' : 'text-foreground'
                  )}
                >
                  {h.name}
                </span>
                {streak > 0 && (
                  <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground" title={`${streak} day streak`}>
                    🔥 {streak}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Delete ${h.name}`}
                  onClick={() => remove(h)}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </TodayCard>
  );
}
