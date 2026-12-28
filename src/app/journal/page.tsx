'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { addDays, format, parseISO, subDays } from 'date-fns';
import { ChevronLeft, ChevronRight, Flame, Loader2, Save, Trash2 } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type JournalEntry = {
  _id: string;
  date: string;
  mood?: number;
  title?: string;
  text: string;
  gratitude: string[];
};

const MOODS = [
  { value: 1, emoji: '😞', label: 'Very low' },
  { value: 2, emoji: '😕', label: 'Low' },
  { value: 3, emoji: '😐', label: 'Okay' },
  { value: 4, emoji: '🙂', label: 'Good' },
  { value: 5, emoji: '😄', label: 'Great' },
];

const DATE_FMT = 'yyyy-MM-dd';
const todayStr = () => format(new Date(), DATE_FMT);

function computeStreak(dates: Set<string>): number {
  let cursor = new Date();
  if (!dates.has(format(cursor, DATE_FMT))) cursor = subDays(cursor, 1);
  let streak = 0;
  while (dates.has(format(cursor, DATE_FMT))) {
    streak += 1;
    cursor = subDays(cursor, 1);
  }
  return streak;
}

export default function JournalPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [date, setDate] = useState(todayStr());
  const [mood, setMood] = useState<number | undefined>();
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [gratitude, setGratitude] = useState<string[]>(['', '', '']);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    apiFetch<JournalEntry[]>('/journal')
      .then((data) => {
        if (!cancelled) setEntries(data);
      })
      .catch((err) => {
        console.error('Failed to load journal:', err);
        toast({ variant: 'destructive', title: 'Could not load journal', description: 'Please try again.' });
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, toast]);

  const current = useMemo(() => entries.find((e) => e.date === date), [entries, date]);

  // Load the selected day's entry into the editor whenever the day or stored entry changes.
  useEffect(() => {
    setMood(current?.mood);
    setTitle(current?.title ?? '');
    setText(current?.text ?? '');
    const g = current?.gratitude ?? [];
    setGratitude([g[0] ?? '', g[1] ?? '', g[2] ?? '']);
  }, [current, date]);

  const streak = useMemo(() => computeStreak(new Set(entries.map((e) => e.date))), [entries]);

  const shiftDay = (delta: number) => {
    const next = format(addDays(parseISO(date), delta), DATE_FMT);
    if (next > todayStr()) return;
    setDate(next);
  };

  const handleSave = useCallback(async () => {
    if (!text.trim()) {
      toast({ variant: 'destructive', title: 'Write something first', description: 'The entry text cannot be empty.' });
      return;
    }
    setIsSaving(true);
    try {
      const body: Record<string, unknown> = {
        text,
        gratitude: gratitude.map((g) => g.trim()).filter(Boolean),
      };
      if (mood) body.mood = mood;
      if (title.trim()) body.title = title.trim();
      const saved = await apiFetch<JournalEntry>(`/journal/${date}`, { method: 'PUT', body: JSON.stringify(body) });
      setEntries((prev) => [saved, ...prev.filter((e) => e.date !== date)].sort((a, b) => b.date.localeCompare(a.date)));
      toast({ title: 'Entry saved' });
    } catch (err) {
      console.error('Failed to save entry:', err);
      toast({ variant: 'destructive', title: 'Could not save entry', description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }, [date, gratitude, mood, text, title, toast]);

  const handleDelete = async () => {
    try {
      await apiFetch(`/journal/${date}`, { method: 'DELETE' });
      setEntries((prev) => prev.filter((e) => e.date !== date));
      toast({ title: 'Entry deleted' });
    } catch (err) {
      console.error('Failed to delete entry:', err);
      toast({ variant: 'destructive', title: 'Could not delete entry', description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold font-headline">Journal</h1>
          {!isLoading && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Flame className="h-4 w-4 text-primary" />
              {streak > 0 ? `${streak}-day streak` : 'No streak yet. Write today to start one.'}
            </p>
          )}
        </header>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
              <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => shiftDay(-1)}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <div className="flex flex-col items-center gap-1">
                <CardTitle className="font-headline text-lg text-center">{format(parseISO(date), 'EEEE, MMM d, yyyy')}</CardTitle>
                <Input
                  type="date"
                  aria-label="Select date"
                  value={date}
                  max={todayStr()}
                  onChange={(e) => e.target.value && e.target.value <= todayStr() && setDate(e.target.value)}
                  className="h-8 w-auto"
                />
              </div>
              <Button variant="outline" size="icon" aria-label="Next day" onClick={() => shiftDay(1)} disabled={date >= todayStr()}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-5">
              {isLoading ? (
                <div className="space-y-4">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-40 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <Label id="mood-label">How was your day?</Label>
                    <div role="radiogroup" aria-labelledby="mood-label" className="flex flex-wrap gap-2">
                      {MOODS.map((m) => (
                        <button
                          key={m.value}
                          type="button"
                          role="radio"
                          aria-checked={mood === m.value}
                          aria-label={m.label}
                          title={m.label}
                          onClick={() => setMood(mood === m.value ? undefined : m.value)}
                          className={cn(
                            'h-12 w-12 rounded-full border text-2xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            mood === m.value ? 'border-primary bg-primary/15 ring-2 ring-primary' : 'bg-muted hover:bg-accent'
                          )}
                        >
                          <span aria-hidden="true">{m.emoji}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="journal-title">Title (optional)</Label>
                    <Input id="journal-title" maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="A short headline for the day" />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="journal-text">Entry</Label>
                    <Textarea id="journal-text" maxLength={10000} rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="What happened today? How are you feeling?" />
                  </div>

                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">Three things I am grateful for</legend>
                    {gratitude.map((g, i) => (
                      <Input
                        key={i}
                        aria-label={`Gratitude ${i + 1}`}
                        maxLength={200}
                        value={g}
                        onChange={(e) => setGratitude((prev) => prev.map((p, idx) => (idx === i ? e.target.value : p)))}
                        placeholder={`${i + 1}.`}
                      />
                    ))}
                  </fieldset>

                  <div className="flex flex-wrap justify-between gap-2">
                    <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={handleDelete} disabled={!current || isSaving}>
                      <Trash2 className="mr-2 h-4 w-4" />
                      Delete
                    </Button>
                    <Button onClick={handleSave} disabled={isSaving}>
                      {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                      Save entry
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="font-headline text-lg">Past entries</CardTitle>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <div className="space-y-3">
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-14 w-full" />
                  ))}
                </div>
              ) : entries.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No entries yet.</p>
              ) : (
                <ul className="max-h-[32rem] space-y-2 overflow-y-auto">
                  {entries.map((e) => {
                    const mo = MOODS.find((m) => m.value === e.mood);
                    return (
                      <li key={e._id}>
                        <button
                          type="button"
                          onClick={() => setDate(e.date)}
                          aria-current={e.date === date ? 'true' : undefined}
                          className={cn(
                            'flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            e.date === date && 'border-primary bg-muted'
                          )}
                        >
                          <span className="text-xl" aria-label={mo?.label ?? 'No mood'}>
                            {mo?.emoji ?? '📝'}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">{format(parseISO(e.date), 'EEE, MMM d, yyyy')}</span>
                            <span className="block truncate text-xs text-muted-foreground">{e.title || e.text.split('\n')[0]}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </AppLayout>
  );
}
