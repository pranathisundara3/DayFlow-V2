'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { toDateKey } from '@/lib/quick-add-parse';

interface DayHeaderProps {
  date: string;
  name?: string;
  /** Bump to recount the planned items after adding or removing one. */
  refreshKey?: number;
}

function parseKey(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function DayHeader({ date, name, refreshKey }: DayHeaderProps) {
  const [count, setCount] = useState<number | null>(null);
  const [hour, setHour] = useState<number | null>(null);

  useEffect(() => {
    setHour(new Date().getHours());
  }, []);

  useEffect(() => {
    let stale = false;
    setCount(null);
    apiFetch<{ _id: string }[]>(`/agenda?from=${date}&to=${date}`)
      .then((items) => {
        if (!stale) setCount(items.length);
      })
      .catch(() => {
        if (!stale) setCount(null);
      });
    return () => {
      stale = true;
    };
  }, [date, refreshKey]);

  const d = parseKey(date);
  const isToday = date === toDateKey(new Date());
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long' });
  let greeting: string;
  if (isToday && hour !== null) {
    greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  } else {
    greeting = `Happy ${weekday}`;
  }
  const dateLine = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="animate-fade-up">
      <h1 className="font-headline text-3xl font-bold leading-tight tracking-tight text-foreground sm:text-4xl">
        {greeting}
        {name ? `, ${name}` : ''}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground sm:text-base" aria-live="polite">
        {dateLine}.{' '}
        {count === null ? '' : count === 0 ? 'Nothing planned yet.' : `${count} ${count === 1 ? 'thing' : 'things'} planned.`}
      </p>
    </div>
  );
}
