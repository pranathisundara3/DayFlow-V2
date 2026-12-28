'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ListChecks, Plus, Star, Trash2, X } from 'lucide-react';
import { TodayCard } from '@/components/today/TodayCard';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';

interface ApiTask {
  _id: string;
  text: string;
  completed: boolean;
  priority?: 'high' | 'medium' | 'low';
  top?: boolean;
}

const MAX_TOP = 3;
const SLOT_PLACEHOLDERS = ['The one that matters most', 'Then this', 'And this'];
const LEAVE_MS = 650;

function errMessage(err: unknown, fallback: string) {
  return err instanceof Error && err.message ? err.message : fallback;
}

function RoundCheck({ checked, onClick, label }: { checked: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
        checked ? 'border-primary bg-primary text-primary-foreground animate-pop' : 'border-border hover:border-primary',
      )}
    >
      {checked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
    </button>
  );
}

function EditableText({
  text,
  struck,
  onSave,
}: {
  text: string;
  struck: boolean;
  onSave: (next: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);

  useEffect(() => setDraft(text), [text]);

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next && next !== text) onSave(next);
    else setDraft(text);
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        maxLength={500}
        aria-label="Edit task"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setDraft(text);
            setEditing(false);
          }
        }}
        className="min-w-0 flex-1 rounded-md bg-background/70 px-2 py-0.5 text-sm outline-none ring-2 ring-primary/40"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => !struck && setEditing(true)}
      className={cn(
        'min-w-0 flex-1 truncate rounded-md px-1 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
        struck ? 'text-muted-foreground line-through decoration-2' : 'text-foreground',
      )}
      title={text}
    >
      {text}
    </button>
  );
}

