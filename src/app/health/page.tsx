'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO, subDays } from 'date-fns';
import { Activity, Footprints, HeartPulse, Moon, Save, Trash2 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from 'recharts';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { usePreferences } from '@/hooks/use-preferences';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

interface HealthLog {
  _id: string;
  date: string;
  sleepHours?: number;
  steps?: number;
  activeMinutes?: number;
  weightKg?: number;
  mood?: number;
  energy?: number;
  notes?: string;
}

interface FormState {
  sleepHours: string;
  steps: string;
  activeMinutes: string;
  weightKg: string;
  mood: number | null;
  energy: number | null;
  notes: string;
}

const EMPTY_FORM: FormState = { sleepHours: '', steps: '', activeMinutes: '', weightKg: '', mood: null, energy: null, notes: '' };
const HISTORY_DAYS = 90;
const MOOD_LABELS = ['Very low', 'Low', 'Okay', 'Good', 'Great'];

const toDateKey = (d: Date) => format(d, 'yyyy-MM-dd');

const logToForm = (log?: HealthLog): FormState =>
  log
    ? {
        sleepHours: log.sleepHours?.toString() ?? '',
        steps: log.steps?.toString() ?? '',
        activeMinutes: log.activeMinutes?.toString() ?? '',
        weightKg: log.weightKg?.toString() ?? '',
        mood: log.mood ?? null,
        energy: log.energy ?? null,
        notes: log.notes ?? '',
      }
    : EMPTY_FORM;

// Empty string means "not logged"; anything else is validated by the caller.
const numOrUndef = (v: string) => (v.trim() === '' ? undefined : Number(v));

function ProgressRing({
  label,
  value,
  target,
  unit,
  icon: Icon,
}: {
  label: string;
  value?: number;
  target: number;
  unit: string;
  icon: React.ElementType;
}) {
  const pct = value !== undefined && target > 0 ? Math.min(100, (value / target) * 100) : 0;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  return (
    <div
      className="flex flex-col items-center gap-2"
      role="img"
      aria-label={`${label}: ${value ?? 0} of ${target} ${unit}, ${Math.round(pct)} percent`}
    >
      <div className="relative h-24 w-24">
        <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="40" cy="40" r={radius} fill="none" strokeWidth="8" className="stroke-muted" />
          <circle
            cx="40"
            cy="40"
            r={radius}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            className="stroke-primary transition-all"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - pct / 100)}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
          <span className="text-sm font-bold">{Math.round(pct)}%</span>
        </div>
      </div>
      <div className="text-center">
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">
          {value !== undefined ? value.toLocaleString() : '-'} / {target.toLocaleString()} {unit}
        </p>
      </div>
    </div>
  );
}

function RatingPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
}) {
  return (
    <div className="space-y-1.5" role="group" aria-label={label}>
      <Label>{label}</Label>
      <div className="flex gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <Button
            key={n}
            type="button"
            size="sm"
            variant={value === n ? 'default' : 'outline'}
            aria-pressed={value === n}
            aria-label={`${label} ${n} of 5, ${MOOD_LABELS[n - 1]}`}
            className="h-10 min-w-0 flex-1 px-0"
            onClick={() => onChange(value === n ? null : n)}
          >
            {n}
          </Button>
        ))}
      </div>
    </div>
  );
}

