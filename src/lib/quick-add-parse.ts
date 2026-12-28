export interface QuickAddResult {
  title: string;
  /** YYYY-MM-DD, or null when the text names no day (caller falls back to the selected date). */
  date: string | null;
  time?: string;
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

export function toDateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  r.setDate(r.getDate() + n);
  return r;
}

const TIME_RE = /\b(?:(?:at|@)\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b(?:(?:at|@)\s*)?([01]?\d|2[0-3]):([0-5]\d)\b/i;

/** Parses "dentist tue 4pm" into a title, date and time. Day defaults to null so the caller can use the selected date. */
export function parseQuickAdd(text: string, today: Date, fallbackDate?: string): QuickAddResult {
  let rest = text.trim();
  let date: string | null = null;
  let time: string | undefined;

  const timeMatch = rest.match(TIME_RE);
  if (timeMatch) {
    let h: number;
    let min: number;
    if (timeMatch[3]) {
      h = Number(timeMatch[1]);
      min = Number(timeMatch[2] ?? 0);
      const pm = timeMatch[3].toLowerCase() === 'pm';
      if (h >= 1 && h <= 12 && min < 60) {
        h = (h % 12) + (pm ? 12 : 0);
        time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      }
    } else {
      h = Number(timeMatch[4]);
      min = Number(timeMatch[5]);
      time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    }
    if (time) rest = rest.replace(timeMatch[0], ' ');
  }

  const dayRe = /\b(today|tomorrow|tmrw|tmr|sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|weds|wed|thurs|thur|thu|fri|sat)\b/i;
  const dayMatch = rest.match(dayRe);
  if (dayMatch) {
    const word = dayMatch[1].toLowerCase();
    if (word === 'today') date = toDateKey(today);
    else if (word === 'tomorrow' || word === 'tmrw' || word === 'tmr') date = toDateKey(addDays(today, 1));
    else {
      const target = WEEKDAYS[word];
      const diff = (target - today.getDay() + 7) % 7;
      date = toDateKey(addDays(today, diff));
    }
    rest = rest.replace(dayMatch[0], ' ');
  }

  // Drop dangling connector words left behind, e.g. "dentist on  at".
  let title = rest.replace(/\s+/g, ' ').trim().replace(/\s+(on|at|by|@)$/i, '').replace(/^(on|at)\s+/i, '').trim();
  if (!title) title = text.trim();
  return { title, date: date ?? fallbackDate ?? null, time };
}
