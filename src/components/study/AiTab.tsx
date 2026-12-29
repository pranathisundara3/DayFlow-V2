'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, BookOpen, Check, Copy, FileText, HelpCircle, ListChecks, Loader2, RefreshCw, Sparkles, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { ApiError, apiFetch } from '@/lib/api-client';
import { weakTopics } from '@/lib/study';
import { cn } from '@/lib/utils';
import type { StudyData } from '@/hooks/use-study-data';

type Mode = 'explain' | 'summarize' | 'quiz' | 'revision';

const MODES: { id: Mode; label: string; hint: string; icon: typeof Sparkles }[] = [
  { id: 'explain', label: 'Explain a topic', hint: 'Plain-language explanation', icon: BookOpen },
  { id: 'summarize', label: 'Summarize notes', hint: 'Condense your notes', icon: FileText },
  { id: 'quiz', label: 'Generate quiz', hint: 'Test yourself', icon: HelpCircle },
  { id: 'revision', label: 'Revision questions', hint: 'Prompts to recall', icon: ListChecks },
];

const MAX_TEXT = 20000;
const MAX_FILE_BYTES = 100 * 1024;

type Result = { output: string; topic: string };

// ---------------------------------------------------------------- minimal safe Markdown

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (tok.startsWith('`')) out.push(<code key={key} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**')) out.push(<strong key={key} className="font-semibold text-foreground">{tok.slice(2, -2)}</strong>);
    else out.push(<em key={key}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Markdown({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const nodes: ReactNode[] = [];
    let i = 0;
    let k = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      if (line.trim().startsWith('```')) {
        const buf: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) buf.push(lines[i++]);
        i++;
        nodes.push(<pre key={k++} className="overflow-x-auto rounded-lg bg-muted p-3 text-xs leading-relaxed"><code>{buf.join('\n')}</code></pre>);
        continue;
      }
      const h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) {
        const lvl = h[1].length;
        nodes.push(
          <p key={k++} className={cn('font-semibold text-foreground', lvl <= 2 ? 'mt-1 text-base' : 'text-sm')}>{inline(h[2], `h${k}`)}</p>,
        );
        i++;
        continue;
      }
      if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
        const ordered = /^\s*\d+[.)]\s+/.test(line);
        const startNo = ordered ? parseInt(line.trim(), 10) : 1; // keep the model's numbering when a list is split by answer lines
        const items: string[] = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
        const Tag = ordered ? 'ol' : 'ul';
        nodes.push(
          <Tag key={k++} {...(ordered ? { start: startNo } : {})} className={cn('space-y-1 pl-5', ordered ? 'list-decimal' : 'list-disc')}>
            {items.map((it, j) => <li key={j}>{inline(it, `li${k}-${j}`)}</li>)}
          </Tag>,
        );
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const buf: string[] = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
        nodes.push(<blockquote key={k++} className="border-l-2 border-primary/40 pl-3 text-muted-foreground">{inline(buf.join(' '), `q${k}`)}</blockquote>);
        continue;
      }
      if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { nodes.push(<hr key={k++} className="border-border" />); i++; continue; }
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim() && !/^(\s*([-*+]|\d+[.)])\s+|#{1,6}\s|\s*>|```)/.test(lines[i])) buf.push(lines[i++]);
      if (buf.length === 0) { buf.push(lines[i++]); }
      nodes.push(<p key={k++}>{buf.map((b, j) => <Fragment key={j}>{j > 0 && <br />}{inline(b, `p${k}-${j}`)}</Fragment>)}</p>);
    }
    return nodes;
  }, [content]);

  return <div className="space-y-3 break-words text-sm leading-relaxed text-foreground/90">{blocks}</div>;
}

// ---------------------------------------------------------------- component

function friendlyError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 429) return "You've hit the hourly limit, try again later.";
    if (e.status === 503) return 'AI is not configured on the server. Add a free GEMINI_API_KEY or GROQ_API_KEY to backend/.env and restart the backend.';
    if (e.status === 502) return 'The AI service had a problem answering. Please try again in a moment.';
    return e.message;
  }
  return e instanceof Error ? e.message : 'Something went wrong.';
}

