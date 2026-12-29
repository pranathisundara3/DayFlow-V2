'use client';

import { CalendarDays, Check, Droplets, Loader2, StickyNote, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { validateAction } from '@/lib/ondevice/actions';
import { EXPENSE_CATEGORIES } from '@/lib/ondevice/smart-capture';
import type { ProposedAction } from '@/lib/ondevice/types';

export type ProposalStatus = 'pending' | 'saving' | 'done' | 'skipped' | 'error';

const ICONS = { agenda: CalendarDays, expense: Wallet, note: StickyNote, water: Droplets } as const;
const NAMES = { agenda: 'Agenda', expense: 'Expense', note: 'Note', water: 'Water' } as const;

interface Props {
  action: ProposedAction;
  status: ProposalStatus;
  error?: string;
  onChange: (next: ProposedAction) => void;
  onAdd: () => void;
  onSkip: () => void;
}

const field = 'pill-input min-w-0 flex-1';

export function ProposalCard({ action, status, error, onChange, onAdd, onSkip }: Props) {
  const Icon = ICONS[action.kind];
  const set = (patch: Partial<ProposedAction>) => onChange({ ...action, ...patch } as ProposedAction);
  const problem = validateAction(action);
  const locked = status === 'saving' || status === 'done' || status === 'skipped';
  const pct = Math.round(action.confidence * 100);

  return (
    <div className={`today-card !p-4 ${status === 'skipped' ? 'opacity-50' : ''}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-semibold"><Icon className="h-4 w-4 text-muted-foreground" />{NAMES[action.kind]}</span>
        <span className="text-xs text-muted-foreground" title={action.explain}>{pct}% sure · {action.source === 'native' ? 'on-device model' : 'rules'}</span>
      </div>

      <fieldset disabled={locked} className="space-y-2">
        {action.kind === 'agenda' && (
          <>
            <input className={field} value={action.title} onChange={(e) => set({ title: e.target.value })} aria-label="Title" />
            <div className="flex gap-2">
              <input className={field} type="date" value={action.date} onChange={(e) => set({ date: e.target.value })} aria-label="Date" />
              <input className={field} type="time" value={action.time ?? ''} onChange={(e) => set({ time: e.target.value || undefined })} aria-label="Time (optional)" />
            </div>
          </>
        )}
        {action.kind === 'expense' && (
          <>
            <input className={field} value={action.description} onChange={(e) => set({ description: e.target.value })} aria-label="Description" />
            <div className="flex gap-2">
              <input className={field} type="number" min="0" step="0.01" value={action.amount} onChange={(e) => set({ amount: parseFloat(e.target.value) || 0 })} aria-label="Amount" />
              <select className={field} value={action.type} onChange={(e) => set({ type: e.target.value as 'income' | 'expense', category: e.target.value === 'income' ? 'Income' : action.category === 'Income' ? 'Other' : action.category })} aria-label="Type">
                <option value="expense">Expense</option>
                <option value="income">Income</option>
              </select>
            </div>
            <div className="flex gap-2">
              <select className={field} value={action.category} onChange={(e) => set({ category: e.target.value })} aria-label="Category">
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input className={field} type="date" value={action.date ?? ''} onChange={(e) => set({ date: e.target.value || undefined })} aria-label="Date" />
            </div>
          </>
        )}
        {action.kind === 'note' && (
          <>
            <input className={field} value={action.title} onChange={(e) => set({ title: e.target.value })} aria-label="Title" />
            <textarea className="pill-input !rounded-2xl min-h-[72px]" value={action.content} onChange={(e) => set({ content: e.target.value })} aria-label="Content" />
          </>
        )}
        {action.kind === 'water' && <p className="text-sm">{action.glasses} glass{action.glasses === 1 ? '' : 'es'} of water</p>}
      </fieldset>

      {(action.unsupported || (problem && status !== 'done')) && (
        <p className="mt-2 text-xs text-muted-foreground">{action.unsupported ? 'Saving this type is not supported yet, so it can only be skipped.' : problem}</p>
      )}
      {status === 'error' && error && <p className="mt-2 text-xs text-destructive">{error}</p>}

      <div className="mt-3 flex items-center justify-end gap-2">
        {status === 'done' ? (
          <span className="flex items-center gap-1 text-sm text-green-600"><Check className="h-4 w-4" />Added</span>
        ) : status === 'skipped' ? (
          <span className="text-xs text-muted-foreground">Skipped</span>
        ) : (
          <>
            <Button className="h-10" variant="ghost" onClick={onSkip} disabled={status === 'saving'}>Skip</Button>
            <Button className="h-10 min-w-16" onClick={onAdd} disabled={status === 'saving' || !!problem || !!action.unsupported}>
              {status === 'saving' ? <Loader2 className="h-4 w-4 animate-spin" /> : status === 'error' ? 'Retry' : 'Add'}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
