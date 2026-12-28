'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch } from '@/lib/api-client';

export type TodayWidget = 'water' | 'plan' | 'money' | 'tasks';

export interface Preferences {
  currency: string;
  targets: { sleepHours: number; steps: number; studyMinutes: number; activeMinutes: number };
  today: Record<TodayWidget, boolean>;
}

export const TODAY_WIDGETS: { id: TodayWidget; label: string }[] = [
  { id: 'water', label: 'Water' },
  { id: 'plan', label: "Today's plan" },
  { id: 'money', label: 'Money' },
  { id: 'tasks', label: 'Priorities and to-dos' },
];

export const CURRENCIES = ['$', '€', '£', '₹', '¥', '₩', 'A$', 'C$'];

export const DEFAULT_PREFERENCES: Preferences = {
  currency: '$',
  targets: { sleepHours: 8, steps: 8000, studyMinutes: 60, activeMinutes: 30 },
  today: { water: true, plan: true, money: true, tasks: true },
};

// Fills any missing key so older accounts (empty preferences) keep working.
export function withDefaults(raw: unknown): Preferences {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Preferences>;
  return {
    currency: typeof p.currency === 'string' && p.currency ? p.currency : DEFAULT_PREFERENCES.currency,
    targets: { ...DEFAULT_PREFERENCES.targets, ...(p.targets ?? {}) },
    today: { ...DEFAULT_PREFERENCES.today, ...(p.today ?? {}) },
  };
}

export function usePreferences() {
  const { user } = useAuth();
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    apiFetch<{ preferences?: unknown }>('/users/me')
      .then((doc) => {
        if (!cancelled) setPreferences(withDefaults(doc.preferences));
      })
      .catch((err) => console.error('Failed to load preferences:', err))
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  /** Optimistically applies `next`, saves it, and rolls back (then rethrows) on failure. */
  const save = useCallback(
    async (next: Preferences) => {
      const previous = preferences;
      setPreferences(next);
      try {
        await apiFetch('/users/me', { method: 'PATCH', body: JSON.stringify({ preferences: next }) });
      } catch (err) {
        setPreferences(previous);
        throw err;
      }
    },
    [preferences],
  );

  return { preferences, isLoading, save };
}
