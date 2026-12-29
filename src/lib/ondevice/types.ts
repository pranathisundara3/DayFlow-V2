/** Where an engine actually runs. The UI must always report this honestly. */
export type EngineSource = 'native' | 'browser' | 'rules';

export type ActionKind = 'agenda' | 'expense' | 'note' | 'water';

export interface AgendaAction { kind: 'agenda'; title: string; date: string; time?: string }
export interface ExpenseAction { kind: 'expense'; amount: number; description: string; category: string; type: 'income' | 'expense'; /** YYYY-MM-DD, defaults to today */ date?: string }
export interface NoteAction { kind: 'note'; title: string; content: string }
export interface WaterAction { kind: 'water'; glasses: number }

export type ActionPayload = AgendaAction | ExpenseAction | NoteAction | WaterAction;

/** A proposed (not yet applied) action. `id` is stable per proposal for React keys. */
export type ProposedAction = ActionPayload & {
  id: string;
  confidence: number; // 0..1
  explain: string;
  /** Which engine produced it. */
  source: EngineSource;
  /** True when nothing can write this kind yet (e.g. water). */
  unsupported?: boolean;
};

export interface EngineStatus {
  available: boolean;
  source: EngineSource | null;
  /** Human-readable reason when unavailable or limited. */
  note?: string;
}

export interface SttOptions {
  language?: string;
  onPartial?: (text: string) => void;
  signal?: AbortSignal;
}

export interface SpeechToText {
  source: Exclude<EngineSource, 'rules'>;
  /** Native: transcribe a 16 kHz mono WAV. Browser engine ignores audio and listens live (see `live`). */
  transcribe?(wavBase64: string, language: string): Promise<string | null>;
  /** True when the engine listens to the mic by itself (browser SpeechRecognition). */
  live: boolean;
}

export interface ExtractContext {
  today: string; // YYYY-MM-DD
  now: Date;
  allowed: ActionKind[];
}

export interface Extractor {
  source: Exclude<EngineSource, 'browser'>;
  extract(text: string, ctx: ExtractContext): Promise<ProposedAction[]>;
}

export interface Ocr {
  source: 'native';
  recognize(imageBase64: string): Promise<string | null>;
}

export interface ModelInfo { id: string; kind: 'stt' | 'ocr' | 'extract' | string; sizeMb: number; installed: boolean }

export interface NativeStatus { stt: boolean; ocr: boolean; extract: boolean; models: ModelInfo[] }

export interface OnDeviceEngines {
  stt?: SpeechToText;
  extractor: Extractor; // rules always present
  ocr?: Ocr;
  /** True when running inside the Tauri shell. */
  nativeBridge: boolean;
  models: ModelInfo[];
  status: { stt: EngineStatus; extract: EngineStatus; ocr: EngineStatus };
}
