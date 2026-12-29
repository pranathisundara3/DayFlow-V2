'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RecorderError, startRecording, type RecorderHandle } from '@/lib/ondevice/audio';
import { startBrowserStt, type BrowserSttSession } from '@/lib/ondevice/browser-stt';
import type { OnDeviceEngines } from '@/lib/ondevice/types';

export type VoiceState = 'idle' | 'listening' | 'transcribing';

/** Drives mic capture with whichever STT engine is available. Reports which engine really ran. */
export function useVoiceInput(engines: OnDeviceEngines | null, onText: (text: string, source: 'native' | 'browser') => void) {
  const [state, setState] = useState<VoiceState>('idle');
  const [level, setLevel] = useState(0);
  const [partial, setPartial] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<RecorderHandle | null>(null);
  const browser = useRef<BrowserSttSession | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  useEffect(() => () => { rec.current?.cancel(); browser.current?.abort(); }, []);

  const transcribeNative = useCallback(async (base64: string) => {
    setState('transcribing');
    const lang = (typeof navigator !== 'undefined' ? navigator.language : 'en').split('-')[0];
    try {
      const text = await engines?.stt?.transcribe?.(base64, lang);
      if (text && text.trim()) onTextRef.current(text.trim(), 'native');
      else setError('The on-device model did not return any text.');
    } catch { setError('On-device transcription failed.'); }
    setState('idle');
  }, [engines]);

  const start = useCallback(async () => {
    setError(null); setPartial('');
    const stt = engines?.stt;
    if (!stt) return;
    if (stt.source === 'browser') {
      const s = startBrowserStt({
        onPartial: setPartial,
        onFinal: (t) => onTextRef.current(t, 'browser'),
        onError: setError,
        onEnd: () => { setState('idle'); setPartial(''); },
      });
      if (!s) { setError('Browser speech recognition could not start.'); return; }
      browser.current = s; setState('listening');
      return;
    }
    try {
      rec.current = await startRecording({
        onLevel: setLevel,
        onAutoStop: (r, err) => { rec.current = null; if (r) void transcribeNative(r.base64); else { setState('idle'); if (err) setError(err.message); } },
      });
      setState('listening');
    } catch (e) {
      setError(e instanceof RecorderError ? e.message : 'Could not start recording.');
    }
  }, [engines, transcribeNative]);

  const stop = useCallback(async () => {
    if (browser.current) { browser.current.stop(); browser.current = null; return; }
    const h = rec.current; rec.current = null;
    if (!h) return;
    try { const r = await h.stop(); await transcribeNative(r.base64); }
    catch (e) { setState('idle'); setError(e instanceof Error ? e.message : 'Recording failed.'); }
  }, [transcribeNative]);

  const cancel = useCallback(() => {
    rec.current?.cancel(); rec.current = null;
    browser.current?.abort(); browser.current = null;
    setState('idle'); setPartial(''); setLevel(0);
  }, []);

  return { state, level, partial, error, start, stop, cancel };
}
