/**
 * Browser SpeechRecognition fallback. HONEST NOTES:
 *  - Chromium/Safari implementations normally stream audio to a cloud service, so this
 *    usually needs internet and is NOT on-device.
 *  - It is missing in many webviews (Firefox, Android System WebView, Tauri WebView2/WKWebView variants).
 */
interface RecognitionLike {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
}

function ctor(): (new () => RecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function browserSttAvailable(): boolean {
  return ctor() !== null;
}

export const BROWSER_STT_CAVEAT =
  'Browser speech recognition usually sends audio to an online service, so it needs internet and is not on-device. It is unavailable in many app webviews.';

export interface BrowserSttSession {
  stop(): void;
  abort(): void;
}

export function startBrowserStt(opts: {
  language?: string;
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): BrowserSttSession | null {
  const C = ctor();
  if (!C) return null;
  const rec = new C();
  rec.lang = opts.language || (typeof navigator !== 'undefined' ? navigator.language : 'en-US') || 'en-US';
  rec.continuous = false;
  rec.interimResults = true;
  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const alt = e.results[i][0]?.transcript ?? '';
      if (e.results[i].isFinal) finalText += alt; else interim += alt;
    }
    opts.onPartial((finalText + interim).trim());
  };
  rec.onerror = (e) => {
    const map: Record<string, string> = {
      'not-allowed': 'Microphone permission was denied.',
      'service-not-allowed': 'Speech recognition is blocked here.',
      'no-speech': 'No speech was heard.',
      'audio-capture': 'No microphone was found.',
      network: 'Browser speech recognition needs internet and could not reach its service.',
    };
    opts.onError(map[e.error] ?? `Speech recognition error: ${e.error}`);
  };
  rec.onend = () => {
    if (finalText.trim()) opts.onFinal(finalText.trim());
    opts.onEnd();
  };
  try { rec.start(); } catch { return null; }
  return { stop: () => rec.stop(), abort: () => rec.abort() };
}
