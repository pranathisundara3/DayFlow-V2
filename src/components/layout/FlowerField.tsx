'use client';

import { useEffect, useMemo, useState } from 'react';
import { FLOWERS_EVENT, flowersEnabled } from '@/lib/themes';

const COUNT = 18;

// Small seeded generator so the layout is stable between renders.
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function Flower({ size, tone }: { size: number; tone: 'petal' | 'accent' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <g className={tone === 'petal' ? 'fill-primary' : 'fill-accent'}>
        {[0, 72, 144, 216, 288].map((deg) => (
          <ellipse key={deg} cx="16" cy="8.5" rx="4.6" ry="7" transform={`rotate(${deg} 16 16)`} />
        ))}
      </g>
      <circle cx="16" cy="16" r="3.4" className="fill-background" opacity="0.9" />
    </svg>
  );
}

/**
 * A light layer of tiny flowers drifting down behind the app. Purely decorative:
 * it ignores the pointer, is hidden from assistive tech and stays off for people who
 * ask their device for reduced motion.
 */
export function FlowerField() {
  const [on, setOn] = useState(false);

  useEffect(() => {
    const sync = () => setOn(flowersEnabled());
    sync();
    window.addEventListener(FLOWERS_EVENT, sync);
    return () => window.removeEventListener(FLOWERS_EVENT, sync);
  }, []);

  const flowers = useMemo(() => {
    const rand = rng(20270101);
    return Array.from({ length: COUNT }, (_, i) => ({
      id: i,
      left: rand() * 100,
      size: 14 + rand() * 18,
      duration: 16 + rand() * 16,
      delay: -rand() * 30,
      sway: (rand() - 0.5) * 160,
      opacity: 0.25 + rand() * 0.35,
      tone: rand() > 0.7 ? ('accent' as const) : ('petal' as const),
    }));
  }, []);

  if (!on) return null;

  return (
    <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden motion-reduce:hidden" aria-hidden="true">
      {flowers.map((f) => (
        <span
          key={f.id}
          className="flower-fall absolute top-0 block"
          style={
            {
              left: `${f.left}%`,
              opacity: f.opacity,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
              '--sway': `${f.sway}px`,
            } as React.CSSProperties
          }
        >
          <Flower size={f.size} tone={f.tone} />
        </span>
      ))}
    </div>
  );
}
