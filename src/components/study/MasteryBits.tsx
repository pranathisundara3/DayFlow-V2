'use client';

import { AlertTriangle, CheckCircle2, Circle, CircleDot, type LucideIcon } from 'lucide-react';
import { MASTERY_LABEL, MASTERY_ORDER, type Mastery } from '@/lib/study';
import { cn } from '@/lib/utils';

export const MASTERY_ICON: Record<Mastery, LucideIcon> = {
  not_started: Circle,
  learning: CircleDot,
  needs_revision: AlertTriangle,
  mastered: CheckCircle2,
};

/** Token-only styles: chip = active chip, bar = stacked bar segment */
export const MASTERY_STYLE: Record<Mastery, { chip: string; bar: string }> = {
  not_started: { chip: 'bg-muted text-muted-foreground', bar: 'bg-muted-foreground/30' },
  learning: { chip: 'bg-secondary text-secondary-foreground', bar: 'bg-secondary-foreground/50' },
  needs_revision: { chip: 'bg-destructive text-destructive-foreground', bar: 'bg-destructive' },
  mastered: { chip: 'bg-primary text-primary-foreground', bar: 'bg-primary' },
};

export function MasteryBar({ counts, className }: { counts: Record<Mastery, number>; className?: string }) {
  const total = MASTERY_ORDER.reduce((t, m) => t + counts[m], 0);
  return (
    <div
      role="img"
      aria-label={MASTERY_ORDER.map((m) => `${counts[m]} ${MASTERY_LABEL[m]}`).join(', ')}
      className={cn('flex h-2 w-full overflow-hidden rounded-full bg-muted', className)}
    >
      {total > 0 &&
        MASTERY_ORDER.map((m) =>
          counts[m] > 0 ? (
            <div key={m} className={cn('h-full transition-all duration-500', MASTERY_STYLE[m].bar)} style={{ width: `${(counts[m] / total) * 100}%` }} />
          ) : null,
        )}
    </div>
  );
}

export function MasterySelector({ value, onChange, disabled }: { value: Mastery; onChange: (m: Mastery) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label="Mastery level" className="inline-flex rounded-full border border-border/70 bg-background/60 p-0.5">
      {MASTERY_ORDER.map((m) => {
        const Icon = MASTERY_ICON[m];
        const active = value === m;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={MASTERY_LABEL[m]}
            title={MASTERY_LABEL[m]}
            disabled={disabled}
            onClick={() => !active && onChange(m)}
            className={cn(
              'inline-flex h-10 items-center gap-1 rounded-full px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50',
              active ? MASTERY_STYLE[m].chip : 'text-muted-foreground hover:bg-muted',
              active && m === 'needs_revision' && 'shadow-sm',
            )}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {active && <span className="whitespace-nowrap">{MASTERY_LABEL[m]}</span>}
          </button>
        );
      })}
    </div>
  );
}
