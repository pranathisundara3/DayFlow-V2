'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Salad } from 'lucide-react';
import { TodayCard } from './TodayCard';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

type FoodKey = 'breakfast' | 'lunch' | 'dinner' | 'fruitVeg' | 'protein';
type FoodState = Partial<Record<FoodKey, boolean>>;
interface HealthLog {
  date?: string;
  food?: FoodState | null;
  foodNotes?: string | null;
}

const ITEMS: { key: FoodKey; label: string }[] = [
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'lunch', label: 'Lunch' },
  { key: 'dinner', label: 'Dinner' },
  { key: 'fruitVeg', label: 'Fruit or vegetables' },
  { key: 'protein', label: 'Protein with a meal' },
];

const DEBOUNCE_MS = 800;

export function FoodCard({ date }: { date: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [food, setFood] = useState<FoodState>({});
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Partial<Record<FoodKey, boolean>>>({});
  const [saving, setSaving] = useState(false);

  const dateRef = useRef(date);
  const foodRef = useRef(food);
  foodRef.current = food;
  const notesRef = useRef('');
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastRef = useRef(toast);
  toastRef.current = toast;

  /** Send the pending note for `forDate`. Never touches the textarea state. */
  const flushNotes = useCallback(async (forDate: string) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return;
    const text = notesRef.current;
    dirtyRef.current = false;
    const current = dateRef.current === forDate;
    if (current) setSaving(true);
    try {
      await apiFetch<HealthLog>(`/health-logs/${forDate}`, {
        method: 'PATCH',
        body: JSON.stringify({ foodNotes: text.trim() ? text : null }),
      });
    } catch (err) {
      if (dateRef.current === forDate) dirtyRef.current = true; // keep for retry on next edit/blur
      toastRef.current({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Could not save notes.' });
    } finally {
      if (dateRef.current === forDate) setSaving(false);
    }
  }, []);

  useEffect(() => {
    dateRef.current = date;
    if (!user) return;
    let cancelled = false;
    setLoading(true);
    setBusy({});
    apiFetch<HealthLog[]>(`/health-logs?from=${date}&to=${date}`)
      .then((logs) => {
        if (cancelled) return;
        const log = Array.isArray(logs) ? logs.find((l) => l.date?.slice(0, 10) === date) ?? logs[0] : undefined;
        setFood(log?.food ?? {});
        const text = log?.foodNotes ?? '';
        notesRef.current = text;
        dirtyRef.current = false;
        setNotes(text);
      })
      .catch((err) => {
        if (cancelled) return;
        setFood({});
        notesRef.current = '';
        setNotes('');
        toastRef.current({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Failed to load food log.' });
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
      // Date change or unmount: flush unsaved text to the day it was typed on.
      void flushNotes(date);
      dirtyRef.current = false;
    };
  }, [date, user, flushNotes]);

  const toggle = async (key: FoodKey) => {
    if (busy[key] || loading) return;
    const reqDate = date;
    const prev = !!foodRef.current[key];
    const next = !prev;
    setFood((f) => ({ ...f, [key]: next }));
    setBusy((b) => ({ ...b, [key]: true }));
    try {
      await apiFetch<HealthLog>(`/health-logs/${reqDate}`, {
        method: 'PATCH',
        body: JSON.stringify({ food: { [key]: next } }),
      });
    } catch (err) {
      if (dateRef.current === reqDate) {
        setFood((f) => ({ ...f, [key]: prev }));
        toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Could not save.' });
      }
    } finally {
      if (dateRef.current === reqDate) setBusy((b) => ({ ...b, [key]: false }));
    }
  };

  const onNotes = (value: string) => {
    setNotes(value);
    notesRef.current = value;
    dirtyRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flushNotes(date), DEBOUNCE_MS);
  };

  const doneCount = ITEMS.filter((i) => food[i.key]).length;

  return (
    <TodayCard
      title="Food"
      icon={<Salad className="h-4 w-4" />}
      action={!loading && <span className="text-xs text-muted-foreground">{doneCount}/{ITEMS.length}</span>}
    >
      <ul className="divide-y divide-border/60" aria-label="Food checklist">
        {ITEMS.map(({ key, label }) => {
          const checked = !!food[key];
          return (
            <li key={key}>
              {loading ? (
                <div className="flex items-center gap-3 py-2.5">
                  <div className="h-6 w-6 animate-pulse rounded-full bg-muted" />
                  <div className="h-3 w-28 animate-pulse rounded-full bg-muted" />
                </div>
              ) : (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={busy[key]}
                  onClick={() => toggle(key)}
                  className="group flex w-full items-center gap-3 rounded-xl py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  <span
                    className={cn(
                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-all duration-200',
                      checked
                        ? 'animate-pop border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background/70 group-hover:border-primary/60',
                    )}
                  >
                    <Check className={cn('h-3.5 w-3.5 transition-all duration-200', checked ? 'scale-100 opacity-100' : 'scale-50 opacity-0')} strokeWidth={3} />
                  </span>
                  <span
                    className={cn(
                      'relative text-sm transition-colors duration-300',
                      checked ? 'text-muted-foreground' : 'text-foreground',
                    )}
                  >
                    {label}
                    <span
                      aria-hidden
                      className={cn(
                        'absolute left-0 top-1/2 h-px w-full origin-left bg-muted-foreground transition-transform duration-300 motion-reduce:transition-none',
                        checked ? 'scale-x-100' : 'scale-x-0',
                      )}
                    />
                  </span>
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-3">
        {loading ? (
          <div className="h-20 animate-pulse rounded-2xl bg-muted" />
        ) : (
          <textarea
            value={notes}
            onChange={(e) => onNotes(e.target.value)}
            onBlur={() => void flushNotes(date)}
            rows={3}
            maxLength={500}
            aria-label="Food notes"
            placeholder="What did you eat? How did it make you feel?"
            className="w-full resize-none rounded-2xl border border-border/70 bg-background/70 px-4 py-3 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/40"
          />
        )}
        <p className="mt-1 h-4 text-right text-[11px] text-muted-foreground" aria-live="polite">
          {saving ? 'Saving...' : ''}
        </p>
      </div>
    </TodayCard>
  );
}
