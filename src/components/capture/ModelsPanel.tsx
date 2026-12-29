'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, Download, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { listenDownloadProgress, nativeDeleteModel, nativeDownloadModel, type DownloadProgress } from '@/lib/ondevice/native-bridge';
import type { OnDeviceEngines } from '@/lib/ondevice/types';

/** Only rendered when the native bridge exists. */
export function ModelsPanel({ engines, onChanged }: { engines: OnDeviceEngines; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>({});
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let off = () => {};
    let dead = false;
    void listenDownloadProgress((p) => setProgress((x) => ({ ...x, [p.id]: p }))).then((u) => { if (dead) u(); else off = u; });
    return () => { dead = true; off(); };
  }, []);

  if (!engines.nativeBridge) return null;

  const run = async (id: string, fn: (id: string) => Promise<boolean>, failMsg: string) => {
    setBusy(id); setMsg(null);
    const ok = await fn(id);
    if (!ok) setMsg(failMsg);
    setBusy(null); onChanged();
  };

  return (
    <div className="rounded-2xl border border-border/60 bg-background/50">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between min-h-11 px-4 py-2 text-sm font-medium" aria-expanded={open}>
        On-device models
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-2 px-4 pb-3">
          {engines.models.length === 0 && <p className="text-xs text-muted-foreground">No on-device models are listed yet. Everything still works with simple offline rules; models just make it smarter.</p>}
          {engines.models.map((m) => {
            const p = progress[m.id];
            const pct = p && p.totalMb > 0 ? Math.round((p.receivedMb / p.totalMb) * 100) : null;
            return (
              <div key={m.id} className="flex items-center justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.id}</p>
                  <p className="text-xs text-muted-foreground">{m.kind} · {m.sizeMb} MB · {m.installed ? 'ready' : 'not downloaded yet'}{busy === m.id && pct !== null ? ` · ${pct}%` : ''}</p>
                </div>
                {m.installed ? (
                  <Button size="icon" variant="outline" className="h-10 w-10 shrink-0" disabled={busy !== null} onClick={() => run(m.id, nativeDeleteModel, `Could not delete ${m.id}.`)} aria-label={`Delete ${m.id}`}>
                    {busy === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  </Button>
                ) : (
                  <Button size="icon" className="h-10 w-10 shrink-0" disabled={busy !== null} onClick={() => run(m.id, nativeDownloadModel, `Could not download ${m.id}.`)} aria-label={`Download ${m.id}`}>
                    {busy === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  </Button>
                )}
              </div>
            );
          })}
          {msg && <p className="text-xs text-destructive">{msg}</p>}
        </div>
      )}
    </div>
  );
}
