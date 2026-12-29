'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Plus, Wallet } from 'lucide-react';
import { TodayCard } from './TodayCard';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { usePreferences } from '@/hooks/use-preferences';
import { cn } from '@/lib/utils';

interface Txn {
  _id: string;
  date: string;
  description: string;
  category: string;
  amountCents: number;
  type: 'income' | 'expense';
}

const CATEGORIES = ['Food', 'Travel', 'Shopping', 'Utilities', 'Health', 'Entertainment', 'Income', 'Groceries', 'Social', 'Clothing', 'Other'];

/** Count-up animation toward `target` (cents). */
function useCountUp(target: number) {
  const [value, setValue] = useState(target);
  const fromRef = useRef(target);
  useEffect(() => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const from = fromRef.current;
    if (reduce || from === target) {
      setValue(target);
      fromRef.current = target;
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 500);
      const eased = 1 - Math.pow(1 - t, 3);
      const v = Math.round(from + (target - from) * eased);
      setValue(v);
      fromRef.current = v;
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return value;
}

export function MoneyCard({ date }: { date: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { preferences } = usePreferences();
  const symbol = preferences.currency;
  const [txns, setTxns] = useState<Txn[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const [category, setCategory] = useState('Food');
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [saving, setSaving] = useState(false);
  const reqRef = useRef(0);

  const fail = useCallback(
    (err: unknown, fallback: string) =>
      toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : fallback }),
    [toast]
  );

  useEffect(() => {
    if (!user) return;
    const id = ++reqRef.current;
    apiFetch<Txn[]>('/expenses/transactions')
      .then((docs) => {
        if (id === reqRef.current) setTxns(docs);
      })
      .catch((err) => {
        if (id === reqRef.current) {
          setTxns((t) => t ?? []);
          fail(err, 'Failed to load transactions.');
        }
      });
  }, [user, date, fail]);

  const day = (txns ?? []).filter((t) => t.date.slice(0, 10) === date);
  const spent = day.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amountCents, 0);
  const income = day.filter((t) => t.type === 'income').reduce((s, t) => s + t.amountCents, 0);
  const shown = useCountUp(spent);
  const fmt = (c: number) => `${symbol}${(c / 100).toFixed(2)}`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = parseFloat(amount);
    if (!Number.isFinite(n) || n <= 0) {
      toast({ variant: 'destructive', title: 'Invalid amount', description: 'Enter an amount greater than zero.' });
      return;
    }
    const body = {
      date,
      description: desc.trim() || category,
      category: type === 'income' ? 'Income' : category,
      amountCents: Math.round(n * 100),
      type,
    };
    const tempId = `tmp-${Date.now()}`;
    setSaving(true);
    setTxns((t) => [{ _id: tempId, ...body }, ...(t ?? [])]);
    setAmount('');
    setDesc('');
    setAdding(false);
    try {
      const created = await apiFetch<Txn>('/expenses/transactions', { method: 'POST', body: JSON.stringify(body) });
      setTxns((t) => (t ? t.map((x) => (x._id === tempId ? created : x)) : t));
    } catch (err) {
      setTxns((t) => (t ? t.filter((x) => x._id !== tempId) : t));
      fail(err, 'Failed to add transaction.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <TodayCard
      title="Money"
      icon={<Wallet className="h-4 w-4" />}
      action={
        <button
          type="button"
          className="round-btn"
          aria-label={adding ? 'Cancel adding transaction' : 'Add transaction'}
          aria-expanded={adding}
          onClick={() => setAdding((a) => !a)}
        >
          <Plus className={cn('h-4 w-4 transition-transform duration-200 motion-reduce:transition-none', adding && 'rotate-45')} />
        </button>
      }
    >
      {adding && (
        <form onSubmit={submit} className="mb-4 space-y-2 animate-fade-up">
          <div className="flex gap-1 rounded-full bg-muted p-1" role="group" aria-label="Transaction type">
            {(['expense', 'income'] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                onClick={() => setType(t)}
                className={cn(
                  'flex-1 rounded-full px-3 py-2 text-xs md:py-1 font-medium capitalize transition-colors',
                  type === t ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                )}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              autoFocus
              className="pill-input"
              inputMode="decimal"
              type="number"
              min="0"
              step="0.01"
              placeholder={`Amount (${symbol})`}
              aria-label="Amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            {type === 'expense' && (
              <select className="pill-input" aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.filter((c) => c !== 'Income').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex gap-2">
            <input
              className="pill-input"
              placeholder="Description"
              aria-label="Description"
              maxLength={80}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
            <button
              type="submit"
              disabled={saving}
              className="rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              Add
            </button>
          </div>
        </form>
      )}

      {txns === null ? (
        <div className="space-y-2" aria-busy="true">
          <div className="h-10 w-32 animate-pulse rounded-2xl bg-muted" />
          <div className="h-6 animate-pulse rounded-full bg-muted" />
          <div className="h-6 animate-pulse rounded-full bg-muted" />
        </div>
      ) : (
        <>
          <div className="flex items-end justify-between gap-2">
            <div>
              <p className="text-3xl font-bold tabular-nums text-foreground" aria-live="polite">
                {fmt(shown)}
              </p>
              <p className="text-xs text-muted-foreground">
                spent{income > 0 && <> · {fmt(income)} income</>}
              </p>
            </div>
            <Link href="/expenses" className="-m-2 p-2 text-xs font-medium text-primary hover:underline">
              See all
            </Link>
          </div>

          {day.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">Nothing logged for this day.</p>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {day.slice(0, 4).map((t) => (
                <li key={t._id} className="flex items-center justify-between gap-3 text-sm animate-fade-up">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-foreground">{t.description}</span>
                    <span className="block truncate text-xs text-muted-foreground">{t.category}</span>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 tabular-nums font-medium',
                      t.type === 'income' ? 'text-primary' : 'text-foreground'
                    )}
                  >
                    {t.type === 'income' ? '+' : '−'}
                    {fmt(t.amountCents)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </TodayCard>
  );
}
