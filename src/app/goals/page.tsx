'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { CheckCircle2, Pause, Pencil, Play, PlusCircle, Target, Trash2, X } from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type Category = 'health' | 'career' | 'learning' | 'money' | 'personal';
type Status = 'active' | 'done' | 'paused';
type Milestone = { text: string; done: boolean };
type Goal = {
  _id: string;
  title: string;
  description?: string;
  category: Category;
  targetDate?: string | null;
  status: Status;
  milestones: Milestone[];
  createdAt: string;
};
type GoalInput = {
  title: string;
  description?: string;
  category: Category;
  targetDate?: string | null;
  milestones: Milestone[];
};

const CATEGORIES: { value: Category; label: string }[] = [
  { value: 'health', label: 'Health' },
  { value: 'career', label: 'Career' },
  { value: 'learning', label: 'Learning' },
  { value: 'money', label: 'Money' },
  { value: 'personal', label: 'Personal' },
];
const categoryLabel = (c: Category) => CATEGORIES.find((x) => x.value === c)?.label ?? c;

function progressOf(goal: Goal): number {
  const total = goal.milestones.length;
  if (total === 0) return goal.status === 'done' ? 100 : 0;
  return Math.round((goal.milestones.filter((m) => m.done).length / total) * 100);
}

function DaysLeft({ goal }: { goal: Goal }) {
  if (!goal.targetDate || goal.status === 'done') return null;
  const days = differenceInCalendarDays(parseISO(goal.targetDate), new Date());
  let label: string;
  if (days < 0) label = `Overdue by ${-days} day${days === -1 ? '' : 's'}`;
  else if (days === 0) label = 'Due today';
  else label = `${days} day${days === 1 ? '' : 's'} left`;
  return (
    <Badge variant={days < 0 ? 'destructive' : 'secondary'} title={format(parseISO(goal.targetDate), 'PPP')}>
      {label}
    </Badge>
  );
}

