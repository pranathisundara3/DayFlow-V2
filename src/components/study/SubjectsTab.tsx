'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BookOpen, ChevronDown, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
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
import { useToast } from '@/hooks/use-toast';
import type { StudyData } from '@/hooks/use-study-data';
import {
  MASTERY_LABEL,
  MASTERY_ORDER,
  daysUntil,
  formatHours,
  masteryCounts,
  subjectTimeProgress,
  syllabusProgress,
  todayKey,
  topicsOf,
  weakTopics,
  type StudySubject,
  type StudyTopic,
} from '@/lib/study';
import { cn } from '@/lib/utils';
import { MASTERY_ICON, MASTERY_STYLE, MasteryBar, MasterySelector } from './MasteryBits';

const MAX_BULK = 50;

type OnError = (e: unknown, title: string) => void;

function Bar({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${value}%` }} />
    </div>
  );
}

/** Number that commits on blur/Enter. */
function NumberField({ label, value, max, onCommit }: { label: string; value: number; max: number; onCommit: (n: number) => Promise<unknown> | void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.max(0, Math.min(max, Number(text)));
    if (!Number.isFinite(n) || text.trim() === '') return setText(String(value));
    if (n !== value) {
      setText(String(n));
      // Put the old value back when the save fails, otherwise the box shows a number that was never stored.
      Promise.resolve(onCommit(n)).catch(() => setText(String(value)));
    } else setText(String(value));
  };
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {label}
      <input
        type="number"
        min={0}
        max={max}
        step={0.5}
        inputMode="decimal"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="w-16 rounded-full border border-border/70 bg-background/70 px-2 py-1 text-center text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/40"
      />
      h
    </label>
  );
}

function TopicRow({ topic, data, onError }: { topic: StudyTopic; data: StudyData; onError: OnError }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(topic.name);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(e, msg);
    } finally {
      setBusy(false);
    }
  };
  const finished = useRef(false);
  const saveName = () => {
    if (finished.current) return;
    finished.current = true;
    setEditing(false);
    const n = name.trim();
    if (!n || n === topic.name) return setName(topic.name);
    run(() => data.updateTopic(topic._id, { name: n }), 'Could not rename topic');
  };
  const rev = topic.nextRevision ? daysUntil(topic.nextRevision) : null;
  const needs = topic.mastery === 'needs_revision';
  return (
    <li className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-3 py-2 transition-colors', needs ? 'border-destructive/50 bg-destructive/5' : 'border-border/50 bg-background/40')}>
      <input
        type="checkbox"
        checked={topic.completed}
        aria-label={`Mark "${topic.name}" as covered`}
        onChange={(e) => run(() => data.updateTopic(topic._id, { completed: e.target.checked, today: todayKey() }), 'Could not update topic')}
        className="h-4 w-4 shrink-0 cursor-pointer accent-primary"
      />
      <div className="min-w-0 flex-1 basis-40">
        {editing ? (
          <input
            autoFocus
            value={name}
            aria-label="Topic name"
            maxLength={150}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') saveName();
              if (e.key === 'Escape') {
                finished.current = true;
                setName(topic.name);
                setEditing(false);
              }
            }}
            className="w-full rounded-lg border border-border/70 bg-background px-2 py-0.5 text-sm outline-none focus:ring-2 focus:ring-primary/40"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              finished.current = false;
              setName(topic.name);
              setEditing(true);
            }}
            title="Click to rename" className={cn('block max-w-full truncate text-left text-sm hover:underline', topic.completed && 'text-muted-foreground line-through')}>
            {topic.name}
          </button>
        )}
      </div>
      {rev !== null && (
        <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', rev <= 0 ? 'bg-destructive/15 text-destructive' : 'bg-muted text-muted-foreground')}>
          {rev <= 0 ? 'Revision due' : `Revise in ${rev}d`}
        </span>
      )}
      <MasterySelector value={topic.mastery} disabled={busy} onChange={(m) => run(() => data.updateTopic(topic._id, { mastery: m }), 'Could not update mastery')} />
      <button type="button" aria-label={`Delete topic ${topic.name}`} disabled={busy} onClick={() => run(() => data.deleteTopic(topic._id), 'Could not delete topic')} className="rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive">
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

function SubjectCard({ subject, data, focused, onError, onDelete }: { subject: StudySubject; data: StudyData; focused: boolean; onError: OnError; onDelete: (s: StudySubject) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(focused);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (focused) {
      setOpen(true);
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focused]);

  const topics = useMemo(() => topicsOf(data.topics, subject._id), [data.topics, subject._id]);
  const time = subjectTimeProgress(subject, data.sessions);
  const syl = syllabusProgress(topics);
  const counts = masteryCounts(topics);

  const patch = (p: { plannedHours?: number; weeklyTargetHours?: number }) =>
    data.updateSubject(subject._id, p).catch((e) => {
      onError(e, 'Could not update subject');
      throw e;
    });

  // Pasted syllabus lines often carry bullets or numbering ("- Paging", "2. Threads"); keep only the topic text.
  const lines = [...new Set(draft.split(/\r?\n/).map((l) => l.trim().replace(/^(?:[-*•–—▪●○]+|\d{1,3}[.)])\s+/, '').trim()).filter(Boolean))];

  const addTopics = async () => {
    const names = lines.slice(0, MAX_BULK);
    if (!names.length || adding) return;
    setAdding(true);
    let added = 0;
    try {
      for (const name of names) {
        await data.addTopic({ subjectId: subject._id, name: name.slice(0, 150) });
        added++;
      }
      setDraft('');
    } catch (e) {
      // Keep only the lines that were not saved so a retry does not duplicate topics.
      setDraft(lines.slice(added).join('\n'));
      onError(e, 'Could not add topics');
    } finally {
      setAdding(false);
    }
  };

  return (
    <div ref={ref} className="today-card space-y-4">
      <div className="flex items-start gap-2">
        <button type="button" aria-expanded={open} aria-label={open ? 'Collapse topics' : 'Expand topics'} onClick={() => setOpen((o) => !o)} className="round-btn mt-0.5">
          <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
        </button>
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="truncate text-base font-semibold">{subject.name}</h3>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <NumberField label="Planned" value={subject.plannedHours} max={10000} onCommit={(n) => patch({ plannedHours: n })} />
            <NumberField label="Weekly target" value={subject.weeklyTargetHours} max={168} onCommit={(n) => patch({ weeklyTargetHours: n })} />
          </div>
        </div>
        <button type="button" aria-label={`Delete subject ${subject.name}`} onClick={() => onDelete(subject)} className="rounded-full p-2 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive">
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Time studied</p>
          <Bar value={time.completedPct} label={`${subject.name} time progress`} />
          <p className="text-xs text-muted-foreground">
            {time.hasPlan
              ? `${formatHours(time.focusedHours)}h of ${formatHours(time.plannedHours)}h focused — ${time.completedPct}% completed | ${time.remainingPct}% remaining`
              : `${formatHours(time.focusedHours)}h focused. Set planned hours to track progress.`}
          </p>
        </div>
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Syllabus covered</p>
          <Bar value={syl.completedPct} label={`${subject.name} syllabus progress`} />
          <p className="text-xs text-muted-foreground">{syl.total ? `${syl.done} of ${syl.total} topics — ${syl.completedPct}%` : 'No topics yet.'}</p>
        </div>
      </div>

      {topics.length > 0 && <MasteryBar counts={counts} className="h-1.5" />}

      {open && (
        <div className="space-y-3">
          {topics.length > 0 && (
            <ul className="space-y-2">
              {topics.map((t) => (
                <TopicRow key={t._id} topic={t} data={data} onError={onError} />
              ))}
            </ul>
          )}
          <div className="flex items-start gap-2">
            <textarea
              rows={Math.min(6, Math.max(1, draft.split('\n').length))}
              value={draft}
              aria-label={`Add topics to ${subject.name}`}
              placeholder="Add a topic (Enter) or paste several lines"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  addTopics();
                }
              }}
              className="min-h-9 w-full resize-none rounded-2xl border border-border/70 bg-background/70 px-4 py-2 text-sm outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-primary/40"
            />
            <Button type="button" size="sm" className="rounded-full" onClick={addTopics} disabled={adding || lines.length === 0}>
              <Plus className="mr-1 h-4 w-4" />
              Add
            </Button>
          </div>
          {lines.length > MAX_BULK && <p className="text-xs text-destructive">Only the first {MAX_BULK} lines will be added.</p>}
        </div>
      )}
    </div>
  );
}

export function SubjectsTab({ data, focusSubjectId }: { data: StudyData; focusSubjectId?: string }) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [planned, setPlanned] = useState('');
  const [weekly, setWeekly] = useState('');
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<StudySubject | null>(null);

  const onError: OnError = (e, title) => toast({ variant: 'destructive', title, description: e instanceof Error ? e.message : undefined });

  const counts = useMemo(() => masteryCounts(data.topics), [data.topics]);
  const weak = useMemo(() => weakTopics(data.topics), [data.topics]);
  const subjectName = (id: string) => data.subjects.find((s) => s._id === id)?.name ?? 'Subject';

  const addSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || saving) return;
    setSaving(true);
    try {
      await data.addSubject({
        name: n,
        plannedHours: Math.min(10000, Math.max(0, Number(planned) || 0)),
        weeklyTargetHours: Math.min(168, Math.max(0, Number(weekly) || 0)),
      });
      setName('');
      setPlanned('');
      setWeekly('');
    } catch (err) {
      onError(err, 'Could not add subject');
    } finally {
      setSaving(false);
    }
  };

  if (data.isLoading)
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-28 rounded-3xl" />
        <Skeleton className="h-48 rounded-3xl" />
        <Skeleton className="h-48 rounded-3xl" />
      </div>
    );

  if (data.error)
    return (
      <div className="today-card flex flex-col items-center gap-3 py-10 text-center" role="alert">
        <AlertTriangle className="h-8 w-8 text-destructive" />
        <p className="text-sm font-medium">Could not load your subjects</p>
        <p className="text-xs text-muted-foreground">{data.error}</p>
        <Button variant="outline" className="rounded-full" onClick={() => data.reload()}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Retry
        </Button>
      </div>
    );

  return (
    <div className="space-y-5">
      {data.topics.length > 0 && (
        <section className="today-card space-y-4" aria-label="Knowledge mastery overview">
          <h2 className="today-card-title">Knowledge mastery</h2>
          <MasteryBar counts={counts} className="h-3" />
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {MASTERY_ORDER.map((m) => {
              const Icon = MASTERY_ICON[m];
              return (
                <li key={m} className="flex items-center gap-2 text-xs">
                  <span className={cn('flex h-6 w-6 items-center justify-center rounded-full', MASTERY_STYLE[m].chip)}>
                    <Icon className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <span className="text-muted-foreground">{MASTERY_LABEL[m]}</span>
                  <span className="font-semibold">{counts[m]}</span>
                </li>
              );
            })}
          </ul>
          {weak.length > 0 && (
            <div className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-destructive">
                <AlertTriangle className="h-3.5 w-3.5" /> Needs attention
              </h3>
              <ul className="space-y-1.5">
                {weak.slice(0, 6).map((t) => (
                  <li key={t._id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-destructive/5 px-3 py-1.5 text-sm">
                    <span className="min-w-0 truncate">
                      <span className="text-muted-foreground">{subjectName(t.subjectId)} · </span>
                      {t.name}
                    </span>
                    <span className="text-xs text-muted-foreground">{t.mastery === 'needs_revision' ? 'Marked needs revision' : 'Revision overdue'}</span>
                  </li>
                ))}
                {weak.length > 6 && <li className="px-3 text-xs text-muted-foreground">+{weak.length - 6} more</li>}
              </ul>
            </div>
          )}
        </section>
      )}

      <form onSubmit={addSubject} className="today-card flex flex-wrap items-end gap-3" aria-label="Add subject">
        <label className="min-w-40 flex-1 space-y-1 text-xs text-muted-foreground">
          Subject name
          <input className="pill-input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. Operating Systems" />
        </label>
        <label className="w-28 space-y-1 text-xs text-muted-foreground">
          Planned hours
          <input className="pill-input" type="number" min={0} step={0.5} inputMode="decimal" value={planned} onChange={(e) => setPlanned(e.target.value)} placeholder="100" />
        </label>
        <label className="w-28 space-y-1 text-xs text-muted-foreground">
          Weekly (opt.)
          <input className="pill-input" type="number" min={0} step={0.5} inputMode="decimal" value={weekly} onChange={(e) => setWeekly(e.target.value)} placeholder="6" />
        </label>
        <Button type="submit" className="rounded-full" disabled={!name.trim() || saving}>
          <Plus className="mr-1 h-4 w-4" />
          Add subject
        </Button>
      </form>

      {data.subjects.length === 0 ? (
        <div className="today-card flex flex-col items-center gap-3 py-10 text-center">
          <BookOpen className="h-9 w-9 text-primary" />
          <p className="font-medium">No subjects yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">1. Add a subject above. 2. Set its planned hours so progress can be tracked. 3. Add its topics and tick them off as you cover them.</p>
        </div>
      ) : (
        data.subjects.map((s) => <SubjectCard key={s._id} subject={s} data={data} focused={focusSubjectId === s._id} onError={onError} onDelete={setToDelete} />)
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {toDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>All of its topics and revision schedules will be deleted. Study sessions you already logged are kept.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const s = toDelete;
                if (s) data.deleteSubject(s._id).catch((e) => onError(e, 'Could not delete subject'));
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default SubjectsTab;
