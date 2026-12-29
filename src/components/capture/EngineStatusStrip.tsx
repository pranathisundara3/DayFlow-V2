'use client';

import type { OnDeviceEngines } from '@/lib/ondevice/types';

function label(kind: 'stt' | 'extract' | 'ocr', e: OnDeviceEngines): string {
  const s = e.status[kind];
  if (!s.available) return 'unavailable';
  if (s.source === 'native') return 'on-device';
  if (s.source === 'browser') return 'browser (needs internet)';
  return kind === 'extract' ? 'rules (offline)' : 'unavailable';
}

export function EngineStatusStrip({ engines }: { engines: OnDeviceEngines | null }) {
  if (!engines) return <p className="text-xs text-muted-foreground">Checking what this device can do…</p>;
  const rows: [string, string, boolean][] = [
    ['Speech', label('stt', engines), engines.status.stt.available],
    ['Understanding', label('extract', engines), true],
    ['OCR', label('ocr', engines), engines.status.ocr.available],
  ];
  return (
    <ul className="flex flex-wrap gap-2 text-xs" aria-label="Engine status">
      {rows.map(([name, value, ok]) => (
        <li key={name} className="rounded-full border border-border/70 bg-background/70 px-3 py-1">
          <span className="text-muted-foreground">{name}: </span>
          <span className={ok ? 'font-medium text-foreground' : 'text-muted-foreground'}>{value}</span>
        </li>
      ))}
    </ul>
  );
}
