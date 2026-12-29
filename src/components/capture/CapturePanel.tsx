'use client';

import { useRef, useState } from 'react';
import { Camera, Loader2, Mic, Sparkles, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useOnDeviceEngines } from '@/lib/ondevice/use-engines';
import { understand } from '@/lib/ondevice/registry';
import { applyAction } from '@/lib/ondevice/actions';
import { blobToBase64 } from '@/lib/ondevice/audio';
import type { ProposedAction } from '@/lib/ondevice/types';
import { EngineStatusStrip } from './EngineStatusStrip';
import { ModelsPanel } from './ModelsPanel';
import { ProposalCard, type ProposalStatus } from './ProposalCard';
import { useVoiceInput } from './use-voice-input';

interface Item { action: ProposedAction; status: ProposalStatus; error?: string }

/** Downscales a photo so the base64 payload sent to the native OCR stays small. */
async function imageToBase64(file: File, maxSide = 1600): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.85));
  return blobToBase64(blob);
}

export function CapturePanel() {
  const { engines, loading, refresh } = useOnDeviceEngines();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [working, setWorking] = useState<null | 'understand' | 'ocr'>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const append = (t: string) => setText((cur) => (cur.trim() ? `${cur.trim()}\n${t}` : t));
  const voice = useVoiceInput(engines, (t, src) => { append(t); setNote(src === 'native' ? 'Transcribed on-device.' : 'Transcribed by the browser speech service (usually online).'); });
  const listening = voice.state === 'listening';
  const sttOk = !!engines?.stt;
  const ocrHint = engines?.nativeBridge ? 'Photo reading isn\'t downloaded yet (optional).' : 'Photo reading needs the DayFlow app (optional).';

  const onUnderstand = async () => {
    if (!engines || !text.trim()) return;
    setWorking('understand');
    try {
      const r = await understand(text, engines);
      setItems(r.actions.map((action) => ({ action, status: 'pending' as const })));
      setNote(r.source === 'native' ? 'Understood by the on-device model.' : r.nativeTried ? 'The on-device model found nothing, so simple rules were used.' : 'Understood with simple offline rules (not an AI model).');
    } catch {
      toast({ title: 'Could not understand that', description: 'Please try again.', variant: 'destructive' });
    }
    setWorking(null);
  };

  const onPhoto = async (file?: File) => {
    if (!file || !engines?.ocr) return;
    setWorking('ocr');
    try {
      const out = await engines.ocr.recognize(await imageToBase64(file));
      if (out && out.trim()) { append(out.trim()); setNote('Text read on-device from the photo. Check it before adding.'); }
      else toast({ title: 'No text found', description: 'The on-device OCR returned nothing for that photo.', variant: 'destructive' });
    } catch { toast({ title: 'Could not read the photo', variant: 'destructive' }); }
    setWorking(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const patch = (i: number, p: Partial<Item>) => setItems((cur) => cur && cur.map((it, j) => (j === i ? { ...it, ...p } : it)));

  const add = async (i: number): Promise<boolean> => {
    const it = items?.[i];
    if (!it) return false;
    patch(i, { status: 'saving', error: undefined });
    try {
      await applyAction(it.action);
      patch(i, { status: 'done' });
      return true;
    } catch (e) {
      patch(i, { status: 'error', error: e instanceof Error ? e.message : 'Could not save.' });
      return false;
    }
  };

  const addAll = async () => {
    if (!items) return;
    let ok = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if ((it.status === 'pending' || it.status === 'error') && !it.action.unsupported && await add(i)) ok++;
    }
    toast({ title: ok ? `Added ${ok} item${ok === 1 ? '' : 's'}` : 'Nothing was added', variant: ok ? undefined : 'destructive' });
  };

  const addable = items?.filter((it) => (it.status === 'pending' || it.status === 'error') && !it.action.unsupported).length ?? 0;
  const bars = 12;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4">
      <section className="today-card space-y-3">
        <h1 className="text-lg font-semibold">Capture</h1>
        <p className="text-sm text-muted-foreground">Say, type or photograph something. DayFlow suggests what to add, and nothing is saved until you confirm.</p>
        <EngineStatusStrip engines={engines} />

        <div className="relative">
          <textarea
            value={listening && voice.partial ? `${text}${text ? '\n' : ''}${voice.partial}` : text}
            onChange={(e) => setText(e.target.value)}
            readOnly={listening}
            rows={5}
            placeholder={'e.g. "dentist tomorrow 4pm and spent 250 on lunch"'}
            className="pill-input !rounded-2xl min-h-[120px] resize-y"
            aria-label="What do you want to capture?"
          />
        </div>

        {listening && (
          <div className="flex items-center gap-3" role="status" aria-live="polite">
            <div className="flex h-8 items-end gap-0.5" aria-hidden>
              {Array.from({ length: bars }).map((_, i) => (
                <span key={i} className="w-1 rounded-full bg-primary transition-all" style={{ height: `${Math.max(12, Math.min(100, voice.level * 100 * (0.5 + ((i * 7) % 5) / 5)))}%` }} />
              ))}
            </div>
            <span className="text-xs text-muted-foreground">{engines?.stt?.source === 'browser' ? 'Listening via browser…' : 'Recording (max 60 s)…'}</span>
            <button type="button" onClick={voice.cancel} className="ml-auto min-h-10 px-2 text-xs text-muted-foreground underline">Cancel</button>
          </div>
        )}
        {voice.state === 'transcribing' && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />Transcribing on-device…</p>}
        {voice.error && <p className="text-xs text-destructive">{voice.error}</p>}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="round-btn !h-10 !w-10"
            disabled={!sttOk || voice.state === 'transcribing'}
            onClick={() => (listening ? void voice.stop() : void voice.start())}
            aria-label={listening ? 'Stop recording' : 'Start voice input'}
            title={sttOk ? undefined : 'Speech input is not available here'}
          >
            {listening ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void onPhoto(e.target.files?.[0])} />
          <button
            type="button"
            className="round-btn !h-10 !w-10"
            disabled={!engines?.ocr || working === 'ocr'}
            onClick={() => fileRef.current?.click()}
            aria-label="Read text from a photo"
            title={engines?.ocr ? undefined : ocrHint}
          >
            {working === 'ocr' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
          </button>
          {!loading && !engines?.ocr && <span className="text-xs text-muted-foreground">{ocrHint}</span>}

          <div className="ml-auto flex gap-2">
            {text && <Button variant="ghost" className="h-10" onClick={() => { setText(''); setItems(null); setNote(null); }}><X className="mr-1 h-4 w-4" />Clear</Button>}
            <Button onClick={onUnderstand} disabled={!text.trim() || !engines || working !== null || listening}>
              {working === 'understand' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}Understand
            </Button>
          </div>
        </div>
        {!sttOk && !loading && <p className="text-xs text-muted-foreground">{engines?.status.stt.note}</p>}
        {engines?.stt?.source === 'browser' && <p className="text-xs text-muted-foreground">Voice uses your browser&apos;s speech service, which usually needs internet. {engines.nativeBridge ? 'Download the Whistle model under On-device models for private, offline speech.' : 'Install the DayFlow app for on-device speech.'}</p>}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </section>

      {items && (
        <section className="space-y-3" aria-label="Proposals">
          {items.length === 0 ? (
            <div className="today-card text-sm text-muted-foreground">Nothing recognised. Try a day or time (&quot;dentist tue 4pm&quot;), an amount (&quot;spent 250 on lunch&quot;) or start with &quot;note&quot;.</div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{items.length} suggestion{items.length === 1 ? '' : 's'}</h2>
                {addable > 1 && <Button className="h-10" onClick={addAll}>Add all ({addable})</Button>}
              </div>
              {items.map((it, i) => (
                <ProposalCard
                  key={it.action.id}
                  action={it.action}
                  status={it.status}
                  error={it.error}
                  onChange={(a) => patch(i, { action: a })}
                  onAdd={async () => { if (await add(i)) toast({ title: 'Added' }); else toast({ title: 'Could not add', variant: 'destructive' }); }}
                  onSkip={() => patch(i, { status: 'skipped' })}
                />
              ))}
            </>
          )}
        </section>
      )}

      {engines?.nativeBridge && <ModelsPanel engines={engines} onChanged={() => void refresh(true)} />}
    </div>
  );
}