function GoalDialog({
  open,
  goal,
  saving,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  goal: Goal | null;
  saving: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: GoalInput) => void;
}) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<Category>('personal');
  const [targetDate, setTargetDate] = useState('');
  const [description, setDescription] = useState('');
  const [milestones, setMilestones] = useState<Milestone[]>([]);

  useEffect(() => {
    if (!open) return;
    setTitle(goal?.title ?? '');
    setCategory(goal?.category ?? 'personal');
    setTargetDate(goal?.targetDate ?? '');
    setDescription(goal?.description ?? '');
    setMilestones(goal ? goal.milestones.map((m) => ({ ...m })) : []);
  }, [open, goal]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onSubmit({
      title: title.trim(),
      description: description.trim(),
      category,
      // null (not undefined) so clearing the date on edit is actually sent to the API.
      targetDate: targetDate || null,
      milestones: milestones.filter((m) => m.text.trim()).map((m) => ({ text: m.text.trim(), done: m.done })),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{goal ? 'Edit goal' : 'New goal'}</DialogTitle>
            <DialogDescription>Break a goal into milestones to track your progress.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="goal-title">Title</Label>
            <Input id="goal-title" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="goal-category">Category</Label>
              <Select value={category} onValueChange={(v) => setCategory(v as Category)}>
                <SelectTrigger id="goal-category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="goal-date">Target date</Label>
              <Input id="goal-date" type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="goal-desc">Description</Label>
            <Textarea id="goal-desc" value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label className="block">Milestones</Label>
            {milestones.map((m, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  aria-label={`Milestone ${i + 1}`}
                  value={m.text}
                  maxLength={200}
                  placeholder={`Milestone ${i + 1}`}
                  onChange={(e) => setMilestones((prev) => prev.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove milestone ${i + 1}`}
                  onClick={() => setMilestones((prev) => prev.filter((_, j) => j !== i))}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={milestones.length >= 20}
              onClick={() => setMilestones((prev) => [...prev, { text: '', done: false }])}
            >
              <PlusCircle className="mr-2 h-4 w-4" /> Add milestone
            </Button>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving ? 'Saving...' : 'Save goal'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GoalCard({
  goal,
  onToggleMilestone,
  onStatus,
  onEdit,
  onDelete,
}: {
  goal: Goal;
  onToggleMilestone: (goal: Goal, index: number) => void;
  onStatus: (goal: Goal, status: Status) => void;
  onEdit: (goal: Goal) => void;
  onDelete: (goal: Goal) => void;
}) {
  const pct = progressOf(goal);
  return (
    <Card className={cn('flex min-w-0 flex-col', goal.status !== 'active' && 'opacity-80')}>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{categoryLabel(goal.category)}</Badge>
          {goal.status !== 'active' && <Badge variant="secondary" className="capitalize">{goal.status}</Badge>}
          <DaysLeft goal={goal} />
        </div>
        <CardTitle className="text-lg leading-snug break-words">{goal.title}</CardTitle>
        {goal.description && <p className="text-sm text-muted-foreground whitespace-pre-wrap break-words">{goal.description}</p>}
      </CardHeader>
      <CardContent className="flex-grow space-y-3">
        <div className="space-y-1">
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>Progress</span>
            <span>{pct}%</span>
          </div>
          <Progress value={pct} aria-label={`${goal.title} progress`} />
        </div>
        {goal.milestones.length > 0 && (
          <ul className="space-y-2">
            {goal.milestones.map((m, i) => {
              const id = `${goal._id}-m-${i}`;
              return (
                <li key={i} className="flex items-start gap-2">
                  <Checkbox id={id} checked={m.done} onCheckedChange={() => onToggleMilestone(goal, i)} className="mt-1" />
                  <label htmlFor={id} className={cn('min-w-0 flex-1 cursor-pointer text-sm break-words', m.done && 'line-through text-muted-foreground')}>
                    {m.text}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        {goal.status === 'done' ? (
          <Button size="sm" variant="outline" className="h-10" onClick={() => onStatus(goal, 'active')}>
            <Play className="mr-1 h-4 w-4" /> Reopen
          </Button>
        ) : (
          <>
            <Button size="sm" className="h-10" onClick={() => onStatus(goal, 'done')}>
              <CheckCircle2 className="mr-1 h-4 w-4" /> Done
            </Button>
            {goal.status === 'paused' ? (
              <Button size="sm" variant="outline" className="h-10" onClick={() => onStatus(goal, 'active')}>
                <Play className="mr-1 h-4 w-4" /> Resume
              </Button>
            ) : (
              <Button size="sm" variant="outline" className="h-10" onClick={() => onStatus(goal, 'paused')}>
                <Pause className="mr-1 h-4 w-4" /> Pause
              </Button>
            )}
          </>
        )}
        <div className="ml-auto flex gap-1">
          <Button size="icon" variant="ghost" aria-label={`Edit ${goal.title}`} onClick={() => onEdit(goal)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button size="icon" variant="ghost" className="text-destructive hover:text-destructive" aria-label={`Delete ${goal.title}`} onClick={() => onDelete(goal)}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </CardFooter>
    </Card>
  );
}

export default function GoalsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | Status>('active');
  const [categoryFilter, setCategoryFilter] = useState<'all' | Category>('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Goal | null>(null);

  const fail = useCallback(
    (title: string, err: unknown) => {
      toast({ variant: 'destructive', title, description: err instanceof Error ? err.message : 'Please try again.' });
    },
    [toast],
  );

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoading(true);
    apiFetch<Goal[]>('/goals')
      .then((data) => {
        if (!cancelled) setGoals(data);
      })
      .catch((err) => !cancelled && fail('Could not load goals', err))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [user, fail]);

  // Latest request number per goal, so a slow older response can't overwrite a newer edit.
  const patchSeq = useRef<Record<string, number>>({});

  const patch = async (goal: Goal, body: Partial<Goal>, errTitle: string) => {
    const seq = (patchSeq.current[goal._id] = (patchSeq.current[goal._id] ?? 0) + 1);
    const isLatest = () => patchSeq.current[goal._id] === seq;
    setGoals((prev) => prev.map((g) => (g._id === goal._id ? { ...g, ...body } : g)));
    try {
      const saved = await apiFetch<Goal>(`/goals/${goal._id}`, { method: 'PATCH', body: JSON.stringify(body) });
      if (isLatest()) setGoals((prev) => prev.map((g) => (g._id === saved._id ? saved : g)));
      return true;
    } catch (err) {
      // Roll back only this goal, and only if nothing newer has been applied to it.
      if (isLatest()) setGoals((prev) => prev.map((g) => (g._id === goal._id ? goal : g)));
      fail(errTitle, err);
      return false;
    }
  };

  const toggleMilestone = (goal: Goal, index: number) => {
    const milestones = goal.milestones.map((m, i) => (i === index ? { text: m.text, done: !m.done } : { text: m.text, done: m.done }));
    void patch(goal, { milestones }, 'Could not update milestone');
  };

  const submit = async (data: GoalInput) => {
    setSaving(true);
    try {
      if (editing) {
        if (await patch(editing, data, 'Could not save goal')) setDialogOpen(false);
      } else {
        const created = await apiFetch<Goal>('/goals', { method: 'POST', body: JSON.stringify(data) });
        setGoals((prev) => [created, ...prev]);
        setDialogOpen(false);
      }
    } catch (err) {
      fail('Could not save goal', err);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const goal = deleting;
    setDeleting(null);
    try {
      await apiFetch(`/goals/${goal._id}`, { method: 'DELETE' });
      setGoals((prev) => prev.filter((g) => g._id !== goal._id));
    } catch (err) {
      fail('Could not delete goal', err);
    }
  };

  const visible = useMemo(
    () =>
      goals.filter(
        (g) => (statusFilter === 'all' || g.status === statusFilter) && (categoryFilter === 'all' || g.category === categoryFilter),
      ),
    [goals, statusFilter, categoryFilter],
  );

  return (
    <AppLayout>
      <div className="space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold font-headline">Goals</h1>
          <Button
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <PlusCircle className="mr-2 h-4 w-4" /> New goal
          </Button>
        </header>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <Tabs value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | Status)}>
            <TabsList className="w-full sm:w-auto">
              <TabsTrigger value="active">Active</TabsTrigger>
              <TabsTrigger value="paused">Paused</TabsTrigger>
              <TabsTrigger value="done">Done</TabsTrigger>
              <TabsTrigger value="all">All</TabsTrigger>
            </TabsList>
          </Tabs>
          <Select value={categoryFilter} onValueChange={(v) => setCategoryFilter(v as 'all' | Category)}>
            <SelectTrigger className="w-full sm:w-44" aria-label="Filter by category">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {CATEGORIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-56 w-full" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center text-muted-foreground">
            <Target className="h-10 w-10" />
            <p>{goals.length === 0 ? 'No goals yet.' : 'No goals match these filters.'}</p>
            {goals.length === 0 && <p className="text-sm">Tap &quot;New goal&quot; to set your first one.</p>}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {visible.map((g) => (
              <GoalCard
                key={g._id}
                goal={g}
                onToggleMilestone={toggleMilestone}
                onStatus={(goal, status) => void patch(goal, { status }, 'Could not update goal')}
                onEdit={(goal) => {
                  setEditing(goal);
                  setDialogOpen(true);
                }}
                onDelete={setDeleting}
              />
            ))}
          </div>
        )}
      </div>

      <GoalDialog open={dialogOpen} goal={editing} saving={saving} onOpenChange={setDialogOpen} onSubmit={submit} />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this goal?</AlertDialogTitle>
            <AlertDialogDescription>"{deleting?.title}" and its milestones will be permanently removed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppLayout>
  );
}
