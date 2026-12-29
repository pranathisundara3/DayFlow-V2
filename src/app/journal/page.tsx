'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { addDays, format, parseISO, subDays } from 'date-fns';
import { ChevronLeft, ChevronRight, Flame, Loader2, Plus, Save, Trash2 } from 'lucide-react';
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
  createdAt?: string;
};

// 'new' means the editor holds an entry that has not been saved yet.
type Selection = string | 'new';

const MOODS = [
  { value: 1, emoji: '😞', label: 'Very low' },
  { value: 2, emoji: '😕', label: 'Low' },
  { value: 3, emoji: '😐', label: 'Okay' },
  { value: 4, emoji: '🙂', label: 'Good' },
  { value: 5, emoji: '😄', label: 'Great' },
];

const DATE_FMT = 'yyyy-MM-dd';
const todayStr = () => format(new Date(), DATE_FMT);

const byNewest = (a: JournalEntry, b: JournalEntry) =>
  b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '');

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

const timeOf = (e: JournalEntry) => (e.createdAt ? format(new Date(e.createdAt), 'h:mm a') : '');

export default function JournalPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [date, setDate] = useState(todayStr());
  const [selected, setSelected] = useState<Selection>('new');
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
        if (!cancelled) setEntries([...data].sort(byNewest));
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

  const dayEntries = useMemo(() => entries.filter((e) => e.date === date), [entries, date]);
  const current = useMemo(() => (selected === 'new' ? undefined : entries.find((e) => e._id === selected)), [entries, selected]);

  // Choosing a day selects its newest entry, or a blank editor when the day has none.
  const selectDay = useCallback(
    (next: string) => {
      setDate(next);
      const first = entries.find((e) => e.date === next);
      setSelected(first ? first._id : 'new');
    },
    [entries],
  );

  // Load the selected entry (or a blank form) into the editor.
  useEffect(() => {
    setMood(current?.mood);
    setTitle(current?.title ?? '');
    setText(current?.text ?? '');
    const g = current?.gratitude ?? [];
    setGratitude([g[0] ?? '', g[1] ?? '', g[2] ?? '']);
  }, [current, selected]);

  const streak = useMemo(() => computeStreak(new Set(entries.map((e) => e.date))), [entries]);

  const shiftDay = (delta: number) => {
    const next = format(addDays(parseISO(date), delta), DATE_FMT);
    if (next > todayStr()) return;
    selectDay(next);
  };

  const handleSave = useCallback(async () => {
    if (!text.trim()) {
      toast({ variant: 'destructive', title: 'Write something first', description: 'The entry text cannot be empty.' });
      return;
    }
    setIsSaving(true);
    try {
      const cleanGratitude = gratitude.map((g) => g.trim()).filter(Boolean);
      if (selected === 'new') {
        const body: Record<string, unknown> = { date, text, gratitude: cleanGratitude };
        if (mood) body.mood = mood;
        if (title.trim()) body.title = title.trim();
        const saved = await apiFetch<JournalEntry>('/journal', { method: 'POST', body: JSON.stringify(body) });
        setEntries((prev) => [saved, ...prev].sort(byNewest));
        setSelected(saved._id);
        toast({ title: 'Entry added' });
      } else {
        // null clears a mood or title that was removed in the editor.
        const body = { text, gratitude: cleanGratitude, mood: mood ?? null, title: title.trim() ? title.trim() : null };
        const saved = await apiFetch<JournalEntry>(`/journal/${selected}`, { method: 'PATCH', body: JSON.stringify(body) });
        setEntries((prev) => prev.map((e) => (e._id === selected ? saved : e)).sort(byNewest));
        toast({ title: 'Entry saved' });
      }
    } catch (err) {
      console.error('Failed to save entry:', err);
      toast({ variant: 'destructive', title: 'Could not save entry', description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }, [date, gratitude, mood, selected, text, title, toast]);

  const handleDelete = async () => {
    if (selected === 'new') return;
    const id = selected;
    try {
      await apiFetch(`/journal/${id}`, { method: 'DELETE' });
      const remaining = entries.filter((e) => e._id !== id);
      setEntries(remaining);
      const next = remaining.find((e) => e.date === date);
      setSelected(next ? next._id : 'new');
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
            <CardHeader className="space-y-3">
              <div className="flex flex-row items-center justify-between gap-2">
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
                    onChange={(e) => e.target.value && e.target.value <= todayStr() && selectDay(e.target.value)}
                    className="h-10 w-auto"
                  />
                </div>
                <Button variant="outline" size="icon" aria-label="Next day" onClick={() => shiftDay(1)} disabled={date >= todayStr()}>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>

              {!isLoading && dayEntries.length > 0 && (
                <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={`Entries on ${date}`}>
                  {dayEntries.map((e, i) => (
                    <button
                      key={e._id}
                      type="button"
                      role="tab"
                      aria-selected={selected === e._id}
                      onClick={() => setSelected(e._id)}
                      className={cn(
                        'min-h-10 rounded-full border px-3 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        selected === e._id ? 'border-primary bg-primary text-primary-foreground' : 'bg-muted hover:bg-accent',
                      )}
                    >
                      {timeOf(e) || `Entry ${dayEntries.length - i}`}
                      {(e.title || e.text.split('\n')[0]) && <span className="ml-1 inline-block max-w-[7rem] truncate align-bottom opacity-80">· {e.title || e.text.split('\n')[0]}</span>}
                    </button>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant={selected === 'new' ? 'default' : 'outline'}
                    className="h-10 rounded-full px-3 text-xs"
                    onClick={() => setSelected('new')}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    New entry
                  </Button>
                </div>
              )}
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
                    <Label id="mood-label">How are you feeling?</Label>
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
                            mood === m.value ? 'border-primary bg-primary/15 ring-2 ring-primary' : 'bg-muted hover:bg-accent',
                          )}
                        >
                          <span aria-hidden="true">{m.emoji}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="journal-title">Title (optional)</Label>
                    <Input id="journal-title" maxLength={150} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="A short headline" />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="journal-text">Entry</Label>
                    <Textarea id="journal-text" maxLength={10000} rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder="What happened? How are you feeling?" />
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
                    <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => { if (window.confirm('Delete this entry? This cannot be undone.')) void handleDelete(); }} disabled={selected === 'new' || isSaving}>
                      <Trash2 className="mr-2 h-4 w-4" />
                      Delete
                    </Button>
                    <Button onClick={handleSave} disabled={isSaving}>
                      {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                      {selected === 'new' ? 'Add entry' : 'Save changes'}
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
                    const active = e._id === selected;
                    return (
                      <li key={e._id}>
                        <button
                          type="button"
                          onClick={() => {
                            setDate(e.date);
                            setSelected(e._id);
                          }}
                          aria-current={active ? 'true' : undefined}
                          className={cn(
                            'flex w-full items-start gap-3 rounded-md border p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            active && 'border-primary bg-muted',
                          )}
                        >
                          <span className="text-xl" aria-label={mo?.label ?? 'No mood'}>
                            {mo?.emoji ?? '📝'}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm font-medium">
                              {format(parseISO(e.date), 'EEE, MMM d, yyyy')}
                              {timeOf(e) && <span className="font-normal text-muted-foreground"> · {timeOf(e)}</span>}
                            </span>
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
