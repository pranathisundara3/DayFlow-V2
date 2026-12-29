'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Palette, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

const KEY = 'dayflow:theme-tip-dismissed';

/** One-time hint after login that explains where to change the colour theme. */
export function ThemeTip() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    try {
      setShow(localStorage.getItem(KEY) !== '1');
    } catch {
      setShow(false);
    }
  }, []);

  const dismiss = () => {
    setShow(false);
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* storage unavailable: the tip simply shows again next time */
    }
  };

  if (!show) return null;

  return (
    <section className="today-card relative !p-4 pr-12" aria-label="Tip: change your theme">
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss tip"
        className="absolute right-3 top-3 rounded-full p-1.5 text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Palette className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 space-y-2">
          <p className="font-headline font-semibold">Make DayFlow yours</p>
          <ol className="list-decimal space-y-0.5 pl-4 text-sm text-muted-foreground">
            <li>Tap your profile picture (top right).</li>
            <li>Choose <span className="font-medium text-foreground">Settings</span>.</li>
            <li>Pick a colour theme, or switch to dark mode.</li>
          </ol>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button asChild size="sm" onClick={dismiss}>
              <Link href="/settings">Change theme now</Link>
            </Button>
            <Button size="sm" variant="ghost" onClick={dismiss}>
              Got it
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
