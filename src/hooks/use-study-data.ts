'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { apiFetch } from '@/lib/api-client';
import type { Mastery, Rating, StudyExam, StudySessionDoc, StudySubject, StudyTopic } from '@/lib/study';

export type SessionInput = {
  date: string;
  subject: string;
  subjectId?: string | null;
  topicId?: string | null;
  minutes: number;
  pausedMinutes?: number;
  notes?: string;
  source?: 'timer' | 'manual';
};
export type SubjectInput = { name: string; plannedHours?: number; weeklyTargetHours?: number };
export type TopicInput = { subjectId: string; name: string };
export type TopicPatch = {
  name?: string;
  completed?: boolean;
  mastery?: Mastery;
  notes?: string;
  /** Client date used only to schedule the first revision when a topic is completed. */
  today?: string;
};
export type ExamInput = { title: string; date: string; subjectId?: string | null; type?: 'exam' | 'deadline' };

const byDateDesc = (a: StudySessionDoc, b: StudySessionDoc) =>
  b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? '');

/**
 * Loads everything the Study dashboard needs once and exposes mutations that keep the shared
 * state in sync, so a finished session or ticked topic updates every tab immediately.
 * Every action rejects on failure (state is rolled back where it was changed optimistically);
 * callers show the toast.
 */
export function useStudyData() {
  const { user } = useAuth();
  const uid = user?.uid;
  const [subjects, setSubjects] = useState<StudySubject[]>([]);
  const [topics, setTopics] = useState<StudyTopic[]>([]);
  const [sessions, setSessions] = useState<StudySessionDoc[]>([]);
  const [exams, setExams] = useState<StudyExam[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!uid) {
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    Promise.all([
      apiFetch<StudySubject[]>('/study/subjects'),
      apiFetch<StudyTopic[]>('/study/topics'),
      apiFetch<StudySessionDoc[]>('/study'),
      apiFetch<StudyExam[]>('/study/exams'),
    ])
      .then(([sub, top, ses, ex]) => {
        if (cancelled) return;
        setSubjects(sub);
        setTopics(top);
        setSessions(ses);
        setExams(ex);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load study data:', err);
        setError(err instanceof Error ? err.message : 'Could not load your study data.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [uid, version]);

  const actions = useMemo(() => {
    const json = (body: unknown) => JSON.stringify(body);

    return {
      // ---- sessions
      async addSession(input: SessionInput) {
        const doc = await apiFetch<StudySessionDoc>('/study', { method: 'POST', body: json(input) });
        setSessions((cur) => [doc, ...cur].sort(byDateDesc));
        return doc;
      },
      async updateSession(id: string, patch: Partial<SessionInput>) {
        const doc = await apiFetch<StudySessionDoc>(`/study/${id}`, { method: 'PATCH', body: json(patch) });
        setSessions((cur) => cur.map((s) => (s._id === id ? doc : s)).sort(byDateDesc));
        return doc;
      },
      async deleteSession(id: string) {
        let removed: StudySessionDoc | undefined;
        setSessions((cur) => {
          removed = cur.find((s) => s._id === id);
          return cur.filter((s) => s._id !== id);
        });
        try {
          await apiFetch(`/study/${id}`, { method: 'DELETE' });
        } catch (err) {
          if (removed) setSessions((cur) => [...cur, removed as StudySessionDoc].sort(byDateDesc));
          throw err;
        }
      },

      // ---- subjects
      async addSubject(input: SubjectInput) {
        const doc = await apiFetch<StudySubject>('/study/subjects', { method: 'POST', body: json(input) });
        setSubjects((cur) => [...cur, doc].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'accent' })));
        return doc;
      },
      async updateSubject(id: string, patch: Partial<SubjectInput>) {
        const doc = await apiFetch<StudySubject>(`/study/subjects/${id}`, { method: 'PATCH', body: json(patch) });
        setSubjects((cur) => cur.map((s) => (s._id === id ? doc : s)).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'accent' })));
        // The server renames the subject on its linked sessions too.
        if (patch.name !== undefined) setSessions((cur) => cur.map((s) => (s.subjectId === id ? { ...s, subject: doc.name } : s)));
        return doc;
      },
      async deleteSubject(id: string) {
        await apiFetch(`/study/subjects/${id}`, { method: 'DELETE' });
        setSubjects((cur) => cur.filter((s) => s._id !== id));
        setTopics((cur) => cur.filter((t) => t.subjectId !== id));
        // Past sessions keep their subject name; only the link to the deleted subject is dropped.
        setSessions((cur) => cur.map((s) => (s.subjectId === id ? { ...s, subjectId: null, topicId: null } : s)));
        setExams((cur) => cur.map((e) => (e.subjectId === id ? { ...e, subjectId: null } : e)));
      },

      // ---- topics
      async addTopic(input: TopicInput) {
        const doc = await apiFetch<StudyTopic>('/study/topics', { method: 'POST', body: json(input) });
        setTopics((cur) => [...cur, doc]);
        return doc;
      },
      async updateTopic(id: string, patch: TopicPatch) {
        const { today: _today, ...local } = patch;
        let previous: StudyTopic | undefined;
        setTopics((cur) =>
          cur.map((t) => {
            if (t._id !== id) return t;
            previous = t;
            return { ...t, ...local };
          }),
        );
        try {
          // The server owns scheduling fields (stage, next revision), so adopt its copy.
          const doc = await apiFetch<StudyTopic>(`/study/topics/${id}`, { method: 'PATCH', body: json(patch) });
          setTopics((cur) => cur.map((t) => (t._id === id ? doc : t)));
          return doc;
        } catch (err) {
          if (previous) setTopics((cur) => cur.map((t) => (t._id === id ? (previous as StudyTopic) : t)));
          throw err;
        }
      },
      async deleteTopic(id: string) {
        let removed: StudyTopic | undefined;
        setTopics((cur) => {
          removed = cur.find((t) => t._id === id);
          return cur.filter((t) => t._id !== id);
        });
        try {
          await apiFetch(`/study/topics/${id}`, { method: 'DELETE' });
          setSessions((cur) => cur.map((s) => (s.topicId === id ? { ...s, topicId: null } : s)));
        } catch (err) {
          if (removed) setTopics((cur) => [...cur, removed as StudyTopic]);
          throw err;
        }
      },
      async reviseTopic(id: string, input: { date: string; rating: Rating }) {
        const doc = await apiFetch<StudyTopic>(`/study/topics/${id}/revise`, { method: 'POST', body: json(input) });
        setTopics((cur) => cur.map((t) => (t._id === id ? doc : t)));
        return doc;
      },

      // ---- exams and deadlines
      async addExam(input: ExamInput) {
        const doc = await apiFetch<StudyExam>('/study/exams', { method: 'POST', body: json(input) });
        setExams((cur) => [...cur, doc].sort((a, b) => a.date.localeCompare(b.date)));
        return doc;
      },
      async deleteExam(id: string) {
        let removed: StudyExam | undefined;
        setExams((cur) => {
          removed = cur.find((e) => e._id === id);
          return cur.filter((e) => e._id !== id);
        });
        try {
          await apiFetch(`/study/exams/${id}`, { method: 'DELETE' });
        } catch (err) {
          if (removed) setExams((cur) => [...cur, removed as StudyExam].sort((a, b) => a.date.localeCompare(b.date)));
          throw err;
        }
      },
    };
  }, []);

  return { subjects, topics, sessions, exams, isLoading, error, reload, ...actions };
}

export type StudyData = ReturnType<typeof useStudyData>;