export default function HealthPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { preferences } = usePreferences();
  const { sleepHours: sleepTarget, steps: stepsTarget, activeMinutes: activeTarget } = preferences.targets;

  const todayKey = toDateKey(new Date());
  const [logs, setLogs] = useState<HealthLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [date, setDate] = useState(todayKey);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [range, setRange] = useState<'7' | '30'>('7');

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setIsLoading(true);
    setLoadError('');
    const from = toDateKey(subDays(new Date(), HISTORY_DAYS));
    apiFetch<HealthLog[]>(`/health-logs?from=${from}`)
      .then((docs) => {
        if (!cancelled) setLogs(docs);
      })
      .catch((err) => {
        console.error('Failed to load health logs:', err);
        if (!cancelled) setLoadError('Could not reach the server. Check your connection and try again.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, reloadKey]);

  const logByDate = useMemo(() => new Map(logs.map((l) => [l.date, l])), [logs]);

  // Load the chosen day into the form whenever the date or its stored log changes.
  const selectedLog = logByDate.get(date);
  useEffect(() => {
    setForm(logToForm(selectedLog));
  }, [date, selectedLog]);

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const handleSave = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const body = {
        sleepHours: numOrUndef(form.sleepHours),
        steps: numOrUndef(form.steps),
        activeMinutes: numOrUndef(form.activeMinutes),
        weightKg: numOrUndef(form.weightKg),
        mood: form.mood ?? undefined,
        energy: form.energy ?? undefined,
        notes: form.notes.trim() || undefined,
      };
      // Only the last HISTORY_DAYS are loaded, and PUT replaces the whole day, so saving an
      // older date could silently wipe an existing log we never fetched.
      if (date < toDateKey(subDays(new Date(), HISTORY_DAYS)) || date > todayKey) {
        toast({
          variant: 'destructive',
          title: 'Date out of range',
          description: `Pick a date within the last ${HISTORY_DAYS} days, up to today.`,
        });
        return;
      }
      const checks: [string, number | undefined, number, number, boolean][] = [
        ['Sleep', body.sleepHours, 0, 24, false],
        ['Steps', body.steps, 0, 200000, true],
        ['Active minutes', body.activeMinutes, 0, 1440, true],
        ['Weight', body.weightKg, 20, 500, false],
      ];
      for (const [name, v, min, max, int] of checks) {
        if (v === undefined) continue;
        if (!Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) {
          toast({
            variant: 'destructive',
            title: `Check ${name.toLowerCase()}`,
            description: `${name} must be ${int ? 'a whole number ' : ''}between ${min} and ${max}.`,
          });
          return;
        }
      }
      setIsSaving(true);
      try {
        const saved = await apiFetch<HealthLog>(`/health-logs/${date}`, { method: 'PUT', body: JSON.stringify(body) });
        setLogs((prev) => [saved, ...prev.filter((l) => l.date !== saved.date)].sort((a, b) => b.date.localeCompare(a.date)));
        toast({ title: 'Saved', description: `Health log for ${format(parseISO(date), 'MMM d')} saved.` });
      } catch (err) {
        toast({ variant: 'destructive', title: 'Could not save', description: err instanceof Error ? err.message : 'Please try again.' });
      } finally {
        setIsSaving(false);
      }
    },
    [form, date, todayKey, toast],
  );

  const handleDelete = useCallback(
    async (logDate: string) => {
      try {
        await apiFetch(`/health-logs/${logDate}`, { method: 'DELETE' });
        setLogs((prev) => prev.filter((l) => l.date !== logDate));
        toast({ title: 'Deleted', description: `Removed the log for ${format(parseISO(logDate), 'MMM d')}.` });
      } catch (err) {
        toast({ variant: 'destructive', title: 'Could not delete', description: err instanceof Error ? err.message : 'Please try again.' });
      }
    },
    [toast],
  );

  const chartData = useMemo(() => {
    const days = Number(range);
    return Array.from({ length: days }, (_, i) => {
      const d = subDays(new Date(), days - 1 - i);
      const log = logByDate.get(toDateKey(d));
      return { label: format(d, days > 7 ? 'd MMM' : 'EEE'), sleep: log?.sleepHours ?? null, steps: log?.steps ?? null };
    });
  }, [range, logByDate]);

  const sleepConfig = { sleep: { label: 'Sleep (h)', color: 'hsl(var(--chart-1))' } } satisfies ChartConfig;
  const stepsConfig = { steps: { label: 'Steps', color: 'hsl(var(--chart-2))' } } satisfies ChartConfig;

  const today = logByDate.get(todayKey);

  return (
    <AppLayout>
      <div className="mx-auto w-full min-w-0 max-w-5xl space-y-4 overflow-x-hidden p-1 sm:p-2">
        <header className="flex items-center gap-2">
          <HeartPulse className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1 className="font-headline text-2xl font-bold">Health</h1>
        </header>

        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/60 p-3 text-sm">
            <span className="min-w-0 text-muted-foreground">{loadError}</span>
            <Button size="sm" variant="outline" className="h-10" onClick={() => setReloadKey((k) => k + 1)}>Try again</Button>
          </div>
        )}

        <div className="grid min-w-0 gap-4 lg:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="text-lg">Daily check-in</CardTitle>
              <CardDescription>One log per day. Saving again updates it.</CardDescription>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-24 w-full" />
                </div>
              ) : (
                <form onSubmit={handleSave} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="health-date">Date</Label>
                    <Input
                      id="health-date"
                      type="date"
                      className="w-full min-w-0"
                      value={date}
                      min={toDateKey(subDays(new Date(), HISTORY_DAYS))}
                      max={todayKey}
                      onChange={(e) => e.target.value && setDate(e.target.value)}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3 [&>div]:min-w-0">
                    <div className="space-y-1.5">
                      <Label htmlFor="health-sleep">Sleep (hours)</Label>
                      <Input id="health-sleep" type="number" inputMode="decimal" min={0} max={24} step={0.25} value={form.sleepHours} onChange={(e) => setField('sleepHours', e.target.value)} placeholder={`${sleepTarget}`} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="health-steps">Steps</Label>
                      <Input id="health-steps" type="number" inputMode="numeric" min={0} max={200000} step={1} value={form.steps} onChange={(e) => setField('steps', e.target.value)} placeholder={`${stepsTarget}`} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="health-active">Active minutes</Label>
                      <Input id="health-active" type="number" inputMode="numeric" min={0} max={1440} step={1} value={form.activeMinutes} onChange={(e) => setField('activeMinutes', e.target.value)} placeholder={`${activeTarget}`} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="health-weight">Weight (kg)</Label>
                      <Input id="health-weight" type="number" inputMode="decimal" min={20} max={500} step={0.1} value={form.weightKg} onChange={(e) => setField('weightKg', e.target.value)} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 [&>div]:min-w-0">
                    <RatingPicker label="Mood" value={form.mood} onChange={(v) => setField('mood', v)} />
                    <RatingPicker label="Energy" value={form.energy} onChange={(v) => setField('energy', v)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="health-notes">Notes</Label>
                    <Textarea id="health-notes" value={form.notes} maxLength={500} rows={3} onChange={(e) => setField('notes', e.target.value)} placeholder="How did the day feel?" />
                  </div>
                  <Button type="submit" className="w-full" disabled={isSaving}>
                    <Save className="mr-2 h-4 w-4" aria-hidden="true" />
                    {isSaving ? 'Saving...' : selectedLog ? 'Update log' : 'Save log'}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="text-lg">Today vs. targets</CardTitle>
              <CardDescription>Targets come from your Me page.</CardDescription>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <div className="flex justify-around">
                  <Skeleton className="h-32 w-24 rounded-xl" />
                  <Skeleton className="h-32 w-24 rounded-xl" />
                  <Skeleton className="h-32 w-24 rounded-xl" />
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  <ProgressRing label="Sleep" icon={Moon} value={today?.sleepHours} target={sleepTarget} unit="h" />
                  <ProgressRing label="Steps" icon={Footprints} value={today?.steps} target={stepsTarget} unit="steps" />
                  <ProgressRing label="Active" icon={Activity} value={today?.activeMinutes} target={activeTarget} unit="min" />
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="min-w-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="text-lg">Trends</CardTitle>
              <CardDescription>Sleep and steps against your targets.</CardDescription>
            </div>
            <Tabs value={range} onValueChange={(v) => setRange(v as '7' | '30')}>
              <TabsList aria-label="Chart range">
                <TabsTrigger value="7">7 days</TabsTrigger>
                <TabsTrigger value="30">30 days</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>
          <CardContent className="grid min-w-0 gap-6 md:grid-cols-2">
            {isLoading ? (
              <>
                <Skeleton className="h-48 w-full" />
                <Skeleton className="h-48 w-full" />
              </>
            ) : (
              <>
                <div className="min-w-0">
                  <h3 className="mb-2 text-sm font-medium">Sleep (hours)</h3>
                  <ChartContainer config={sleepConfig} className="h-48 w-full">
                    <BarChart data={chartData} margin={{ left: -20, right: 4, top: 4 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={16} />
                      <YAxis tickLine={false} axisLine={false} domain={[0, (max: number) => Math.max(Number.isFinite(max) ? max : 0, sleepTarget)]} />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <ReferenceLine y={sleepTarget} className="stroke-muted-foreground" strokeDasharray="4 4" />
                      <Bar dataKey="sleep" fill="var(--color-sleep)" radius={3} />
                    </BarChart>
                  </ChartContainer>
                </div>
                <div className="min-w-0">
                  <h3 className="mb-2 text-sm font-medium">Steps</h3>
                  <ChartContainer config={stepsConfig} className="h-48 w-full">
                    <BarChart data={chartData} margin={{ left: -10, right: 4, top: 4 }}>
                      <CartesianGrid vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={16} />
                      <YAxis tickLine={false} axisLine={false} domain={[0, (max: number) => Math.max(Number.isFinite(max) ? max : 0, stepsTarget)]} />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <ReferenceLine y={stepsTarget} className="stroke-muted-foreground" strokeDasharray="4 4" />
                      <Bar dataKey="steps" fill="var(--color-steps)" radius={3} />
                    </BarChart>
                  </ChartContainer>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="text-lg">Recent logs</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : logs.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No logs yet. Save your first check-in above.</p>
            ) : (
              <ul className="space-y-2">
                {logs.slice(0, 14).map((log) => (
                  <li key={log._id} className={cn('flex items-start justify-between gap-2 rounded-md bg-muted p-3', log.date === date && 'ring-2 ring-primary')}>
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setDate(log.date)} aria-label={`Edit log for ${format(parseISO(log.date), 'PPP')}`}>
                      <p className="text-sm font-medium">{format(parseISO(log.date), 'EEE, MMM d')}</p>
                      <p className="break-words text-xs text-muted-foreground">
                        {[
                          log.sleepHours !== undefined && `${log.sleepHours}h sleep`,
                          log.steps !== undefined && `${log.steps.toLocaleString()} steps`,
                          log.activeMinutes !== undefined && `${log.activeMinutes} min active`,
                          log.weightKg !== undefined && `${log.weightKg} kg`,
                          log.mood !== undefined && `mood ${log.mood}/5`,
                          log.energy !== undefined && `energy ${log.energy}/5`,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'No metrics'}
                      </p>
                      {log.notes && <p className="mt-1 truncate text-xs text-muted-foreground">{log.notes}</p>}
                    </button>
                    <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={`Delete log for ${format(parseISO(log.date), 'PPP')}`} onClick={() => handleDelete(log.date)}>
                      <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