const fieldCls =
  'h-10 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

export function AiTab({ data }: { data: StudyData }) {
  const { toast } = useToast();
  const [status, setStatus] = useState<'loading' | 'ready' | 'unconfigured' | 'error'>('loading');
  const [statusError, setStatusError] = useState('');

  const [mode, setMode] = useState<Mode>('explain');
  const [subjectId, setSubjectId] = useState('');
  const [topicId, setTopicId] = useState('');
  const [freeTopic, setFreeTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [count, setCount] = useState(5);

  const [results, setResults] = useState<Partial<Record<Mode, Result>>>({});
  const [busy, setBusy] = useState<Mode | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Mode, string>>>({});
  const [copied, setCopied] = useState(false);
  const reqId = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const subjects = data.subjects;
  const topics = data.topics;
  const subject = subjects.find((s) => s._id === subjectId);
  // A subject/topic deleted elsewhere must not leave the pickers stuck on a value that no longer exists.
  const subjectValue = subject ? subjectId : '';
  const topicsForSubject = useMemo(() => (subjectValue ? topics.filter((t) => t.subjectId === subjectValue) : topics), [topics, subjectValue]);
  const chosenTopic = topics.find((t) => t._id === topicId);
  const topicValue = chosenTopic ? topicId : '';
  const topicName = (chosenTopic?.name ?? freeTopic).trim();
  const weak = useMemo(() => weakTopics(topics).slice(0, 6), [topics]);

  const checkStatus = useCallback(async () => {
    setStatus('loading');
    setStatusError('');
    try {
      const res = await apiFetch<{ configured: boolean }>('/study/ai/status');
      setStatus(res.configured ? 'ready' : 'unconfigured');
    } catch (e) {
      setStatusError(e instanceof Error ? e.message : 'Could not reach the server.');
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void checkStatus();
    return () => abortRef.current?.abort();
  }, [checkStatus]);

  const pickTopic = (id: string) => {
    setTopicId(id);
    const t = topics.find((x) => x._id === id);
    if (t) {
      setSubjectId(t.subjectId);
      setFreeTopic('');
    }
  };

  const pickSubject = (id: string) => {
    setSubjectId(id);
    if (chosenTopic && chosenTopic.subjectId !== id) setTopicId('');
  };

  const hasText = notes.trim().length > 0;
  const missing = (() => {
    if (mode === 'explain') return topicName ? '' : 'Choose or type a topic to explain.';
    if (mode === 'summarize') return hasText ? '' : 'Paste or upload some notes to summarize.';
    return topicName || hasText ? '' : 'Choose a topic or add some notes.';
  })();

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!/\.(txt|md)$/i.test(file.name)) {
      toast({ title: 'Unsupported file', description: 'Upload a .txt or .md file.', variant: 'destructive' });
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast({ title: 'File too large', description: 'Notes files must be under 100 KB.', variant: 'destructive' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      if (text.length > MAX_TEXT) {
        toast({ title: 'Too long', description: `That file has ${text.length.toLocaleString()} characters; the limit is ${MAX_TEXT.toLocaleString()}. Trim it and try again.`, variant: 'destructive' });
        return;
      }
      setNotes(text);
      toast({ title: 'Notes loaded', description: file.name });
    };
    reader.onerror = () => toast({ title: 'Could not read file', variant: 'destructive' });
    reader.readAsText(file);
  };

  const run = async () => {
    if (missing || busy) return;
    const runMode = mode;
    const id = ++reqId.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(runMode);
    setErrors((p) => ({ ...p, [runMode]: undefined }));
    const body: Record<string, unknown> = { mode: runMode };
    if (topicName) body.topic = topicName.slice(0, 200);
    if (subject) body.subject = subject.name.slice(0, 100);
    if (hasText && runMode !== 'explain') body.text = notes;
    if (runMode === 'quiz' || runMode === 'revision') body.count = count;
    try {
      const res = await apiFetch<{ mode: Mode; output: string }>('/study/ai', { method: 'POST', body: JSON.stringify(body), signal: ctrl.signal });
      if (id !== reqId.current) return;
      setResults((p) => ({ ...p, [runMode]: { output: res.output, topic: topicName } }));
    } catch (e) {
      if (id !== reqId.current || (e instanceof DOMException && e.name === 'AbortError')) return;
      setErrors((p) => ({ ...p, [runMode]: friendlyError(e) }));
    } finally {
      if (id === reqId.current) setBusy(null);
    }
  };

  const cancel = () => {
    reqId.current++;
    abortRef.current?.abort();
    setBusy(null);
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: 'Could not copy', description: 'Select the text and copy it manually.', variant: 'destructive' });
    }
  };

  // ---------------------------------------------------------------- states

  if (status === 'loading') {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Checking AI status">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-64 w-full rounded-2xl" />
      </div>
    );
  }

  if (status === 'unconfigured') {
    return (
      <div className="today-card animate-fade-up space-y-4 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Sparkles className="h-5 w-5" /></div>
          <div>
            <h3 className="text-base font-semibold">AI Study Companion is not set up yet</h3>
            <p className="text-sm text-muted-foreground">Explain topics, summarize notes and generate quizzes once an API key is added.</p>
          </div>
        </div>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm">
          <li>Get a free key: <a className="text-primary underline-offset-2 hover:underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a> (Gemini) or <a className="text-primary underline-offset-2 hover:underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">Groq</a>.</li>
          <li>Open <code className="rounded bg-muted px-1 py-0.5 text-xs">backend/.env</code> and add <code className="rounded bg-muted px-1 py-0.5 text-xs">GEMINI_API_KEY=your-key</code> (or <code className="rounded bg-muted px-1 py-0.5 text-xs">GROQ_API_KEY=your-key</code>).</li>
          <li>Restart the backend server.</li>
          <li>Come back here and press Check again.</li>
        </ol>
        <Button variant="outline" onClick={() => void checkStatus()}><RefreshCw className="mr-2 h-4 w-4" />Check again</Button>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="today-card animate-fade-up space-y-3 p-5 sm:p-6" role="alert">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div>
            <h3 className="text-base font-semibold">Couldn&apos;t check the AI service</h3>
            <p className="text-sm text-muted-foreground">{statusError || 'The backend did not respond.'} Make sure the backend is running and up to date.</p>
          </div>
        </div>
        <Button variant="outline" onClick={() => void checkStatus()}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button>
      </div>
    );
  }

  const result = results[mode];
  const error = errors[mode];
  const isBusy = busy === mode;
  const needsCount = mode === 'quiz' || mode === 'revision';
  const modeInfo = MODES.find((m) => m.id === mode)!;

  return (
    <div className="space-y-4 animate-fade-up motion-reduce:animate-none">
      <div role="tablist" aria-label="AI tools" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {MODES.map((m) => {
          const Icon = m.icon;
          const active = m.id === mode;
          return (
            <button
              key={m.id}
              role="tab"
              aria-selected={active}
              onClick={() => setMode(m.id)}
              className={cn(
                'flex items-center gap-2.5 rounded-2xl border p-3 text-left transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active ? 'border-primary bg-primary/10 shadow-sm' : 'border-border bg-card hover:border-primary/40 hover:bg-muted/50',
              )}
            >
              <Icon className={cn('h-5 w-5 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{m.label}</span>
                <span className="hidden truncate text-xs text-muted-foreground sm:block">{m.hint}</span>
              </span>
              {results[m.id] && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-label="Has result" />}
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="today-card space-y-4 p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
              Subject
              <select className={fieldCls} value={subjectValue} onChange={(e) => pickSubject(e.target.value)}>
                <option value="">Any subject</option>
                {subjects.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-xs font-medium text-muted-foreground">
              Topic
              <select className={fieldCls} value={topicValue} onChange={(e) => pickTopic(e.target.value)}>
                <option value="">{topicsForSubject.length ? 'Pick a topic…' : 'No topics yet'}</option>
                {topicsForSubject.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
              </select>
            </label>
          </div>

          {!topicValue && (
            <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
              Or type a topic
              <input
                className={cn(fieldCls, 'pill-input')}
                value={freeTopic}
                maxLength={200}
                onChange={(e) => setFreeTopic(e.target.value)}
                placeholder="e.g. Photosynthesis, Binary trees"
              />
            </label>
          )}

          {weak.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Ask about a weak topic</p>
              <div className="flex flex-wrap gap-1.5">
                {weak.map((t) => (
                  <button
                    key={t._id}
                    onClick={() => pickTopic(t._id)}
                    className={cn(
                      'max-w-full truncate rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      topicValue === t._id ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted',
                    )}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode !== 'explain' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ai-notes" className="text-xs font-medium text-muted-foreground">
                  Notes {mode === 'summarize' ? '(required)' : '(optional)'}
                </label>
                <Button type="button" variant="ghost" size="sm" className="h-10 px-3 text-xs" onClick={() => fileRef.current?.click()}>
                  <Upload className="mr-1.5 h-3.5 w-3.5" />Upload notes
                </Button>
                <input ref={fileRef} type="file" accept=".txt,.md,text/plain,text/markdown" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
              </div>
              <Textarea
                id="ai-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value.slice(0, MAX_TEXT))}
                placeholder="Paste your notes here…"
                rows={7}
                className="resize-y"
              />
              <p className={cn('text-right text-xs tabular-nums', notes.length >= MAX_TEXT ? 'text-destructive' : 'text-muted-foreground')}>
                {notes.length.toLocaleString()} / {MAX_TEXT.toLocaleString()}
              </p>
            </div>
          )}

          {needsCount && (
            <label className="block space-y-1.5 text-xs font-medium text-muted-foreground">
              <span className="flex justify-between"><span>Number of questions</span><span className="tabular-nums text-foreground">{count}</span></span>
              <input type="range" min={1} max={15} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-full accent-primary" />
            </label>
          )}

          <div className="space-y-2">
            {isBusy ? (
              <Button variant="outline" className="w-full" onClick={cancel}><X className="mr-2 h-4 w-4" />Cancel</Button>
            ) : (
              <Button className="w-full" onClick={() => void run()} disabled={!!missing || busy !== null}>
                <Sparkles className="mr-2 h-4 w-4" />{modeInfo.label}
              </Button>
            )}
            {missing && !isBusy && <p className="text-xs text-muted-foreground" role="status">{missing}</p>}
          </div>
        </div>

        <div className="today-card min-h-[16rem] p-4 sm:p-5" aria-live="polite">
          {isBusy ? (
            <div className="space-y-3" aria-busy="true">
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Thinking…</p>
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          ) : error ? (
            <div className="space-y-3" role="alert">
              <div className="flex items-start gap-2 text-sm"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" /><p>{error}</p></div>
              <Button variant="outline" className="h-10" onClick={() => void run()} disabled={!!missing}><RefreshCw className="mr-2 h-3.5 w-3.5" />Try again</Button>
            </div>
          ) : result ? (
            <div className="space-y-3 animate-fade-up motion-reduce:animate-none">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <p className="min-w-0 truncate text-xs font-medium text-muted-foreground">{modeInfo.label}{result.topic ? ` · ${result.topic}` : ''}</p>
                <div className="flex gap-1.5">
                  <Button variant="ghost" size="sm" className="h-10" onClick={() => void copy(result.output)}>
                    {copied ? <Check className="mr-1.5 h-3.5 w-3.5" /> : <Copy className="mr-1.5 h-3.5 w-3.5" />}{copied ? 'Copied' : 'Copy'}
                  </Button>
                  <Button variant="ghost" size="sm" className="h-10" onClick={() => void run()} disabled={!!missing}>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />Regenerate
                  </Button>
                </div>
              </div>
              <Markdown content={result.output} />
            </div>
          ) : (
            <div className="flex h-full min-h-[14rem] flex-col items-center justify-center gap-2 text-center text-muted-foreground">
              <modeInfo.icon className="h-8 w-8 text-primary/60" />
              <p className="text-sm font-medium text-foreground">{modeInfo.label}</p>
              <p className="max-w-xs text-xs">Pick a topic{mode !== 'explain' ? ' or add notes' : ''}, then press the button. Results appear here.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default AiTab;