export function TopThreeCard() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [tasks, setTasks] = useState<ApiTask[] | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [slotDrafts, setSlotDrafts] = useState<string[]>(['', '', '']);
  const [todoDraft, setTodoDraft] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const tasksRef = useRef<ApiTask[]>([]);
  tasksRef.current = tasks ?? [];

  const fail = useCallback(
    (err: unknown, fallback: string) =>
      toast({ title: errMessage(err, fallback), variant: 'destructive' }),
    [toast],
  );

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    apiFetch<ApiTask[]>('/tasks')
      .then((docs) => !cancelled && setTasks(docs))
      .catch((err) => {
        if (cancelled) return;
        setTasks([]);
        fail(err, 'Could not load your tasks');
      });
    return () => {
      cancelled = true;
    };
  }, [user, fail]);

  // API is newest first; slots read oldest first so they keep their position.
  const topTasks = useMemo(
    () => (tasks ?? []).filter((t) => t.top && (!t.completed || leaving.has(t._id))).reverse(),
    [tasks, leaving],
  );
  const openTopCount = topTasks.filter((t) => !t.completed).length;
  const todos = (tasks ?? []).filter((t) => !t.top && !t.completed);
  const done = (tasks ?? []).filter((t) => t.completed && !leaving.has(t._id));
  const slotsFull = openTopCount >= MAX_TOP;

  const patch = useCallback(
    async (id: string, body: Partial<Pick<ApiTask, 'text' | 'completed' | 'top'>>, failMsg: string) => {
      const previous = tasksRef.current;
      setTasks(previous.map((t) => (t._id === id ? { ...t, ...body } : t)));
      try {
        const saved = await apiFetch<ApiTask>(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
        setTasks((cur) => (cur ?? []).map((t) => (t._id === id ? { ...t, ...saved } : t)));
        return true;
      } catch (err) {
        setTasks((cur) => (cur ?? []).map((t) => (t._id === id ? previous.find((p) => p._id === id) ?? t : t)));
        fail(err, failMsg);
        return false;
      }
    },
    [fail],
  );

  const create = async (text: string, top: boolean, after: () => void) => {
    const clean = text.trim();
    if (!clean || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const created = await apiFetch<ApiTask>('/tasks', {
        method: 'POST',
        body: JSON.stringify({ text: clean, completed: false, top }),
      });
      setTasks((cur) => [created, ...(cur ?? [])]);
      after();
    } catch (err) {
      fail(err, 'Could not add the task');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const toggle = (task: ApiTask) => {
    const completing = !task.completed;
    if (completing && task.top) {
      setLeaving((s) => new Set(s).add(task._id));
      window.setTimeout(
        () =>
          setLeaving((s) => {
            const n = new Set(s);
            n.delete(task._id);
            return n;
          }),
        LEAVE_MS,
      );
    }
    void patch(task._id, { completed: completing }, 'Could not update the task').then((ok) => {
      if (!ok) setLeaving((s) => (s.has(task._id) ? new Set([...s].filter((i) => i !== task._id)) : s));
    });
  };

  const remove = async (id: string) => {
    const previous = tasksRef.current;
    setTasks(previous.filter((t) => t._id !== id));
    try {
      await apiFetch(`/tasks/${id}`, { method: 'DELETE' });
    } catch (err) {
      setTasks(previous);
      fail(err, 'Could not delete the task');
    }
  };

  const promote = (task: ApiTask) => {
    if (slotsFull) return;
    void patch(task._id, { top: true }, 'Could not promote the task');
  };

  const removeRowBtn =
    'round-btn h-7 w-7 opacity-100 sm:opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100';

  return (
    <TodayCard title="Top three" icon={<ListChecks className="h-4 w-4" />}>
      {tasks === null ? (
        <div className="space-y-2" aria-busy="true" aria-label="Loading tasks">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 animate-pulse rounded-full bg-muted" />
          ))}
          <div className="h-9 animate-pulse rounded-full bg-muted/70" />
        </div>
      ) : (
        <>
          <ul className="space-y-2">
            {Array.from({ length: MAX_TOP }).map((_, i) => {
              const task = topTasks[i];
              if (!task) {
                return (
                  <li
                    key={`slot-${i}`}
                    className="flex items-center gap-2 rounded-full border border-dashed border-border/70 bg-background/50 px-2 py-1 focus-within:ring-2 focus-within:ring-primary/40"
                  >
                    <span className="h-6 w-6 shrink-0 rounded-full border-2 border-border/80" aria-hidden />
                    <input
                      value={slotDrafts[i]}
                      maxLength={500}
                      disabled={busy}
                      placeholder={SLOT_PLACEHOLDERS[i]}
                      aria-label={`Top priority ${i + 1}`}
                      onChange={(e) => setSlotDrafts((d) => d.map((v, j) => (j === i ? e.target.value : v)))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter')
                          void create(slotDrafts[i], true, () =>
                            setSlotDrafts((d) => d.map((v, j) => (j === i ? '' : v))),
                          );
                      }}
                      className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground"
                    />
                  </li>
                );
              }
              return (
                <li
                  key={task._id}
                  className={cn(
                    'group flex animate-fade-up items-center gap-2 rounded-full border border-border/60 bg-background/70 px-2 py-1.5 transition-opacity',
                    task.completed && 'opacity-70',
                  )}
                >
                  <RoundCheck
                    checked={task.completed}
                    label={task.completed ? `Mark "${task.text}" as not done` : `Complete "${task.text}"`}
                    onClick={() => toggle(task)}
                  />
                  <EditableText
                    text={task.text}
                    struck={task.completed}
                    onSave={(text) => void patch(task._id, { text }, 'Could not rename the task')}
                  />
                  {!task.completed && (
                    <button
                      type="button"
                      className={removeRowBtn}
                      aria-label={`Move "${task.text}" back to to-do`}
                      title="Move back to to-do"
                      onClick={() => void patch(task._id, { top: false }, 'Could not update the task')}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="mt-5">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">To do</h3>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void create(todoDraft, false, () => setTodoDraft(''));
              }}
            >
              <input
                className="pill-input"
                value={todoDraft}
                maxLength={500}
                disabled={busy}
                placeholder="Add a to-do"
                aria-label="Add a to-do"
                onChange={(e) => setTodoDraft(e.target.value)}
              />
              <button
                type="submit"
                className="round-btn"
                aria-label="Add to-do"
                disabled={busy || !todoDraft.trim()}
              >
                <Plus className="h-4 w-4" />
              </button>
            </form>

            {todos.length === 0 ? (
              <p className="py-4 text-center text-sm text-muted-foreground">All clear.</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {todos.map((task) => (
                  <li
                    key={task._id}
                    className="group flex animate-fade-up items-center gap-2 rounded-full px-2 py-1 transition-colors hover:bg-muted/60 focus-within:bg-muted/60"
                  >
                    <RoundCheck checked={false} label={`Complete "${task.text}"`} onClick={() => toggle(task)} />
                    <EditableText
                      text={task.text}
                      struck={false}
                      onSave={(text) => void patch(task._id, { text }, 'Could not rename the task')}
                    />
                    <button
                      type="button"
                      className={cn(removeRowBtn, slotsFull && 'cursor-not-allowed opacity-40 hover:bg-background/70 hover:text-muted-foreground sm:opacity-0')}
                      aria-label="Promote to top three"
                      aria-disabled={slotsFull}
                      title={slotsFull ? 'Your top three are full' : 'Promote to top three'}
                      onClick={() => promote(task)}
                    >
                      <Star className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className={removeRowBtn}
                      aria-label={`Delete "${task.text}"`}
                      title="Delete"
                      onClick={() => void remove(task._id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {done.length > 0 && (
              <div className="mt-3">
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                  aria-expanded={showDone}
                  onClick={() => setShowDone((v) => !v)}
                >
                  <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', !showDone && '-rotate-90')} />
                  Done ({done.length})
                </button>
                {showDone && (
                  <ul className="mt-1 space-y-1">
                    {done.map((task) => (
                      <li key={task._id} className="group flex animate-fade-up items-center gap-2 px-2 py-0.5">
                        <RoundCheck checked label={`Mark "${task.text}" as not done`} onClick={() => toggle(task)} />
                        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground line-through">
                          {task.text}
                        </span>
                        <button
                          type="button"
                          className={removeRowBtn}
                          aria-label={`Delete "${task.text}"`}
                          title="Delete"
                          onClick={() => void remove(task._id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </TodayCard>
  );
}
