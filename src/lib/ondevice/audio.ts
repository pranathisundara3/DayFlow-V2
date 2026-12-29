export type RecorderErrorCode = 'unsupported' | 'denied' | 'no-mic' | 'failed';
export class RecorderError extends Error {
  code: RecorderErrorCode;
  constructor(code: RecorderErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export const MAX_RECORD_SECONDS = 60;
const TARGET_RATE = 16000;

export interface RecordingResult { blob: Blob; base64: string; seconds: number }

export interface RecorderHandle {
  /** Stops and resolves with the 16 kHz mono WAV. */
  stop(): Promise<RecordingResult>;
  /** Discards everything. */
  cancel(): void;
}

export interface RecorderOptions {
  /** 0..1 level, ~15 times/s. */
  onLevel?: (level: number) => void;
  /** Called when the 60 s cap auto-stops; the result is delivered here. */
  onAutoStop?: (r: RecordingResult | null, err?: Error) => void;
}

export function canRecord(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
}

export async function startRecording(opts: RecorderOptions = {}): Promise<RecorderHandle> {
  if (!canRecord()) throw new RecorderError('unsupported', 'Recording is not supported in this browser or webview.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new RecorderError('denied', 'Microphone permission was denied.');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new RecorderError('no-mic', 'No microphone was found.');
    throw new RecorderError('failed', 'Could not open the microphone.');
  }

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };

  // Level meter
  let ctx: AudioContext | null = null;
  let raf = 0;
  let meterTimer: ReturnType<typeof setInterval> | null = null;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC();
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    src.connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    meterTimer = setInterval(() => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
      opts.onLevel?.(Math.min(1, Math.sqrt(sum / buf.length) * 3));
    }, 66);
  } catch { /* meter is optional */ }

  const started = Date.now();
  let finished = false;
  const cleanup = () => {
    if (meterTimer) clearInterval(meterTimer);
    cancelAnimationFrame(raf);
    stream.getTracks().forEach((t) => t.stop());
    void ctx?.close().catch(() => {});
    opts.onLevel?.(0);
  };

  const finish = (): Promise<RecordingResult> =>
    new Promise((resolve, reject) => {
      if (finished) return reject(new RecorderError('failed', 'Recording already finished.'));
      finished = true;
      clearTimeout(cap);
      recorder.onstop = async () => {
        cleanup();
        try {
          const raw = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (!raw.size) throw new RecorderError('failed', 'Nothing was recorded.');
          const wav = await blobToWav16kMono(raw);
          resolve({ blob: wav, base64: await blobToBase64(wav), seconds: (Date.now() - started) / 1000 });
        } catch (e) { reject(e); }
      };
      if (recorder.state !== 'inactive') recorder.stop(); else recorder.onstop?.(new Event('stop'));
    });

  const cap = setTimeout(() => {
    if (finished) return;
    finish().then((r) => opts.onAutoStop?.(r)).catch((e) => opts.onAutoStop?.(null, e));
  }, MAX_RECORD_SECONDS * 1000);

  recorder.start(250);
  return {
    stop: finish,
    cancel() {
      if (finished) return;
      finished = true;
      clearTimeout(cap);
      recorder.onstop = null;
      if (recorder.state !== 'inactive') recorder.stop();
      cleanup();
    },
  };
}

/** Decodes any browser-supported audio blob and returns 16 kHz mono 16-bit PCM WAV. */
export async function blobToWav16kMono(blob: Blob): Promise<Blob> {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  } finally {
    void ctx.close().catch(() => {});
  }
  const length = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const off = new OfflineAudioContext(1, length, TARGET_RATE);
  const src = off.createBufferSource();
  src.buffer = decoded; // multi-channel input is down-mixed to mono by the destination
  src.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();
  return encodeWav(rendered.getChannelData(0), TARGET_RATE);
}

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error('Could not read data.'));
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.readAsDataURL(blob);
  });
}
