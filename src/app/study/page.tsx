'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { format, parseISO, startOfWeek, endOfWeek } from 'date-fns';
import { BookOpen, Pencil, Play, Square, Trash2, X } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch, ApiError } from '@/lib/api-client';
import { useAuth } from '@/hooks/use-auth';
import { usePreferences } from '@/hooks/use-preferences';
import { useToast } from '@/hooks/use-toast';

interface StudySession {
  _id: string;
  date: string;
  subject: string;
  minutes: number;
  notes?: string;
}

const todayStr = () => format(new Date(), 'yyyy-MM-dd');

function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function formatClock(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export default function StudyPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { preferences } = usePreferences();
  const target = preferences.targets.studyMinutes;

  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [minutes, setMinutes] = useState('');
  const [date, setDate] = useState(todayStr());
  const [notes, setNotes] = useState('');

  // Timer: timerStart is epoch ms while running, null otherwise.
  const [timerStart, setTimerStart] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const showError = useCallback(
    (err: unknown, fallback: string) => {
      toast({ variant: 'destructive', title: 'Error', description: err instanceof ApiError ? err.message : fallback });
    },
    [toast],
  );

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setIsLoading(true);
    apiFetch<StudySession[]>('/study')
      .then((docs) => {
        if (!cancelled) setSessions(docs);
      })
      .catch((err) => {
        if (!cancelled) showError(err, 'Failed to load study sessions.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, showError]);

  useEffect(() => {
    if (timerStart === null) return;
    const tick = () => setElapsed(Math.floor((Date.now() - timerStart) / 1000));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [timerStart]);

  const subjectSuggestions = useMemo(() => {
    const counts = new Map<string, number>();
    sessions.forEach((s) => counts.set(s.subject, (counts.get(s.subject) ?? 0) + 1));
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [sessions]);

  const todayMinutes = useMemo(() => {
    const t = todayStr();
    return sessions.filter((s) => s.date === t).reduce((sum, s) => sum + s.minutes, 0);
  }, [sessions]);
  const todayPct = target > 0 ? Math.min(100, (todayMinutes / target) * 100) : 0;

  const weekly = useMemo(() => {
    const start = format(startOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
    const end = format(endOfWeek(new Date(), { weekStartsOn: 1 }), 'yyyy-MM-dd');
    const totals = new Map<string, number>();
    sessions
      .filter((s) => s.date >= start && s.date <= end)
      .forEach((s) => totals.set(s.subject, (totals.get(s.subject) ?? 0) + s.minutes));
    const rows = [...totals.entries()].sort((a, b) => b[1] - a[1]);
    return { rows, max: rows.length ? rows[0][1] : 0, total: rows.reduce((sum, r) => sum + r[1], 0) };
  }, [sessions]);

  const resetForm = () => {
    setEditingId(null);
    setSubject('');
    setMinutes('');
    setDate(todayStr());
    setNotes('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const mins = parseInt(minutes, 10);
    if (!subject.trim() || isNaN(mins) || mins < 1 || mins > 1440 || !date) {
      toast({ variant: 'destructive', title: 'Check the form', description: 'Enter a subject, a date and minutes between 1 and 1440.' });
      return;
    }
    const body = { date, subject: subject.trim(), minutes: mins, notes: notes.trim() };
    setIsSaving(true);
    try {
      if (editingId) {
        const updated = await apiFetch<StudySession>(`/study/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        setSessions((prev) => prev.map((s) => (s._id === editingId ? updated : s)));
        toast({ title: 'Session updated' });
      } else {
        const created = await apiFetch<StudySession>('/study', { method: 'POST', body: JSON.stringify(body) });
        setSessions((prev) => [created, ...prev]);
        toast({ title: 'Session logged' });
      }
      resetForm();
    } catch (err) {
      showError(err, 'Failed to save session.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const removed = sessions.find((s) => s._id === id);
    setSessions((prev) => prev.filter((s) => s._id !== id));
    if (editingId === id) resetForm();
    try {
      await apiFetch(`/study/${id}`, { method: 'DELETE' });
    } catch (err) {
      if (removed) setSessions((prev) => (prev.some((s) => s._id === id) ? prev : [...prev, removed]));
      showError(err, 'Failed to delete session.');
    }
  };

  const startEdit = (s: StudySession) => {
    setEditingId(s._id);
    setSubject(s.subject);
    setMinutes(String(s.minutes));
    setDate(s.date);
    setNotes(s.notes ?? '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const stopTimer = () => {
    const secs = timerStart === null ? elapsed : Math.floor((Date.now() - timerStart) / 1000);
    const mins = Math.max(1, Math.round(secs / 60));
    setTimerStart(null);
    setElapsed(0);
    setMinutes(String(Math.min(1440, mins)));
    setDate(todayStr());
  };

  const recent = useMemo(() => [...sessions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20), [sessions]);

  return (
    <AppLayout>
      <div className="space-y-4 pb-24">
        <Card>
          <CardHeader className="p-3 sm:p-4">
            <CardTitle className="flex items-center gap-2 text-lg">
              <BookOpen className="h-5 w-5 text-primary" aria-hidden="true" />
              Today
            </CardTitle>
            <CardDescription>
              {isLoading ? 'Loading...' : `${formatMinutes(todayMinutes)} of your ${formatMinutes(target)} daily target`}
            </CardDescription>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 sm:px-4 sm:pb-4">
            {isLoading ? (
              <Skeleton className="h-4 w-full" />
            ) : (
              <>
                <Progress value={todayPct} aria-label="Today's study progress" />
                <p className="mt-1 text-right text-sm text-muted-foreground">{todayPct.toFixed(0)}%</p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 sm:p-4">
            <CardTitle className="text-lg">Timer</CardTitle>
            <CardDescription>Stop the timer to pre-fill the minutes below.</CardDescription>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-3 px-3 pb-3 pt-0 sm:px-4 sm:pb-4">
            <span className="font-mono text-3xl tabular-nums" role="timer" aria-live="off">
              {formatClock(elapsed)}
            </span>
            {timerStart === null ? (
              <Button type="button" onClick={() => setTimerStart(Date.now())}>
                <Play className="mr-2 h-4 w-4" aria-hidden="true" />
                Start
              </Button>
            ) : (
              <Button type="button" variant="destructive" onClick={stopTimer}>
                <Square className="mr-2 h-4 w-4" aria-hidden="true" />
                Stop
              </Button>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 sm:p-4">
            <CardTitle className="text-lg">{editingId ? 'Edit session' : 'Log a session'}</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 sm:px-4 sm:pb-4">
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="study-subject">Subject</Label>
                <Input
                  id="study-subject"
                  list="study-subjects"
                  value={subject}
                  maxLength={100}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g., Mathematics"
                  autoComplete="off"
                />
                <datalist id="study-subjects">
                  {subjectSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="study-minutes">Minutes</Label>
                  <Input
                    id="study-minutes"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={1440}
                    value={minutes}
                    onChange={(e) => setMinutes(e.target.value)}
                    placeholder="e.g., 45"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="study-date">Date</Label>
                  <Input id="study-date" type="date" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="study-notes">Notes (optional)</Label>
                <Textarea
                  id="study-notes"
                  value={notes}
                  maxLength={1000}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="What did you cover?"
                  rows={2}
                />
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={isSaving}>
                  {isSaving ? 'Saving...' : editingId ? 'Save changes' : 'Log session'}
                </Button>
                {editingId && (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    <X className="mr-2 h-4 w-4" aria-hidden="true" />
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 sm:p-4">
            <CardTitle className="text-lg">This week</CardTitle>
            <CardDescription>{isLoading ? 'Loading...' : `${formatMinutes(weekly.total)} studied, Monday to Sunday`}</CardDescription>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 sm:px-4 sm:pb-4">
            {isLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-6 w-full" />
                <Skeleton className="h-6 w-3/4" />
              </div>
            ) : weekly.rows.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">No study logged this week yet.</p>
            ) : (
              <ul className="space-y-3">
                {weekly.rows.map(([name, mins]) => (
                  <li key={name}>
                    <div className="mb-1 flex justify-between gap-2 text-sm">
                      <span className="truncate font-medium">{name}</span>
                      <span className="shrink-0 text-muted-foreground">{formatMinutes(mins)}</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(mins / weekly.max) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="p-3 sm:p-4">
            <CardTitle className="text-lg">Recent sessions</CardTitle>
          </CardHeader>
          <CardContent className="px-3 pb-3 pt-0 sm:px-4 sm:pb-4">
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : recent.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">No sessions yet. Log your first one above.</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {recent.map((s) => (
                  <li key={s._id} className="flex items-start justify-between gap-2 p-2.5">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{s.subject}</p>
                      <p className="text-sm text-muted-foreground">
                        {format(parseISO(s.date), 'dd MMM yyyy')} &middot; {formatMinutes(s.minutes)}
                      </p>
                      {s.notes && <p className="mt-0.5 break-words text-sm text-muted-foreground">{s.notes}</p>}
                    </div>
                    <div className="flex shrink-0 items-center">
                      <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Edit ${s.subject} session`} onClick={() => startEdit(s)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" aria-label={`Delete ${s.subject} session`} onClick={() => handleDelete(s._id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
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
