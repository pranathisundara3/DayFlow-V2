'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { cn } from '@/lib/utils';
import {
  addDaysKey,
  formatDuration,
  heatLevel,
  minutesByDate,
  streaks,
  todayKey,
  weekRange,
  type StudySessionDoc,
} from '@/lib/study';

const WEEKS = 26;
const LEVEL_CLASS = ['bg-muted', 'bg-primary/25', 'bg-primary/50', 'bg-primary/75', 'bg-primary'];
const DAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', 'Sun'];

const dayText = (date: string, minutes: number) =>
  `${format(parseISO(date), 'd MMM yyyy')} · ${minutes > 0 ? `${formatDuration(minutes)} focused` : 'no study'}`;

export function StudyHeatmap({ sessions, dailyTargetMinutes }: { sessions: StudySessionDoc[]; dailyTargetMinutes: number }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);

  const { weeks, months, today, minutes, streak } = useMemo(() => {
    const today = todayKey();
    const minutes = minutesByDate(sessions);
    const firstStart = addDaysKey(weekRange(today).start, -(WEEKS - 1) * 7);
    const weeks: string[][] = [];
    const months: { index: number; label: string }[] = [];
    let lastMonth = '';
    for (let w = 0; w < WEEKS; w++) {
      const start = addDaysKey(firstStart, w * 7);
      weeks.push(Array.from({ length: 7 }, (_, d) => addDaysKey(start, d)));
      const m = format(parseISO(start), 'MMM');
      if (m !== lastMonth) {
        months.push({ index: w, label: m });
        lastMonth = m;
      }
    }
    return { weeks, months, today, minutes, streak: streaks(sessions, today) };
  }, [sessions]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  const caption = active ? dayText(active, minutes.get(active) ?? 0) : 'Hover or focus a day to see details';
  const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

  return (
    <div>
      <div ref={scroller} className="overflow-x-auto pb-1">
        <div className="inline-flex gap-2">
          <div className="grid shrink-0 grid-rows-[16px_repeat(7,12px)] gap-[3px] text-[10px] text-muted-foreground" aria-hidden="true">
            <span />
            {DAY_LABELS.map((d, i) => (
              <span key={i} className="leading-[12px]">
                {d}
              </span>
            ))}
          </div>
          <div role="grid" aria-label="Study activity over the last 26 weeks" className="flex flex-col gap-[3px]">
            <div className="relative h-[13px] text-[10px] leading-[13px] text-muted-foreground" aria-hidden="true">
              {months.map((m) => (
                <span key={m.index} className="absolute" style={{ left: m.index * 15 }}>
                  {m.label}
                </span>
              ))}
            </div>
            <div className="flex gap-[3px]">
              {weeks.map((week, wi) => (
                <div key={wi} role="row" className="flex flex-col gap-[3px]">
                  {week.map((date) => {
                    if (date > today) return <span key={date} className="h-3 w-3" aria-hidden="true" />;
                    const m = minutes.get(date) ?? 0;
                    const text = dayText(date, m);
                    return (
                      <button
                        key={date}
                        type="button"
                        role="gridcell"
                        title={text}
                        aria-label={text}
                        onMouseEnter={() => setActive(date)}
                        onMouseLeave={() => setActive(null)}
                        onFocus={() => setActive(date)}
                        onBlur={() => setActive(null)}
                        className={cn(
                          'h-3 w-3 rounded-[3px] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:hover:scale-125',
                          LEVEL_CLASS[heatLevel(m, dailyTargetMinutes)],
                          date === today && 'ring-1 ring-foreground/40',
                        )}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <p aria-live="polite" className="min-h-4">
          {caption}
        </p>
        <div className="flex items-center gap-1" aria-hidden="true">
          <span className="mr-1">Less</span>
          {LEVEL_CLASS.map((c) => (
            <span key={c} className={cn('h-3 w-3 rounded-[3px]', c)} />
          ))}
          <span className="ml-1">More</span>
        </div>
      </div>
      <p className="mt-2 text-sm">
        <span className="font-medium">Current streak {plural(streak.current)}</span>
        <span className="text-muted-foreground"> · Longest {plural(streak.longest)}</span>
      </p>
    </div>
  );
}
