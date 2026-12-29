import { apiFetch } from '@/lib/api-client';
import type { SourceRecord, SourceType } from './types';

interface NoteDoc { _id: string; title?: string; content?: unknown; type?: string }
interface JournalDoc { _id?: string; date: string; title?: string; text?: string; gratitude?: string[] }
interface SubjectDoc { _id: string; name: string }
interface TopicDoc { _id: string; subjectId: string; name: string; notes?: string }
interface GoalDoc { _id: string; title: string; description?: string; milestones?: { text: string; done?: boolean }[] }

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function noteText(n: NoteDoc): string {
  if (typeof n.content === 'string') return n.content.trim();
  if (Array.isArray(n.content)) {
    return n.content
      .map((it) => {
        if (typeof it === 'string') return `- ${it}`;
        const o = it as { text?: unknown; completed?: unknown };
        return s(o?.text) ? `- [${o.completed ? 'x' : ' '}] ${s(o.text)}` : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

export const mapNotes = (docs: NoteDoc[]): SourceRecord[] =>
  docs.map((n) => ({ source: 'note' as const, recordId: n._id, title: s(n.title) || 'Untitled note', text: noteText(n) }));

export const mapJournal = (docs: JournalDoc[]): SourceRecord[] =>
  docs.map((j) => {
    const gratitude = (j.gratitude ?? []).map(s).filter(Boolean);
    const text = [s(j.text), gratitude.length ? `Grateful for:\n${gratitude.map((g) => `- ${g}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
    return { source: 'journal' as const, recordId: j._id ?? j.date, title: s(j.title) || `Journal ${j.date}`, text };
  });

export function mapStudy(topics: TopicDoc[], subjects: SubjectDoc[]): SourceRecord[] {
  const names = new Map(subjects.map((x) => [x._id, x.name]));
  return topics
    .filter((t) => s(t.notes))
    .map((t) => {
      const subject = names.get(t.subjectId);
      return { source: 'study' as const, recordId: t._id, title: subject ? `${subject}: ${t.name}` : t.name, text: s(t.notes) };
    });
}

export const mapGoals = (docs: GoalDoc[]): SourceRecord[] =>
  docs.map((g) => {
    const ms = (g.milestones ?? []).filter((m) => s(m.text)).map((m) => `- [${m.done ? 'x' : ' '}] ${s(m.text)}`);
    const text = [s(g.description), ms.length ? `Milestones:\n${ms.join('\n')}` : ''].filter(Boolean).join('\n\n');
    return { source: 'goal' as const, recordId: g._id, title: g.title, text };
  });

export interface GatheredSources {
  records: SourceRecord[];
  /** Sources that could not be fetched. Their existing index entries must be kept, not deleted. */
  failed: SourceType[];
}

/** Reads the user's text from the existing APIs. One failing source does not stop the others. */
export async function gatherSources(signal?: AbortSignal): Promise<GatheredSources> {
  const get = <T,>(path: string) => apiFetch<T[]>(path, { signal });
  const [notes, journal, subjects, topics, goals] = await Promise.allSettled([
    get<NoteDoc>('/notes'),
    get<JournalDoc>('/journal'),
    get<SubjectDoc>('/study/subjects'),
    get<TopicDoc>('/study/topics'),
    get<GoalDoc>('/goals'),
  ]);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const failed: SourceType[] = [];
  const records: SourceRecord[] = [];
  const take = <T,>(r: PromiseSettledResult<T[]>, source: SourceType): T[] | null => {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) return r.value;
    failed.push(source);
    return null;
  };
  const n = take(notes, 'note');
  if (n) records.push(...mapNotes(n));
  const j = take(journal, 'journal');
  if (j) records.push(...mapJournal(j));
  const t = take(topics, 'study');
  // Subject names are only decoration; topics are still indexed without them if that call failed.
  if (t) records.push(...mapStudy(t, subjects.status === 'fulfilled' && Array.isArray(subjects.value) ? subjects.value : []));
  const g = take(goals, 'goal');
  if (g) records.push(...mapGoals(g));
  if (failed.length === 4) throw new Error('Could not load your notes. Check your connection.');
  return { records, failed };
}
