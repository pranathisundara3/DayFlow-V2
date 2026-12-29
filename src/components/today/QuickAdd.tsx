'use client';

import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { parseQuickAdd } from '@/lib/quick-add-parse';
import { useToast } from '@/hooks/use-toast';
import { useOfflineDb } from '@/hooks/use-synced-collection';
import { AGENDA_COLLECTION, type AgendaFields } from '@/lib/offline/agenda';

interface QuickAddProps {
  date: string;
  onAdded: () => void;
}

function formatTime(time: string): string {
  const [h, m] = time.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function QuickAdd({ date, onAdded }: QuickAddProps) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const db = useOfflineDb();
  const collection = db ? db.collection<AgendaFields>(AGENDA_COLLECTION) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy || !collection) return;
    const parsed = parseQuickAdd(text, new Date(), date);
    const target = parsed.date ?? date;
    setBusy(true);
    try {
      await collection.put({ date: target, title: parsed.title.slice(0, 200), done: false, ...(parsed.time ? { time: parsed.time } : {}) });
      const [y, m, d] = target.split('-').map(Number);
      const label = new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
      toast({ title: `Added "${parsed.title}" · ${label}${parsed.time ? ` · ${formatTime(parsed.time)}` : ''}` });
      setText('');
      onAdded();
    } catch (err) {
      toast({ variant: 'destructive', title: 'Could not add that', description: err instanceof Error ? err.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex items-center gap-2" role="search" aria-label="Quick add">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={240}
        placeholder="Add anything: dentist tue 4pm"
        aria-label="Add anything"
        className="pill-input min-w-0 flex-1"
      />
      <button
        type="submit"
        disabled={busy || !text.trim() || !collection}
        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-95 disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add
      </button>
    </form>
  );
}
