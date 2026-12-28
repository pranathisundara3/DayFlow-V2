'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch } from '@/lib/api-client';

export type TodayWidget = 'plan' | 'goals' | 'sleep' | 'water' | 'mood' | 'money';

export interface Preferences {
  currency: string;
  targets: { sleepHours: number; steps: number; studyMinutes: number; studyWeeklyHours: number; activeMinutes: number };
  today: Record<TodayWidget, boolean>;
}

export const TODAY_WIDGETS: { id: TodayWidget; label: string }[] = [
  { id: 'plan', label: 'My day' },
  { id: 'goals', label: 'Goals' },
  { id: 'sleep', label: 'Sleep' },
  { id: 'water', label: 'Water' },
  { id: 'mood', label: 'How are you?' },
  { id: 'money', label: 'Money' },
];

export const CURRENCIES = ['$', '€', '£', '₹', '¥', '₩', 'A$', 'C$'];

export const DEFAULT_PREFERENCES: Preferences = {
  currency: '$',
  targets: { sleepHours: 8, steps: 8000, studyMinutes: 60, studyWeeklyHours: 10, activeMinutes: 30 },
  today: { plan: true, goals: true, sleep: true, water: true, mood: true, money: true },
};

// Fills any missing key so older accounts (empty preferences) keep working.
export function withDefaults(raw: unknown): Preferences {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Preferences>;
  return {
    currency: typeof p.currency === 'string' && p.currency ? p.currency : DEFAULT_PREFERENCES.currency,
    targets: { ...DEFAULT_PREFERENCES.targets, ...(p.targets ?? {}) },
    today: Object.fromEntries(
      (Object.keys(DEFAULT_PREFERENCES.today) as TodayWidget[]).map((k) => [k, p.today?.[k] ?? DEFAULT_PREFERENCES.today[k]]),
    ) as Preferences['today'],
  };
}

export function usePreferences() {
  const { user } = useAuth();
  const uid = user?.uid;
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [isLoading, setIsLoading] = useState(true);
  // Always holds the newest optimistic state so back-to-back saves build on each other.
  const latest = useRef<Preferences>(DEFAULT_PREFERENCES);
  // Saves are sent one at a time, in order, so an older PATCH can never land last.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);

  useEffect(() => {
    if (!uid) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    apiFetch<{ preferences?: unknown }>('/users/me')
      .then((doc) => {
        // Don't clobber edits made while the initial load was in flight.
        if (cancelled || pending.current > 0) return;
        latest.current = withDefaults(doc.preferences);
        setPreferences(latest.current);
      })
      .catch((err) => console.error('Failed to load preferences:', err))
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [uid]);

  /**
   * Optimistically applies `next` (or `next(latest)`), saves it, and rolls back (then
   * rethrows) on failure.
   */
  const save = useCallback((next: Preferences | ((prev: Preferences) => Preferences)) => {
    const previous = latest.current;
    const value = typeof next === 'function' ? next(previous) : next;
    latest.current = value;
    setPreferences(value);
    pending.current++;
    const run = queue.current.then(async () => {
      try {
        await apiFetch('/users/me', { method: 'PATCH', body: JSON.stringify({ preferences: value }) });
      } catch (err) {
        // Only roll back if nothing newer has been applied on top of this change.
        if (latest.current === value) {
          latest.current = previous;
          setPreferences(previous);
        }
        throw err;
      } finally {
        pending.current--;
      }
    });
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  return { preferences, isLoading, save };
}
