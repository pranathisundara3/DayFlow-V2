import { hasNativeBridge, nativeExtract, nativeOcr, nativeStatus, nativeTranscribe } from './native-bridge';
import { browserSttAvailable } from './browser-stt';
import { ALLOWED_ACTIONS, extractWithRules, normalizeNativeActions, rulesExtractor } from './smart-capture';
import { toDateKey } from '@/lib/quick-add-parse';
import type { ExtractContext, Extractor, NativeStatus, OnDeviceEngines, ProposedAction } from './types';

let cached: Promise<NativeStatus | null> | null = null;

/** `ondevice_status` is cached; pass refresh=true after downloading/deleting a model. */
export function getNativeStatus(refresh = false): Promise<NativeStatus | null> {
  if (!hasNativeBridge()) return Promise.resolve(null);
  if (!cached || refresh) cached = nativeStatus();
  return cached;
}

const nativeExtractor: Extractor = {
  source: 'native',
  async extract(text: string, ctx: ExtractContext): Promise<ProposedAction[]> {
    const raw = await nativeExtract(text, ctx.today, ctx.allowed);
    if (!raw) return [];
    return normalizeNativeActions(raw, ctx.today).filter((a) => ctx.allowed.includes(a.kind));
  },
};

/** Best engine per capability: native > browser > rules. */
export async function getEngines(refresh = false): Promise<OnDeviceEngines> {
  const bridge = hasNativeBridge();
  const ns = await getNativeStatus(refresh);
  const engines: OnDeviceEngines = {
    nativeBridge: bridge,
    models: ns?.models ?? [],
    extractor: rulesExtractor,
    status: {
      stt: { available: false, source: null },
      extract: { available: true, source: 'rules', note: 'Simple rules that run offline. They are not an AI model.' },
      ocr: { available: false, source: null, note: 'Needs the DayFlow app (on-device OCR)' },
    },
  };

  if (ns?.stt) {
    engines.stt = { source: 'native', live: false, transcribe: nativeTranscribe };
    engines.status.stt = { available: true, source: 'native' };
  } else if (browserSttAvailable()) {
    engines.stt = { source: 'browser', live: true };
    engines.status.stt = { available: true, source: 'browser', note: 'Usually needs internet; not on-device.' };
  } else {
    engines.status.stt = { available: false, source: null, note: bridge ? 'Download the speech model to dictate offline.' : 'Not supported in this browser.' };
  }

  if (ns?.extract) {
    engines.extractor = nativeExtractor;
    engines.status.extract = { available: true, source: 'native' };
  }
  if (ns?.ocr) {
    engines.ocr = { source: 'native', recognize: nativeOcr };
    engines.status.ocr = { available: true, source: 'native' };
  } else if (bridge) {
    engines.status.ocr.note = 'Download the OCR model to read photos on-device.';
  }
  return engines;
}

export interface UnderstandResult { actions: ProposedAction[]; source: 'native' | 'rules'; nativeTried: boolean }

/** Native extractor first; falls back to rules when it returns nothing or fails. */
export async function understand(text: string, engines: OnDeviceEngines, now = new Date()): Promise<UnderstandResult> {
  const ctx: ExtractContext = { today: toDateKey(now), now, allowed: ALLOWED_ACTIONS };
  let nativeTried = false;
  if (engines.extractor.source === 'native') {
    nativeTried = true;
    try {
      const actions = await engines.extractor.extract(text, ctx);
      if (actions.length) return { actions, source: 'native', nativeTried };
    } catch { /* fall through to rules */ }
  }
  return { actions: extractWithRules(text, now), source: 'rules', nativeTried };
}
