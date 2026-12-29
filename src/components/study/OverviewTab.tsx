'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { format, parseISO } from 'date-fns';
import { AlertCircle, CalendarClock, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { usePreferences } from '@/hooks/use-preferences';
import type { StudyData } from '@/hooks/use-study-data';
import { cn } from '@/lib/utils';
import {
  dailyProgress,
  daysUntil,
  formatDuration,
  formatHours,
  overallTimeProgress,
  streaks,
  subjectTimeProgress,
  sumMinutes,
  syllabusProgress,
  todayKey,
  topicsOf,
  upcomingExams,
  weekRange,
  weeklyProgress,
  inRange,
} from '@/lib/study';
import { ProgressRing } from './ProgressRing';
import { StudyHeatmap } from './StudyHeatmap';

interface OverviewTabProps {
  data: StudyData;
  onGoTo?: (tab: 'subjects') => void;
}

function Card({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5', className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Bar({ value, thin, label }: { value: number; thin?: boolean; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className={cn('w-full overflow-hidden rounded-full bg-muted', thin ? 'h-1' : 'h-2')}
    >
      <div className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${value}%` }} />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2.5 shadow-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums leading-tight">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SetPlanHint({ onGoTo }: { onGoTo?: OverviewTabProps['onGoTo'] }) {
  return (
    <p className="text-xs text-muted-foreground">
      Set planned hours to track progress.{' '}
      {onGoTo && (
        <button type="button" onClick={() => onGoTo('subjects')} className="font-medium text-primary underline-offset-2 hover:underline">
          Set planned hours
        </button>
      )}
    </p>
  );
}

function dueLabel(days: number) {
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `in ${days} days`;
}

export function OverviewTab({ data, onGoTo }: OverviewTabProps) {
  const { subjects, topics, sessions, exams, isLoading, error, reload } = data;
  const { preferences } = usePreferences();
  const { toast } = useToast();
  const dailyTarget = preferences.targets.studyMinutes;
  const weeklyTarget = preferences.targets.studyWeeklyHours;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [type, setType] = useState<'exam' | 'deadline'>('exam');
  const [subjectId, setSubjectId] = useState('none');

  const stats = useMemo(() => {
    const today = todayKey();
    const week = weekRange(today);
    return {
      today: sumMinutes(sessions.filter((s) => s.date === today)),
      week: sumMinutes(sessions.filter((s) => inRange(s.date, week.start, week.end))),
      total: sumMinutes(sessions),
      streak: streaks(sessions, today).current,
    };
  }, [sessions]);

  const overall = useMemo(() => overallTimeProgress(subjects, sessions), [subjects, sessions]);
  const syllabus = useMemo(() => syllabusProgress(topics), [topics]);
  const daily = useMemo(() => dailyProgress(sessions, dailyTarget), [sessions, dailyTarget]);
  const weekly = useMemo(() => weeklyProgress(sessions, weeklyTarget), [sessions, weeklyTarget]);

  const rows = useMemo(
    () =>
      subjects
        .map((subject) => {
          const time = subjectTimeProgress(subject, sessions);
          const syl = syllabusProgress(topicsOf(topics, subject._id));
          return { subject, time, syl };
        })
        // Lowest completion first; subjects without a plan go last, ties by name.
        .sort((a, b) => Number(b.time.hasPlan) - Number(a.time.hasPlan) || a.time.completedPct - b.time.completedPct || a.subject.name.localeCompare(b.subject.name)),
    [subjects, sessions, topics],
  );

  const exList = useMemo(() => upcomingExams(exams), [exams]);
  const subjectName = useMemo(() => new Map(subjects.map((s) => [s._id, s.name])), [subjects]);

  const resetForm = () => {
    setTitle('');
    setDate('');
    setType('exam');
    setSubjectId('none');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !date) return;
    setSaving(true);
    try {
      await data.addExam({ title: title.trim(), date, type, subjectId: subjectId === 'none' ? null : subjectId });
      setDialogOpen(false);
      resetForm();
    } catch (err) {
      toast({ variant: 'destructive', title: 'Could not add', description: err instanceof Error ? err.message : 'Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await data.deleteExam(id);
    } catch (err) {
      toast({ variant: 'destructive', title: 'Could not delete', description: err instanceof Error ? err.message : 'Please try again.' });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading overview">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-[72px] rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-56 rounded-2xl" />
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card p-8 text-center">
        <AlertCircle className="h-6 w-6 text-destructive" aria-hidden="true" />
        <div>
          <p className="font-medium">Could not load your study data</p>
          <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        </div>
        <Button variant="outline" onClick={() => reload()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="animate-fade-up space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Today" value={formatDuration(stats.today)} />
        <Stat label="This week" value={formatDuration(stats.week)} />
        <Stat label="Total hours" value={`${formatHours(stats.total / 60)}h`} />
        <Stat label="Current streak" value={`${stats.streak} day${stats.streak === 1 ? '' : 's'}`} />
        <Stat label="Subjects" value={String(subjects.length)} hint={`${topics.length} topic${topics.length === 1 ? '' : 's'}`} />
      </div>

      <Card title="Overall study progress">
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Time progress</h3>
            {overall.hasPlan ? (
              <div className="flex flex-wrap items-center gap-5">
                <ProgressRing value={overall.completedPct} size={132} sublabel="completed" />
                <dl className="min-w-[10rem] flex-1 space-y-1.5 text-sm">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Completed</dt>
                    <dd className="font-medium tabular-nums">{overall.completedPct}%</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Remaining</dt>
                    <dd className="font-medium tabular-nums">{overall.remainingPct}%</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Total planned</dt>
                    <dd className="font-medium tabular-nums">{formatHours(overall.plannedHours)}h</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Completed hours</dt>
                    <dd className="font-medium tabular-nums">{formatHours(overall.countedHours)}h</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Remaining hours</dt>
                    <dd className="font-medium tabular-nums">{formatHours(overall.remainingHours)}h</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-border p-5 text-center">
                <p className="text-sm font-medium">Add planned hours to a subject to track progress</p>
                <p className="mt-1 text-xs text-muted-foreground">Focused time is compared against the hours you plan for each subject.</p>
                {onGoTo && (
                  <Button variant="outline" className="mt-3 h-10" onClick={() => onGoTo('subjects')}>
                    Go to Subjects
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="md:border-l md:border-border md:pl-6">
            <h3 className="mb-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">Syllabus progress</h3>
            {syllabus.total > 0 ? (
              <div className="flex items-center gap-4">
                <ProgressRing value={syllabus.completedPct} size={88} stroke={8} />
                <p className="text-sm">
                  Syllabus: {syllabus.done} of {syllabus.total} topics completed — {syllabus.completedPct}%
                  <span className="mt-1 block text-xs text-muted-foreground">{syllabus.remaining} remaining</span>
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No topics yet. Add topics to a subject to track your syllabus.</p>
            )}
          </div>
        </div>
      </Card>

      <Card title="Subjects">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No subjects yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map(({ subject, time, syl }) => (
              <li key={subject._id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                {time.hasPlan ? (
                  <>
                    <p className="break-words text-sm">
                      <span className="font-medium">{subject.name}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        — {time.completedPct}% completed | {time.remainingPct}% remaining · {formatHours(time.countedHours)}h of {formatHours(time.plannedHours)}h
                      </span>
                    </p>
                    <Bar value={time.completedPct} label={`${subject.name} time progress`} />
                  </>
                ) : (
                  <>
                    <p className="break-words text-sm font-medium">{subject.name}</p>
                    <SetPlanHint onGoTo={onGoTo} />
                  </>
                )}
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">
                    {syl.total > 0 ? `${syl.done}/${syl.total} topics · ${syl.completedPct}%` : 'No topics yet'}
                  </p>
                  {syl.total > 0 && <Bar thin value={syl.completedPct} label={`${subject.name} syllabus progress`} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Daily target">
          <div className="space-y-2">
            <p className="text-sm">
              Today {formatDuration(daily.minutes)} of {formatDuration(daily.targetMinutes)} — {daily.completedPct}%
            </p>
            <Bar value={daily.completedPct} label="Daily target progress" />
          </div>
        </Card>
        <Card title="Weekly target">
          <div className="space-y-2">
            <p className="text-sm">
              This week {formatDuration(weekly.minutes)} of {formatHours(weekly.targetHours)}h — {weekly.completedPct}%
            </p>
            <Bar value={weekly.completedPct} label="Weekly target progress" />
          </div>
        </Card>
      </div>

      <Card title="Activity">
        <StudyHeatmap sessions={sessions} dailyTargetMinutes={dailyTarget} />
      </Card>

      <Card
        title="Upcoming exams & deadlines"
        action={
          <Button variant="outline" className="h-10" onClick={() => setDialogOpen(true)}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> Add
          </Button>
        }
      >
        {exList.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-4 text-center text-sm text-muted-foreground">
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
            Nothing coming up.
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {exList.map((ex) => {
              const days = daysUntil(ex.date);
              const linked = ex.subjectId ? subjectName.get(ex.subjectId) : undefined;
              return (
                <li key={ex._id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{ex.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {format(parseISO(ex.date), 'd MMM yyyy')} · {ex.type === 'exam' ? 'Exam' : 'Deadline'}
                      {linked ? ` · ${linked}` : ''}
                    </p>
                  </div>
                  <Badge variant={days <= 3 ? 'destructive' : 'secondary'} className="shrink-0">
                    {dueLabel(days)}
                  </Badge>
                  <Button size="icon" variant="ghost" className="h-10 w-10 shrink-0" aria-label={`Delete ${ex.title}`} onClick={() => remove(ex._id)}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Dialog
        open={dialogOpen}
        onOpenChange={(o) => {
          setDialogOpen(o);
          if (!o) resetForm();
        }}
      >
        <DialogContent>
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Add exam or deadline</DialogTitle>
              <DialogDescription>It will show up here until the date passes.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="exam-title">Title</Label>
              <Input id="exam-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Midterm" maxLength={120} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="exam-date">Date</Label>
                <Input id="exam-date" type="date" min={todayKey()} value={date} onChange={(e) => setDate(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exam-type">Type</Label>
                <Select value={type} onValueChange={(v) => setType(v as 'exam' | 'deadline')}>
                  <SelectTrigger id="exam-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="exam">Exam</SelectItem>
                    <SelectItem value="deadline">Deadline</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exam-subject">Subject (optional)</Label>
              <Select value={subjectId} onValueChange={setSubjectId}>
                <SelectTrigger id="exam-subject">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No subject</SelectItem>
                  {subjects.map((s) => (
                    <SelectItem key={s._id} value={s._id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDialogOpen(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !title.trim() || !date}>
                {saving ? 'Adding…' : 'Add'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
