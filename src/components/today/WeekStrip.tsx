'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { toDateKey } from '@/lib/quick-add-parse';
import { cn } from '@/lib/utils';

interface WeekStripProps {
  date: string;
  onChange: (date: string) => void;
  /** Bump to recount items after an add or delete. */
  refreshKey?: number;
}

function parseKey(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function weekOf(date: string): Date[] {
  const d = parseKey(date);
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i));
}

export function WeekStrip({ date, onChange, refreshKey }: WeekStripProps) {
  const days = useMemo(() => weekOf(date), [date]);
  const first = toDateKey(days[0]);
  const last = toDateKey(days[6]);
  const todayKey = toDateKey(new Date());
  const [counts, setCounts] = useState<Record<string, number>>({});
  const selectedRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let stale = false;
    apiFetch<{ date: string }[]>(`/agenda?from=${first}&to=${last}`)
      .then((items) => {
        if (stale) return;
        const next: Record<string, number> = {};
        for (const it of items) next[it.date] = (next[it.date] ?? 0) + 1;
        setCounts(next);
      })
      .catch(() => {
        if (!stale) setCounts({});
      });
    return () => {
      stale = true;
    };
  }, [first, last, refreshKey]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [date]);

  const shift = (weeks: number) => {
    const d = parseKey(date);
    onChange(toDateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + weeks * 7)));
  };

  return (
    <div className="flex items-center gap-2">
      <button type="button" className="round-btn shrink-0" aria-label="Previous week" onClick={() => shift(-1)}>
        <ChevronLeft className="h-4 w-4" />
      </button>
      <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Week">
        {days.map((d) => {
          const key = toDateKey(d);
          const selected = key === date;
          const n = counts[key] ?? 0;
          return (
            <button
              key={key}
              ref={selected ? selectedRef : undefined}
              type="button"
              aria-pressed={selected}
              aria-label={`${d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${n} planned`}
              onClick={() => onChange(key)}
              className={cn(
                'flex min-w-[3.25rem] flex-1 flex-col items-center gap-0.5 rounded-full px-2 py-2 text-center transition-all duration-200 motion-reduce:transition-none',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected
                  ? 'scale-105 bg-primary text-primary-foreground shadow-md'
                  : 'bg-muted/60 text-foreground hover:-translate-y-0.5 hover:bg-muted motion-reduce:hover:translate-y-0',
              )}
            >
              <span className={cn('text-[11px] font-medium uppercase tracking-wide', selected ? 'opacity-90' : 'text-muted-foreground')}>
                {d.toLocaleDateString('en-GB', { weekday: 'short' })}
              </span>
              <span className="text-lg font-semibold leading-none">{d.getDate()}</span>
              <span className="relative flex h-1.5 w-full items-center justify-center" aria-hidden="true">
                <span
                  className={cn('h-[3px] rounded-full transition-all duration-300', selected ? 'bg-primary-foreground/80' : 'bg-primary/70')}
                  style={{ width: n === 0 ? 0 : `${Math.min(100, 25 + n * 15)}%` }}
                />
              </span>
              <span className={cn('h-1 w-1 rounded-full', key === todayKey ? (selected ? 'bg-primary-foreground' : 'bg-primary') : 'bg-transparent')} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <button type="button" className="round-btn shrink-0" aria-label="Next week" onClick={() => shift(1)}>
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}
