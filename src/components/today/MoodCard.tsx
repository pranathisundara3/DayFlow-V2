'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Smile } from 'lucide-react';
import { TodayCard } from './TodayCard';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

type Field = 'mood' | 'energy';
type Level = number | null;
interface HealthLog {
  date?: string;
  mood?: number | null;
  energy?: number | null;
}

const MOODS = [
  { value: 1, emoji: '😞', label: 'Very low' },
  { value: 2, emoji: '🙁', label: 'Low' },
  { value: 3, emoji: '😐', label: 'Okay' },
  { value: 4, emoji: '🙂', label: 'Good' },
  { value: 5, emoji: '😄', label: 'Great' },
];
const ENERGY = [1, 2, 3, 4, 5];

export function MoodCard({ date }: { date: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [values, setValues] = useState<Record<Field, Level>>({ mood: null, energy: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<Record<Field, boolean>>({ mood: false, energy: false });
  const dateRef = useRef(date);
  const valuesRef = useRef(values);
  valuesRef.current = values;

  useEffect(() => {
    dateRef.current = date;
    if (!user) return;
    let cancelled = false;
    setLoading(true);
    setBusy({ mood: false, energy: false });
    apiFetch<HealthLog[]>(`/health-logs?from=${date}&to=${date}`)
      .then((logs) => {
        if (cancelled) return;
        const log = Array.isArray(logs) ? logs.find((l) => l.date?.slice(0, 10) === date) ?? logs[0] : undefined;
        setValues({ mood: log?.mood ?? null, energy: log?.energy ?? null });
      })
      .catch((err) => {
        if (cancelled) return;
        setValues({ mood: null, energy: null });
        toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Failed to load mood.' });
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, user]);

  const choose = useCallback(
    async (field: Field, value: number) => {
      const reqDate = date;
      const prev = valuesRef.current[field];
      const next: Level = prev === value ? null : value;
      setValues((v) => ({ ...v, [field]: next }));
      setBusy((b) => ({ ...b, [field]: true }));
      try {
        await apiFetch<HealthLog>(`/health-logs/${reqDate}`, {
          method: 'PATCH',
          body: JSON.stringify({ [field]: next }),
        });
      } catch (err) {
        if (dateRef.current === reqDate) {
          setValues((v) => ({ ...v, [field]: prev }));
          toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : 'Could not save.' });
        }
      } finally {
        if (dateRef.current === reqDate) setBusy((b) => ({ ...b, [field]: false }));
      }
    },
    [date, toast],
  );

  const row = (field: Field, label: string, items: { value: number; node: React.ReactNode; label: string }[]) => (
    <div>
      <p id={`${field}-label-${date}`} className="mb-2 text-xs font-medium text-muted-foreground">
        {label}
      </p>
      <div role="radiogroup" aria-labelledby={`${field}-label-${date}`} aria-busy={busy[field]} className="flex items-center justify-between gap-1.5">
        {loading
          ? items.map((i) => <div key={i.value} className="h-10 w-10 animate-pulse rounded-full bg-muted sm:h-11 sm:w-11" />)
          : items.map((i, idx) => {
              const selected = values[field] === i.value;
              const tabbable = selected || (values[field] == null && idx === 0);
              return (
                <button
                  key={i.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={i.label}
                  tabIndex={tabbable ? 0 : -1}
                  disabled={busy[field]}
                  onClick={() => choose(field, i.value)}
                  onKeyDown={(e) => {
                    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                    if (!dir) return;
                    e.preventDefault();
                    const sib = (e.currentTarget.parentElement?.children[(idx + dir + items.length) % items.length]) as HTMLElement | undefined;
                    sib?.focus();
                  }}
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-full border text-base transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-wait sm:h-11 sm:w-11',
                    selected
                      ? 'animate-pop border-primary bg-primary text-primary-foreground shadow-md'
                      : 'border-border/70 bg-background/70 text-muted-foreground hover:scale-105 hover:bg-muted',
                  )}
                >
                  {i.node}
                </button>
              );
            })}
      </div>
    </div>
  );

  return (
    <TodayCard title="How are you?" icon={<Smile className="h-4 w-4" />}>
      <div className="space-y-4">
        {row('mood', 'Mood', MOODS.map((m) => ({ value: m.value, label: `Mood ${m.value} of 5, ${m.label}`, node: <span aria-hidden>{m.emoji}</span> })))}
        {row('energy', 'Energy', ENERGY.map((n) => ({ value: n, label: `Energy ${n} of 5`, node: <span className="text-sm font-semibold">{n}</span> })))}
      </div>
    </TodayCard>
  );
}
