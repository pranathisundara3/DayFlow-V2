'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Droplet } from 'lucide-react';
import { TodayCard } from '@/components/today/TodayCard';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

interface ApiHabit {
  _id: string;
  name: string;
  icon: string;
  target?: number;
  completions?: Record<string, boolean | number>;
}

const ML_PER_GLASS = 250;
const DEFAULT_TARGET = 8;

const toLitres = (glasses: number) => (glasses * ML_PER_GLASS) / 1000;
const fmtLitres = (glasses: number) => {
  const l = toLitres(glasses);
  return Number.isInteger(l) ? String(l) : String(parseFloat(l.toFixed(2)));
};
const asGlasses = (v: boolean | number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// Tapered tumbler used both as outline and clip path.
const GLASS_PATH = 'M18 10 L82 10 L73 126 Q72.5 132 66 132 L34 132 Q27.5 132 27 126 Z';
const WATER_BOTTOM = 132;
const WATER_TOP = 10;

function GlassGraphic({ pct, bounce }: { pct: number; bounce: boolean }) {
  const level = WATER_BOTTOM - (WATER_BOTTOM - WATER_TOP) * Math.min(1, Math.max(0, pct));
  return (
    <svg
      viewBox="0 0 100 140"
      className={cn('h-36 w-28 shrink-0 overflow-visible', bounce && 'animate-pop')}
      role="img"
      aria-label={`Glass ${Math.round(Math.min(1, pct) * 100)}% full`}
    >
      <defs>
        <clipPath id="water-glass-clip">
          <path d={GLASS_PATH} />
        </clipPath>
      </defs>
      <path d={GLASS_PATH} className="fill-muted/40" />
      <g clipPath="url(#water-glass-clip)">
        <g
          style={{ transform: `translateY(${level}px)`, transition: 'transform 700ms cubic-bezier(0.22, 1, 0.36, 1)' }}
          className="motion-reduce:!transition-none"
        >
          {/* back wave, slower and fainter */}
          <path
            d="M18 0 q16 -5 32 0 t32 0 t32 0 t32 0 V160 H18 Z"
            className="fill-primary/40 animate-wave motion-reduce:animate-none"
            style={{ transformBox: 'fill-box', animationDuration: '5s' }}
          />
          <path
            d="M18 2 q16 5 32 0 t32 0 t32 0 t32 0 V160 H18 Z"
            className="fill-primary/80 animate-wave motion-reduce:animate-none"
            style={{ transformBox: 'fill-box' }}
          />
        </g>
      </g>
      <path d={GLASS_PATH} className="fill-none stroke-primary" strokeWidth={3} strokeLinejoin="round" />
      <path d="M26 20 L31 112" className="fill-none stroke-primary-foreground/50" strokeWidth={3} strokeLinecap="round" />
    </svg>
  );
}

export function WaterCard({ date }: { date: string }) {
  const { user } = useAuth();
  const { toast } = useToast();

  const [habit, setHabit] = useState<ApiHabit | null>(null);
  const [loading, setLoading] = useState(true);
  const [bounce, setBounce] = useState(false);
  const [undoStack, setUndoStack] = useState<number[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [targetInput, setTargetInput] = useState('2');
  const [savingTarget, setSavingTarget] = useState(false);

  const reqId = useRef(0);
  const creating = useRef<Promise<ApiHabit> | null>(null);
  const habitRef = useRef<ApiHabit | null>(null);
  habitRef.current = habit;

  // Load (or create) the water habit whenever the date changes; ignore stale responses.
  useEffect(() => {
    if (!user) return;
    const id = ++reqId.current;
    setLoading(true);
    setUndoStack([]);
    (async () => {
      try {
        const docs = await apiFetch<ApiHabit[]>('/habits');
        let water = docs.find(h => h.icon === 'GlassWater');
        if (!water) {
          if (!creating.current) {
            creating.current = apiFetch<ApiHabit>('/habits', {
              method: 'POST',
              body: JSON.stringify({ name: 'Water', icon: 'GlassWater', target: DEFAULT_TARGET }),
            }).finally(() => { creating.current = null; });
          }
          water = await creating.current;
        }
        if (id === reqId.current) setHabit(water);
      } catch (err) {
        if (id === reqId.current) {
          toast({ variant: 'destructive', title: 'Could not load water', description: err instanceof Error ? err.message : undefined });
        }
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    })();
    return () => { reqId.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, date]);

  const target = habit?.target && habit.target > 0 ? habit.target : DEFAULT_TARGET;
  const drunk = asGlasses(habit?.completions?.[date]);
  const pct = target > 0 ? drunk / target : 0;
  const remaining = Math.max(0, Math.ceil(target - drunk));
  const done = drunk >= target;

  const setTotal = useCallback((glasses: number) => {
    setHabit(h => (h ? { ...h, completions: { ...(h.completions ?? {}), [date]: glasses } } : h));
  }, [date]);

  const change = useCallback(async (delta: number, isUndo = false) => {
    const current = habitRef.current;
    if (!current) return;
    const before = asGlasses(current.completions?.[date]);
    const next = Math.max(0, before + delta);
    if (next === before) return;
    const applied = next - before;
    setTotal(next);
    setBounce(false);
    requestAnimationFrame(() => setBounce(true));
    if (isUndo) setUndoStack(s => s.slice(0, -1));
    else setUndoStack(s => [...s, applied]);
    try {
      await apiFetch<ApiHabit>(`/habits/${current._id}/completions`, {
        method: 'PATCH',
        body: JSON.stringify({ date, value: next }),
      });
    } catch (err) {
      // Roll back just this change so concurrent presses are not clobbered.
      const now = asGlasses(habitRef.current?.completions?.[date]);
      setTotal(Math.max(0, now - applied));
      if (isUndo) setUndoStack(s => [...s, -applied]);
      else setUndoStack(s => s.slice(0, -1));
      toast({ variant: 'destructive', title: 'Could not save water', description: err instanceof Error ? err.message : undefined });
    }
  }, [date, setTotal, toast]);

  const undo = () => {
    const last = undoStack[undoStack.length - 1];
    if (last) void change(-last, true);
  };

  const openDialog = () => {
    setTargetInput(fmtLitres(target));
    setDialogOpen(true);
  };

  const saveTarget = async () => {
    const current = habitRef.current;
    const litres = parseFloat(targetInput);
    if (!current || !Number.isFinite(litres) || litres <= 0 || litres > 20) {
      toast({ variant: 'destructive', title: 'Enter a target between 0.25 and 20 litres' });
      return;
    }
    const glasses = Math.max(1, Math.round((litres * 1000) / ML_PER_GLASS));
    const previous = current.target;
    setSavingTarget(true);
    setHabit({ ...current, target: glasses });
    setDialogOpen(false);
    try {
      await apiFetch<ApiHabit>(`/habits/${current._id}`, { method: 'PATCH', body: JSON.stringify({ target: glasses }) });
    } catch (err) {
      setHabit(h => (h ? { ...h, target: previous } : h));
      toast({ variant: 'destructive', title: 'Could not save target', description: err instanceof Error ? err.message : undefined });
    } finally {
      setSavingTarget(false);
    }
  };

  const targetButton = (
    <button
      type="button"
      onClick={openDialog}
      disabled={!habit}
      className="rounded-full px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
    >
      Target
    </button>
  );

  return (
    <TodayCard title="Water" icon={<Droplet className="h-4 w-4" />} action={targetButton}>
      {loading ? (
        <div className="flex items-center gap-4" aria-busy="true">
          <Skeleton className="h-36 w-28 rounded-2xl" />
          <div className="flex-1 space-y-3">
            <Skeleton className="h-9 w-24" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-2 w-full rounded-full" />
          </div>
        </div>
      ) : (
        <div className="animate-fade-up">
          <div className="flex items-center gap-4">
            <GlassGraphic pct={pct} bounce={bounce} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-1.5">
                <span className="text-4xl font-bold tabular-nums leading-none text-foreground">{fmtLitres(drunk)}</span>
                <span className="text-sm text-muted-foreground">of {fmtLitres(target)} L</span>
              </div>
              <p className="mt-2 text-sm text-muted-foreground" aria-live="polite">
                {done ? 'Goal reached! 🎉' : `${remaining} more glass${remaining === 1 ? '' : 'es'} to go`}
              </p>
              <div
                className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(Math.min(1, pct) * 100)}
                aria-label="Water progress"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out motion-reduce:transition-none"
                  style={{ width: `${Math.min(1, pct) * 100}%` }}
                />
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="button" className="rounded-full" onClick={() => change(1)} disabled={!habit}>
              + Glass 250 ml
            </Button>
            <Button type="button" variant="outline" className="rounded-full" onClick={() => change(2)} disabled={!habit}>
              + Bottle 500 ml
            </Button>
            <Button type="button" variant="ghost" className="rounded-full" onClick={undo} disabled={undoStack.length === 0}>
              ↶ Undo
            </Button>
          </div>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-sm rounded-3xl">
          <DialogHeader>
            <DialogTitle>Daily water target</DialogTitle>
            <DialogDescription>One glass is 250 ml. Your target is stored as a whole number of glasses.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={e => { e.preventDefault(); void saveTarget(); }}
            className="space-y-3"
          >
            <Label htmlFor="water-target">Litres per day</Label>
            <Input
              id="water-target"
              type="number"
              inputMode="decimal"
              step="0.25"
              min="0.25"
              max="20"
              value={targetInput}
              onChange={e => setTargetInput(e.target.value)}
              autoFocus
            />
            <DialogFooter>
              <Button type="button" variant="outline" className="rounded-full" onClick={() => setDialogOpen(false)}>Cancel</Button>
              <Button type="submit" className="rounded-full" disabled={savingTarget}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </TodayCard>
  );
}
