'use client';

import { useState } from 'react';
import { BookOpen, FileText, Notebook, Target, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SOURCE_LABEL, type SourceType } from '@/lib/rag/types';
import type { SearchHit } from '@/lib/rag/search';

const ICONS: Record<SourceType, LucideIcon> = { note: FileText, journal: Notebook, study: BookOpen, goal: Target };

export function Sources({ hits, used }: { hits: SearchHit[]; used: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (hits.length === 0) return null;
  const expanded = hits.find((h) => h.chunk.id === open);

  return (
    <div className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sources</h3>
      <ul className="flex flex-wrap gap-1.5">
        {hits.map((h, i) => {
          const Icon = ICONS[h.chunk.source];
          const active = open === h.chunk.id;
          const cited = used.includes(h.chunk.id);
          return (
            <li key={h.chunk.id} className="max-w-full">
              <button
                type="button"
                aria-expanded={active}
                aria-controls="ask-source-passage"
                onClick={() => setOpen(active ? null : h.chunk.id)}
                className={cn(
                  'flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active ? 'border-primary bg-primary/10 text-primary' : cited ? 'border-primary/40 bg-card hover:bg-muted' : 'border-border bg-card text-muted-foreground hover:bg-muted',
                )}
              >
                <span className="font-semibold tabular-nums">{i + 1}</span>
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="truncate">{h.chunk.title}</span>
                <span className="shrink-0 text-muted-foreground">· {SOURCE_LABEL[h.chunk.source]}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {expanded && (
        <blockquote id="ask-source-passage" className="animate-fade-up whitespace-pre-wrap break-words rounded-2xl border-l-2 border-primary/40 bg-muted/50 p-3 text-sm leading-relaxed text-foreground/90 motion-reduce:animate-none">
          {expanded.chunk.text}
        </blockquote>
      )}
    </div>
  );
}
