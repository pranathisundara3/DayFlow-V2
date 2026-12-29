import { isNative } from './env';

// Thin wrapper over the Tauri notification plugin WITHOUT importing @tauri-apps/api: commands and argument shapes
// are copied from @tauri-apps/plugin-notification 2.8.1 (dist-js/index.js + the Rust/Kotlin command handlers).
// Outside Tauri it falls back to the Web Notification API, which can only show a notification right now.

export const REMINDER_CHANNEL_ID = 'reminders';
const DENIED_KEY = 'dayflow-notif-denied';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): Invoke | null {
  if (!isNative()) return null;
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
  return internals?.invoke ? internals.invoke.bind(internals) : null;
}

export interface ScheduledNotification {
  id: number; // positive 31-bit integer (the plugin takes an i32)
  title: string;
  body: string;
  at: number; // epoch ms, must be in the future
}

export function wasPermissionDenied(): boolean {
  try {
    return localStorage.getItem(DENIED_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberDenied(denied: boolean) {
  try {
    if (denied) localStorage.setItem(DENIED_KEY, '1');
    else localStorage.removeItem(DENIED_KEY);
  } catch {
    // ignore
  }
}

/** Resolves true when notifications may be shown. Asks the OS at most once: a denial is remembered. */
export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    const invoke = tauriInvoke();
    if (invoke) {
      const granted = (await invoke('plugin:notification|is_permission_granted')) as boolean | null;
      if (granted === true) {
        rememberDenied(false);
        return true;
      }
      if (granted === false || wasPermissionDenied()) return false;
      const result = (await invoke('plugin:notification|request_permission')) as string;
      rememberDenied(result !== 'granted');
      return result === 'granted';
    }
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied' || wasPermissionDenied()) return false;
    const result = await Notification.requestPermission();
    rememberDenied(result !== 'granted');
    return result === 'granted';
  } catch {
    return false;
  }
}

/** Android needs a channel before any notification can show. No-op elsewhere. */
export async function createReminderChannel(): Promise<void> {
  const invoke = tauriInvoke();
  if (!invoke) return;
  try {
    // importance 4 = High (Importance enum: None 0, Min 1, Low 2, Default 3, High 4)
    await invoke('plugin:notification|create_channel', {
      id: REMINDER_CHANNEL_ID,
      name: 'Reminders',
      description: 'Agenda reminders',
      importance: 4,
      vibration: true,
    });
  } catch {
    // desktop has no channels
  }
}

/** Schedules (or replaces, same id) a notification at a future time. Native only; returns false if unsupported. */
export async function scheduleNotification(n: ScheduledNotification): Promise<boolean> {
  const invoke = tauriInvoke();
  if (!invoke) return false;
  try {
    await invoke('plugin:notification|notify', {
      options: {
        id: n.id,
        channelId: REMINDER_CHANNEL_ID,
        title: n.title,
        body: n.body,
        schedule: { at: { date: new Date(n.at).toISOString(), repeating: false, allowWhileIdle: true } },
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelNotifications(ids: number[]): Promise<void> {
  const invoke = tauriInvoke();
  if (!invoke || ids.length === 0) return;
  try {
    await invoke('plugin:notification|cancel', { notifications: ids });
  } catch {
    // desktop does not support scheduled notifications
  }
}

/** Ids of notifications the OS still has pending, or null when it cannot be listed. */
export async function pendingNotificationIds(): Promise<number[] | null> {
  const invoke = tauriInvoke();
  if (!invoke) return null;
  try {
    const list = (await invoke('plugin:notification|get_pending')) as Array<{ id: number }> | null;
    return Array.isArray(list) ? list.map((p) => p.id) : null;
  } catch {
    return null;
  }
}

/** Shows a notification immediately (test button, or reminders while the browser tab is open). */
export async function showNotificationNow(title: string, body: string): Promise<boolean> {
  try {
    const invoke = tauriInvoke();
    if (invoke) {
      await invoke('plugin:notification|notify', { options: { channelId: REMINDER_CHANNEL_ID, title, body } });
      return true;
    }
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
    new Notification(title, { body });
    return true;
  } catch {
    return false;
  }
}
