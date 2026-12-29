'use client';

import { useEffect, useRef } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { useSyncedCollection } from '@/hooks/use-synced-collection';
import { AGENDA_COLLECTION, type AgendaFields } from '@/lib/offline/agenda';
import { isNative } from '@/lib/native/env';
import { createReminderChannel, ensureNotificationPermission } from '@/lib/native/notifications';
import { clearAllReminders, reconcileReminders, type ReminderItem } from '@/lib/native/reminders';

/** Keeps native reminder notifications in step with the agenda. Renders nothing; a no-op outside the Tauri app. */
export function NativeBoot() {
  if (!isNative()) return null;
  return <NativeReminders />;
}

function NativeReminders() {
  const { user } = useAuth();
  const { items, loading } = useSyncedCollection<AgendaFields>(AGENDA_COLLECTION);
  const ready = useRef(false);
  const latest = useRef<ReminderItem[]>([]);
  latest.current = items;

  // Permission + channel once per signed-in session.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      const granted = await ensureNotificationPermission();
      if (granted) await createReminderChannel();
      if (cancelled || !granted) return;
      ready.current = true;
      await reconcileReminders(latest.current, { verify: true });
    })();
    return () => {
      cancelled = true;
      ready.current = false;
    };
  }, [user]);

  // Sign-out: drop scheduled reminders so the next user does not see them.
  const hadUser = useRef(false);
  useEffect(() => {
    if (user) hadUser.current = true;
    else if (hadUser.current) {
      hadUser.current = false;
      void clearAllReminders();
    }
  }, [user]);

  // Reconcile on every change (debounced).
  useEffect(() => {
    if (!user || loading) return;
    const timer = setTimeout(() => {
      if (ready.current) void reconcileReminders(items);
    }, 500);
    return () => clearTimeout(timer);
  }, [items, loading, user]);

  // And when the app comes back to the foreground.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && ready.current) void reconcileReminders(latest.current, { verify: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return null;
}
