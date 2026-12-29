'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Moon } from 'lucide-react';
import { TodayCard } from '@/components/today/TodayCard';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/use-auth';
import { usePreferences } from '@/hooks/use-preferences';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api-client';

interface SleepLog {
  date: string;
  sleepHours?: number;
  bedTime?: string;
  wakeTime?: string;
}

type TimeField = 'bedTime' | 'wakeTime';
interface Times {
  bedTime: string;
  wakeTime: string;
}

const TICKS = 40;
const CX = 100;
const CY = 100;
const R_OUT = 92;
const R_IN = 76;
const SAVE_DELAY = 500;

function toMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

/** Same rule as the server: crosses midnight when wake <= bed. */
function hoursBetween(bed: string, wake: string): number {
  let diff = toMinutes(wake) - toMinutes(bed);
  if (diff <= 0) diff += 1440;
  return Math.round((diff / 60) * 100) / 100;
}

function formatDuration(hours: number): string {
  const total = Math.round(hours * 60);
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}`;
}

function polar(angleDeg: number, radius: number) {
  const a = (angleDeg * Math.PI) / 180;
  return { x: CX + radius * Math.cos(a), y: CY - radius * Math.sin(a) };
}

export function SleepCard({ date }: { date: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { preferences } = usePreferences();
  const target = preferences.targets.sleepHours || 8;

  const [loading, setLoading] = useState(true);
  const [times, setTimes] = useState<Times>({ bedTime: '', wakeTime: '' });
  const [serverHours, setServerHours] = useState<number | undefined>(undefined);
  const [shownHours, setShownHours] = useState(0);

  const confirmed = useRef<SleepLog | null>(null);
  const pending = useRef<Partial<Record<TimeField, string | null>>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const dateRef = useRef(date);
  dateRef.current = date;

  const apply = useCallback((log: SleepLog | null) => {
    confirmed.current = log;
    setTimes({ bedTime: log?.bedTime ?? '', wakeTime: log?.wakeTime ?? '' });
    setServerHours(log?.sleepHours);
  }, []);

  // Send whatever is pending for `forDate`; serialised so responses stay in order.
  const flush = useCallback(
    (forDate: string) => {
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
      }
      const body = pending.current;
      if (Object.keys(body).length === 0) return;
      pending.current = {};
      chain.current = chain.current.then(async () => {
        try {
          const saved = await apiFetch<SleepLog>(`/health-logs/${forDate}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          });
          // Offline the reply is simulated from our own edit and may lack the other time and the hours: keep what we
          // already know and apply the edit on top, so a half-answer never blanks the card.
          const merged: SleepLog = { ...(confirmed.current ?? {}), ...saved };
          for (const k of Object.keys(body) as TimeField[]) {
            if (body[k] === null) delete merged[k];
            else if (saved[k] === undefined) merged[k] = body[k] ?? undefined;
          }
          if (saved.sleepHours === undefined) {
            if (merged.bedTime && merged.wakeTime) merged.sleepHours = hoursBetween(merged.bedTime, merged.wakeTime);
            else delete merged.sleepHours;
          }
          confirmed.current = merged;
          if (dateRef.current === forDate && Object.keys(pending.current).length === 0) {
            setTimes({ bedTime: merged.bedTime ?? '', wakeTime: merged.wakeTime ?? '' });
            setServerHours(merged.sleepHours);
          }
        } catch (err) {
          toast({
            variant: 'destructive',
            title: 'Could not save sleep',
            description: err instanceof Error ? err.message : undefined,
          });
          if (dateRef.current === forDate) {
            pending.current = {};
            apply(confirmed.current);
          }
        }
      });
    },
    [apply, toast],
  );

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoading(true);
    setShownHours(0);
    pending.current = {};
    apiFetch<SleepLog[]>(`/health-logs?from=${date}&to=${date}`)
      .then((logs) => {
        if (cancelled) return;
        apply(logs.find((l) => l.date === date) ?? null);
      })
      .catch((err) => {
        if (cancelled) return;
        apply(null);
        toast({
          variant: 'destructive',
          title: 'Could not load sleep',
          description: err instanceof Error ? err.message : undefined,
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      flush(date); // don't lose an edit still waiting on the debounce
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, user]);

  const onChange = (field: TimeField, value: string) => {
    setTimes((t) => ({ ...t, [field]: value }));
    pending.current[field] = value === '' ? null : value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(date), SAVE_DELAY);
  };

  const hours = useMemo(() => {
    if (times.bedTime && times.wakeTime) return hoursBetween(times.bedTime, times.wakeTime);
    return serverHours ?? 0;
  }, [times, serverHours]);

  // Let the ticks sweep: render at the old value first, then move to the new one.
  useEffect(() => {
    if (loading) return;
    const id = requestAnimationFrame(() => setShownHours(hours));
    return () => cancelAnimationFrame(id);
  }, [hours, loading]);

  const ratio = Math.min(shownHours / target, 1);
  const filled = Math.round(ratio * TICKS);
  const hasData = hours > 0;
  const status =
    hours >= target ? 'Well rested' : hours >= 6 ? 'Almost there' : hasData ? 'Short night' : null;

  const ticks = useMemo(
    () =>
      Array.from({ length: TICKS }, (_, i) => {
        const angle = 180 - (i / (TICKS - 1)) * 180;
        return { i, a: polar(angle, R_IN), b: polar(angle, R_OUT) };
      }),
    [],
  );
  const goal = polar(0, R_OUT + 6);

  return (
    <TodayCard title="Sleep" icon={<Moon className="h-4 w-4" aria-hidden />}>
      {loading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="mx-auto h-28 w-full max-w-[260px] rounded-t-full" />
          <div className="grid grid-cols-2 gap-3">
            <Skeleton className="h-14 rounded-2xl" />
            <Skeleton className="h-14 rounded-2xl" />
          </div>
        </div>
      ) : (
        <div className="animate-fade-up">
          <div
            className="relative mx-auto w-full max-w-[280px]"
            role="img"
            aria-label={`Slept ${formatDuration(hours)}, target ${target} hours`}
          >
            <svg viewBox="0 0 200 112" className="block w-full" aria-hidden>
              {ticks.map(({ i, a, b }) => {
                const on = i < filled;
                return (
                  <line
                    key={i}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    strokeWidth={3.2}
                    strokeLinecap="round"
                    className={`transition-[stroke,opacity] duration-300 motion-reduce:transition-none ${
                      on ? 'stroke-primary' : 'stroke-muted-foreground/25'
                    }`}
                    style={{ transitionDelay: `${(on ? i : TICKS - i) * 14}ms` }}
                  />
                );
              })}
              <circle cx={goal.x} cy={goal.y} r={2.6} className="fill-primary" />
            </svg>
            <div className="absolute inset-x-0 bottom-0 flex flex-col items-center px-8 text-center">
              <span className="font-headline text-3xl font-semibold leading-none tabular-nums sm:text-4xl">
                {formatDuration(hours)}
              </span>
              <span className="mt-1 text-xs text-muted-foreground">
                {status ? `${status} · target ${target}h` : 'Add your times below'}
              </span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3">
            {(
              [
                ['bedTime', 'To bed'],
                ['wakeTime', 'Woke up'],
              ] as const
            ).map(([field, label]) => (
              <label key={field} className="block">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
                <span className="flex items-center gap-2 rounded-2xl border border-border/70 bg-background/70 px-3 py-2 transition-shadow focus-within:ring-2 focus-within:ring-primary/40">
                  <Clock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <input
                    type="time"
                    value={times[field]}
                    onChange={(e) => onChange(field, e.target.value)}
                    onBlur={() => flush(date)}
                    className="min-w-0 flex-1 bg-transparent text-sm tabular-nums outline-none"
                  />
                </span>
              </label>
            ))}
          </div>
        </div>
      )}
    </TodayCard>
  );
}
