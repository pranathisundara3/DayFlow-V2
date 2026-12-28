'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

interface ProgressRingProps {
  /** 0-100 */
  value: number;
  size?: number;
  stroke?: number;
  label?: string;
  sublabel?: string;
  className?: string;
}

/** Animated SVG donut. Animates from 0 on mount and whenever `value` changes. */
export function ProgressRing({ value, size = 140, stroke = 10, label, sublabel, className }: ProgressRingProps) {
  const safe = Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  const [shown, setShown] = useState(0);

  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(safe));
    return () => cancelAnimationFrame(id);
  }, [safe]);

  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const text = label ?? `${Math.round(safe)}%`;

  return (
    <div
      role="img"
      aria-label={`${text}${sublabel ? ` ${sublabel}` : ''}, ${Math.round(safe)} percent`}
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-muted" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          className="stroke-primary transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown / 100)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
        <span className="font-semibold tabular-nums" style={{ fontSize: Math.max(12, size * 0.22) }}>
          {text}
        </span>
        {sublabel && (
          <span className="text-muted-foreground" style={{ fontSize: Math.max(10, size * 0.085) }}>
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
}
