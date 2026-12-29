import type { NativeStatus, ModelInfo } from './types';

interface TauriInternals {
  invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  transformCallback?: (cb: (e: unknown) => void, once?: boolean) => number;
}

function internals(): TauriInternals | null {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return null;
  const t = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  return t && typeof t.invoke === 'function' ? t : null;
}

export function hasNativeBridge(): boolean {
  return internals() !== null;
}

/** Calls a Tauri command. Returns null (never throws) when not in Tauri or the command fails/is missing. */
export async function nativeInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  const t = internals();
  if (!t) return null;
  try {
    return (await t.invoke(cmd, args)) as T;
  } catch {
    return null;
  }
}

export async function nativeStatus(): Promise<NativeStatus | null> {
  const s = await nativeInvoke<Partial<NativeStatus>>('ondevice_status');
  if (!s || typeof s !== 'object') return null;
  return {
    stt: s.stt === true,
    ocr: s.ocr === true,
    extract: s.extract === true,
    models: Array.isArray(s.models) ? (s.models as ModelInfo[]) : [],
  };
}

export async function nativeDownloadModel(id: string): Promise<boolean> {
  return (await nativeInvoke<unknown>('ondevice_model_download', { id })) !== null;
}

export async function nativeDeleteModel(id: string): Promise<boolean> {
  return (await nativeInvoke<unknown>('ondevice_model_delete', { id })) !== null;
}

export async function nativeTranscribe(wavBase64: string, language: string): Promise<string | null> {
  const r = await nativeInvoke<{ text?: string }>('ondevice_stt_transcribe', { wavBase64, language });
  return r && typeof r.text === 'string' ? r.text : null;
}

export async function nativeOcr(imageBase64: string): Promise<string | null> {
  const r = await nativeInvoke<{ text?: string }>('ondevice_ocr', { imageBase64 });
  return r && typeof r.text === 'string' ? r.text : null;
}

export async function nativeExtract(text: string, today: string, schema: string[]): Promise<unknown[] | null> {
  const r = await nativeInvoke<{ actions?: unknown[] }>('ondevice_extract', { text, today, schema });
  return r && Array.isArray(r.actions) ? r.actions : null;
}

export interface DownloadProgress { id: string; receivedMb: number; totalMb: number }

/**
 * Subscribes to the `ondevice://download` Tauri event without @tauri-apps/api, using the
 * `plugin:event|listen` command. Returns an unsubscribe fn (no-op when unavailable).
 */
export async function listenDownloadProgress(cb: (p: DownloadProgress) => void): Promise<() => void> {
  const t = internals();
  if (!t || !t.transformCallback) return () => {};
  try {
    const handler = t.transformCallback((e) => {
      const payload = (e as { payload?: DownloadProgress }).payload;
      if (payload && typeof payload.id === 'string') cb(payload);
    });
    const eventId = (await t.invoke('plugin:event|listen', {
      event: 'ondevice://download',
      target: { kind: 'Any' },
      handler,
    })) as number;
    return () => {
      void t.invoke('plugin:event|unlisten', { event: 'ondevice://download', eventId }).catch(() => {});
    };
  } catch {
    return () => {};
  }
}
