import { apiFetch } from '@/lib/api-client';
import { toDateKey } from '@/lib/quick-add-parse';
import { AGENDA_COLLECTION, type AgendaFields } from '@/lib/offline/agenda';
import { getActiveOfflineDb } from '@/lib/offline/session';
import type { ProposedAction } from './types';

// Limits mirror the backend DTOs (expenses.module.ts, notes.module.ts, agenda.module.ts).
const LIMITS = { description: 300, category: 100, agendaTitle: 200, noteTitle: 200 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export class ActionError extends Error {}

/** Returns an error message, or null when the action can be sent. */
export function validateAction(a: ProposedAction): string | null {
  switch (a.kind) {
    case 'expense': {
      if (!(a.amount > 0)) return 'Enter an amount above zero.';
      if (!a.description.trim()) return 'Add a description.';
      if (a.description.length > LIMITS.description) return `Description is over ${LIMITS.description} characters.`;
      if (!a.category || a.category.length > LIMITS.category) return 'Pick a category.';
      if (a.date && !DATE_RE.test(a.date)) return 'Date must be YYYY-MM-DD.';
      return null;
    }
    case 'note':
      if (!a.title.trim() && !a.content.trim()) return 'The note is empty.';
      if (a.title.length > LIMITS.noteTitle) return `Title is over ${LIMITS.noteTitle} characters.`;
      return null;
    case 'agenda':
      if (!a.title.trim()) return 'Add a title.';
      if (a.title.length > LIMITS.agendaTitle) return `Title is over ${LIMITS.agendaTitle} characters.`;
      if (!DATE_RE.test(a.date)) return 'Date must be YYYY-MM-DD.';
      if (a.time && !TIME_RE.test(a.time)) return 'Time must be HH:mm.';
      return null;
    case 'water':
      return 'Logging water from here is not supported yet.';
  }
}

/** Agenda lives in the local-first store (what Today reads), so it works offline and syncs later. */
async function writeAgenda(a: { title: string; date: string; time?: string }): Promise<void> {
  const opening = getActiveOfflineDb();
  if (!opening) throw new ActionError('The agenda is still starting. Try again in a moment.');
  const db = await opening;
  await db.collection<AgendaFields>(AGENDA_COLLECTION).put({ date: a.date, title: a.title.trim(), done: false, ...(a.time ? { time: a.time } : {}) });
}

/** Writes a confirmed proposal through the existing APIs. Throws ActionError with a readable message. */
export async function applyAction(a: ProposedAction): Promise<void> {
  const problem = validateAction(a);
  if (problem) throw new ActionError(problem);
  const json = { 'Content-Type': 'application/json' };
  try {
    switch (a.kind) {
      case 'expense':
        await apiFetch('/expenses/transactions', {
          method: 'POST',
          headers: json,
          body: JSON.stringify({
            date: a.date ?? toDateKey(new Date()),
            description: a.description.trim(),
            category: a.category,
            amountCents: Math.round(a.amount * 100),
            type: a.type,
          }),
        });
        return;
      case 'note':
        await apiFetch('/notes', {
          method: 'POST',
          headers: json,
          body: JSON.stringify({ title: a.title.trim() || a.content.trim().slice(0, 60), content: a.content, type: 'text' }),
        });
        return;
      case 'agenda':
        await writeAgenda(a);
        return;
    }
  } catch (e) {
    throw new ActionError(e instanceof Error ? e.message : 'Could not save.');
  }
}
