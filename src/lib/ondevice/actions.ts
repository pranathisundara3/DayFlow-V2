import { apiFetch } from '@/lib/api-client';
import { toDateKey } from '@/lib/quick-add-parse';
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

/**
 * TODO(offline-sync): agenda writes will move to the local-first store. When that lands, re-point
 * ONLY this function; nothing else in capture depends on how agenda items are stored.
 */
async function writeAgenda(a: { title: string; date: string; time?: string }): Promise<void> {
  await apiFetch('/agenda', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: a.date, title: a.title.trim(), ...(a.time ? { time: a.time } : {}) }),
  });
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
