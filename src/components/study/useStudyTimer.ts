'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { todayKey } from '@/lib/study';

export const TIMER_STORAGE_KEY = 'dayflow-study-timer';

export type TimerStatus = 'idle' | 'running' | 'paused';

export interface TimerState {
  status: TimerStatus;
  subjectId: string | null;
  subject: string;
  topicId: string | null;
  /** YYYY-MM-DD the session was started on. */
  startDay: string;
  /** Focused ms from completed running stretches. */
  accumulatedMs: number;
  /** Epoch ms when the current running stretch began (running only). */
  resumedAt: number | null;
  /** Paused ms from completed pauses. */
  pausedMs: number;
  /** Epoch ms when the current pause began (paused only). */
  pausedAt: number | null;
}

export interface TimerTarget {
  subjectId: string | null;
  subject: string;
  topicId: string | null;
}

const IDLE: TimerState = {
  status: 'idle',
  subjectId: null,
  subject: '',
  topicId: null,
  startDay: '',
  accumulatedMs: 0,
  resumedAt: null,
  pausedMs: 0,
  pausedAt: null,
};

function load(): TimerState {
  try {
    const raw = localStorage.getItem(TIMER_STORAGE_KEY);
    if (!raw) return IDLE;
    const p = JSON.parse(raw) as Partial<TimerState>;
    if (p.status !== 'running' && p.status !== 'paused') return IDLE;
    if (p.status === 'running' && typeof p.resumedAt !== 'number') return IDLE;
    if (p.status === 'paused' && typeof p.pausedAt !== 'number') return IDLE;
    return {
      status: p.status,
      subjectId: p.subjectId ?? null,
      subject: String(p.subject ?? ''),
      topicId: p.topicId ?? null,
      startDay: String(p.startDay || todayKey()),
      accumulatedMs: Math.max(0, Number(p.accumulatedMs) || 0),
      resumedAt: p.resumedAt ?? null,
      pausedMs: Math.max(0, Number(p.pausedMs) || 0),
      pausedAt: p.pausedAt ?? null,
    };
  } catch {
    return IDLE;
  }
}

function persist(state: TimerState) {
  try {
    if (state.status === 'idle') localStorage.removeItem(TIMER_STORAGE_KEY);
    else localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable: the timer still works for this page view */
  }
}

/** Focus timer that counts only active time and survives reloads. Elapsed is always derived from Date.now(). */
export function useStudyTimer() {
  const [state, setState] = useState<TimerState>(IDLE);
  const [now, setNow] = useState(() => Date.now());
  const [ready, setReady] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const restored = load();
    setState(restored);
    setNow(Date.now());
    setReady(true);
  }, []);

  const commit = useCallback((next: TimerState) => {
    stateRef.current = next;
    setState(next);
    setNow(Date.now());
    persist(next);
  }, []);

  useEffect(() => {
    if (state.status === 'idle') return;
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [state.status]);

  // Keep several tabs in agreement.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === TIMER_STORAGE_KEY) {
        const next = load();
        stateRef.current = next;
        setState(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const start = useCallback(
    (target: TimerTarget) => {
      if (stateRef.current.status !== 'idle') return;
      const t = Date.now();
      commit({ ...IDLE, ...target, status: 'running', startDay: todayKey(), resumedAt: t });
    },
    [commit],
  );

  const pause = useCallback(() => {
    const s = stateRef.current;
    if (s.status !== 'running' || s.resumedAt === null) return;
    const t = Date.now();
    commit({ ...s, status: 'paused', accumulatedMs: s.accumulatedMs + (t - s.resumedAt), resumedAt: null, pausedAt: t });
  }, [commit]);

  const resume = useCallback(() => {
    const s = stateRef.current;
    if (s.status !== 'paused' || s.pausedAt === null) return;
    const t = Date.now();
    commit({ ...s, status: 'running', pausedMs: s.pausedMs + (t - s.pausedAt), pausedAt: null, resumedAt: t });
  }, [commit]);

  const reset = useCallback(() => commit(IDLE), [commit]);

  const focusedMs = state.accumulatedMs + (state.status === 'running' && state.resumedAt !== null ? Math.max(0, now - state.resumedAt) : 0);
  const pausedMs = state.pausedMs + (state.status === 'paused' && state.pausedAt !== null ? Math.max(0, now - state.pausedAt) : 0);

  /** Snapshot of the exact values at this instant, for saving. */
  const snapshot = useCallback(() => {
    const s = stateRef.current;
    const t = Date.now();
    return {
      ...s,
      focusedMs: s.accumulatedMs + (s.status === 'running' && s.resumedAt !== null ? Math.max(0, t - s.resumedAt) : 0),
      pausedMs: s.pausedMs + (s.status === 'paused' && s.pausedAt !== null ? Math.max(0, t - s.pausedAt) : 0),
    };
  }, []);

  return { state, status: state.status, ready, focusedMs, pausedMs, start, pause, resume, reset, snapshot };
}
