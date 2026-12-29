/**
 * "Rules" extractor: turns free text (typed, spoken or OCR'd) into proposed actions.
 * Pure, synchronous, offline. Always available; never claims to be AI.
 */
import { parseQuickAdd, toDateKey } from '@/lib/quick-add-parse';
import type { ActionKind, ExtractContext, Extractor, ProposedAction } from './types';

export const ALLOWED_ACTIONS: ActionKind[] = ['agenda', 'expense', 'note', 'water'];
/** Same list as TRANSACTION_CATEGORIES in src/app/expenses/page.tsx. */
export const EXPENSE_CATEGORIES = ['Food', 'Travel', 'Shopping', 'Utilities', 'Health', 'Entertainment', 'Income', 'Groceries', 'Social', 'Clothing', 'Other'];

type Draft = Omit<ProposedAction, 'id' | 'source'>;

let counter = 0;
const nextId = (kind: string) => `${kind}-${Date.now().toString(36)}-${++counter}`;

// ---------- expenses ----------
const PRE = 'A\\$|C\\$|[$€£₹¥₩]|rs\\.?|inr|usd|eur|gbp|aud|cad|jpy|krw';
const POST = 'rupees?|rs\\.?|inr|usd|dollars?|bucks|eur|euros?|gbp|pounds?|yen|won|aud|cad|jpy|krw|₹|\\$|€|£';
const UNIT_BLOCK = 'am|pm|:\\d|%|hours?|hrs?|mins?|minutes?|secs?|seconds?|days?|weeks?|months?|years?|km|kms|kg|miles?|glass|glasses|cups?|times|people|items?|pieces?';
// group 1 = leading boundary char, 2 = pre-currency, 3 = number, 4 = k suffix, 5 = post-currency
const AMOUNT_RE = new RegExp(
  `(^|[^A-Za-z0-9.:])(?:(${PRE})\\s*)?(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)(?:\\s*(k)\\b)?(?:\\s*(${POST})(?![A-Za-z]))?(?!\\d)(?!\\s*(?:${UNIT_BLOCK}))`,
  'i',
);
const EXPENSE_VERB = /\b(spent|spend|paid|pay|bought|buy|purchased|ordered|cost|costs|gave|charged|splurged)\b/i;
const INCOME_VERB = /\b(got|received|earned|earn|credited|deposited|made|won)\b/i;
const INCOME_NOUN = /\b(salary|paycheck|paycheque|wages?|bonus|refund|stipend|allowance|income|dividends?|interest|cashback|pocket money|freelance|payout|reimbursement)\b/i;

const CATEGORY_RULES: [string, RegExp][] = [
  ['Groceries', /\b(grocer(y|ies)|vegetables?|veggies|fruits?|milk|supermarket|kirana|eggs|bread)\b/i],
  ['Food', /\b(lunch|dinner|breakfast|brunch|coffee|tea|snacks?|food|restaurant|meal|pizza|burger|biryani|cafe|juice|ice cream|dessert|takeout|takeaway|swiggy|zomato|chai)\b/i],
  ['Travel', /\b(taxi|cab|uber|ola|lyft|bus|train|metro|fuel|petrol|diesel|gas|flight|ticket|toll|auto|rickshaw|parking|commute|fare)\b/i],
  ['Clothing', /\b(clothes|clothing|shirt|t-?shirt|jeans|dress|jacket|shoes|sneakers|trousers|saree|kurta)\b/i],
  ['Shopping', /\b(shopping|amazon|flipkart|gift|gadget|electronics|book|books|furniture|headphones|charger)\b/i],
  ['Utilities', /\b(electric(ity)?|water bill|bill|internet|wifi|wi-fi|rent|recharge|utilit(y|ies)|mobile|broadband|maintenance)\b/i],
  ['Health', /\b(doctor|medicine|medicines|pharmacy|hospital|gym|medical|checkup|clinic|vitamins|therapy)\b/i],
  ['Entertainment', /\b(movie|movies|netflix|spotify|game|games|concert|cinema|subscription|prime|hotstar|youtube|show)\b/i],
  ['Social', /\b(party|treat|wedding|donation|charity|friends|date night|drinks|pub|bar)\b/i],
];

const SYMBOL_MAP: Record<string, string> = { '$': 'USD', '€': 'EUR', '£': 'GBP', '₹': 'INR', '¥': 'JPY', '₩': 'KRW' };
function currencyLabel(tok?: string): string | null {
  if (!tok) return null;
  const t = tok.toLowerCase().replace('.', '');
  if (SYMBOL_MAP[tok]) return SYMBOL_MAP[tok];
  if (/^(rs|rupees?|inr)$/.test(t)) return 'INR';
  if (/^(usd|dollars?|bucks)$/.test(t)) return 'USD';
  if (/^(eur|euros?)$/.test(t)) return 'EUR';
  if (/^(gbp|pounds?)$/.test(t)) return 'GBP';
  if (/^(jpy|yen)$/.test(t)) return 'JPY';
  if (/^(krw|won)$/.test(t)) return 'KRW';
  if (t === 'a$' || t === 'aud') return 'AUD';
  if (t === 'c$' || t === 'cad') return 'CAD';
  return tok.toUpperCase();
}

export function categorize(description: string): string {
  for (const [cat, re] of CATEGORY_RULES) if (re.test(description)) return cat;
  return 'Other';
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function parseExpense(text: string, now: Date): Draft | null {
  const m = AMOUNT_RE.exec(text);
  if (!m) return null;
  const marker = m[2] || m[5];
  const num = parseFloat(m[3].replace(/,/g, '')) * (m[4] ? 1000 : 1);
  if (!isFinite(num) || num <= 0 || num > 1e9) return null;
  const hasExpenseVerb = EXPENSE_VERB.test(text);
  const hasIncomeNoun = INCOME_NOUN.test(text);
  const hasIncomeVerb = INCOME_VERB.test(text);

  let type: 'income' | 'expense';
  let confidence: number;
  if (hasIncomeNoun && !hasExpenseVerb) {
    type = 'income';
    confidence = marker && hasIncomeVerb ? 0.92 : marker || hasIncomeVerb ? 0.85 : 0.65;
  } else if (hasIncomeVerb && marker && !hasExpenseVerb) {
    type = 'income';
    confidence = 0.75;
  } else if (hasExpenseVerb || marker) {
    type = 'expense';
    confidence = hasExpenseVerb && marker ? 0.95 : hasExpenseVerb ? 0.8 : 0.7;
  } else {
    return null;
  }
  // A bare number after "got/made/won" with no marker or income noun is not money.
  if (type === 'expense' && !hasExpenseVerb && !marker) return null;

  let rest = text.slice(0, m.index + m[1].length) + ' ' + text.slice(m.index + m[0].length);
  let date = toDateKey(now);
  const y = /\byesterday\b/i;
  if (y.test(rest)) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    date = toDateKey(d);
    rest = rest.replace(y, ' ');
  } else {
    const q = parseQuickAdd(rest.replace(/\b(sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)\b/gi, ' '), now);
    if (q.date) { date = q.date; rest = q.title === rest.trim() ? rest : q.title; }
  }
  const desc = rest
    .replace(/\b(spent|spend|paid|pay|bought|buy|purchased|ordered|costs?|gave|charged|splurged|got|received|earned|earn|credited|deposited|made|won|i|i'?ve|just|today|me|my|was|were|is|total|of)\b/gi, ' ')
    .replace(/\b(on|for|at|to|a|an|the|in|from|with)\b(?=\s*$)/gi, ' ')
    .replace(/^\s*(on|for|at|to|a|an|the|from)\b/gi, ' ')
    .replace(/[.,;:!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const description = (desc || (type === 'income' ? 'Income' : 'Expense')).slice(0, 300);
  const category = type === 'income' ? 'Income' : categorize(description);
  const cur = currencyLabel(m[2] || m[5]);
  return {
    kind: 'expense',
    amount: Math.round(num * 100) / 100,
    description: cap(description),
    category,
    type,
    date,
    confidence,
    explain: `Looks like ${type === 'income' ? 'income' : 'spending'} of ${num}${cur ? ` (${cur} detected; it will be saved in your app currency)` : ''} for "${description || type}", category ${category}.`,
  } as Draft;
}

// ---------- water ----------
const NUM_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2 };
function parseWater(text: string): Draft | null {
  const m = /\b(?:(\d{1,2})|(a|an|one|two|three|four|five|six|seven|eight|nine|ten))\s+(?:glass(?:es)?|cups?|bottles?)\s+of\s+water\b/i.exec(text);
  if (!m) return null;
  const glasses = m[1] ? parseInt(m[1], 10) : NUM_WORDS[m[2].toLowerCase()];
  if (!glasses || glasses > 30) return null;
  return {
    kind: 'water',
    glasses,
    confidence: /\b(drank|drink|had)\b/i.test(text) ? 0.9 : 0.7,
    explain: `Water intake of ${glasses} glass${glasses === 1 ? '' : 'es'}. Saving water logs from here is not supported yet.`,
    unsupported: true,
  } as Draft;
}

// ---------- agenda ----------
const FULL_DAY = /\b(today|tomorrow|tmrw|tmr|tonight|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i;
const TIME_CUE = /\b(\d{1,2}(:\d{2})?\s*(am|pm)|([01]?\d|2[0-3]):[0-5]\d)\b/i;
const EVENT_WORD = /\b(meeting|meet|call|appointment|appt|dentist|doctor|interview|exam|class|lecture|deadline|submit|reminder|remind me|visit|flight|birthday|standup|sync|checkup|session|presentation|assignment)\b/i;

function parseAgenda(text: string, now: Date): Draft | null {
  const strongDay = FULL_DAY.test(text);
  const hasTime = TIME_CUE.test(text);
  const hasEvent = EVENT_WORD.test(text);
  const abbrDay = /\b(sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)\b/i.test(text);
  if (!(strongDay || hasTime || hasEvent || (abbrDay && hasTime))) return null;
  let cleaned = text
    .replace(/^\s*(please\s+)?(remind me to|remind me|add|schedule|set up|book)\s+/i, '')
    .replace(/\bnext\s+(?=(sun|mon|tue|wed|thu|fri|sat))/gi, '')
    .replace(/\btonight\b/gi, 'today')
    .replace(/\b(this\s+)(?=today|tomorrow)/gi, '');
  if (!strongDay && !hasTime && abbrDay) cleaned = cleaned.replace(/\b(sun|mon|tue|tues|wed|weds|thu|thur|thurs|fri|sat)\b/gi, ' ');
  const r = parseQuickAdd(cleaned, now);
  const title = r.title.replace(/[.,;:!?]+$/g, '').trim().slice(0, 200);
  if (!title) return null;
  const hasDate = r.date !== null && (strongDay || (abbrDay && hasTime));
  const confidence = Math.min(0.95, (hasDate ? 0.45 : 0.2) + (r.time ? 0.3 : 0) + (hasEvent ? 0.2 : 0) + 0.05) ;
  const date = r.date ?? toDateKey(now);
  return {
    kind: 'agenda',
    title: cap(title),
    date,
    time: r.time,
    confidence,
    explain: `Agenda item${hasDate ? ` on ${date}` : ' (no day found, using today)'}${r.time ? ` at ${r.time}` : ''}.`,
  } as Draft;
}

// ---------- notes ----------
const NOTE_START = /^\s*(note(?:\s+to\s+self)?|remember(?:\s+that)?|memo|jot down)\b[\s:,\-–]*/i;

function parseNote(text: string, force = false): Draft | null {
  const m = NOTE_START.exec(text);
  const words = text.trim().split(/\s+/).length;
  const isLong = text.trim().length >= 140 || words >= 25;
  if (!m && !isLong && !force) return null;
  const body = (m ? text.slice(m[0].length) : text).trim();
  if (!body) return null;
  const first = /^[^\n]*?[.!?](?=\s|$)/.exec(body)?.[0] || body.split('\n')[0] || body;
  const title = (first.length > 60 ? first.slice(0, 57).trimEnd() + '…' : first).replace(/[.:]+$/, '');
  return {
    kind: 'note',
    title: title.slice(0, 200),
    content: body,
    confidence: m ? 0.9 : 0.5,
    explain: m ? `Starts with "${m[1].toLowerCase()}", so it is saved as a note.` : 'Long text with no date or amount, so it is offered as a note.',
  } as Draft;
}

// ---------- orchestration ----------
function parseSegment(seg: string, now: Date): Draft | null {
  const s = seg.trim();
  if (!s) return null;
  if (NOTE_START.test(s)) {
    // "remember to call mom tomorrow" is really an agenda item
    if (/^\s*remember\s+to\b/i.test(s) && (FULL_DAY.test(s) || TIME_CUE.test(s))) {
      return parseAgenda(s.replace(/^\s*remember\s+to\s+/i, ''), now) ?? parseNote(s);
    }
    return parseNote(s);
  }
  return parseWater(s) ?? parseExpense(s, now) ?? parseAgenda(s, now);
}

function splitParts(line: string): string[] {
  return line.split(/\s*(?:;|\band then\b|\bthen\b|\band\b|\balso\b)\s*/i).map((p) => p.trim()).filter(Boolean);
}

function parseLine(line: string, now: Date): Draft[] {
  if (NOTE_START.test(line)) return [parseSegment(line, now)].filter(Boolean) as Draft[];
  const parts = splitParts(line);
  if (parts.length > 1) {
    const verb = /^\s*(spent|paid|bought)\b/i.exec(parts[0])?.[1];
    const out: Draft[] = [];
    for (const p of parts) {
      let d = parseSegment(p, now);
      if (!d && verb && !EXPENSE_VERB.test(p)) d = parseSegment(`${verb} ${p}`, now);
      if (!d) { out.length = 0; break; }
      out.push(d);
    }
    if (out.length === parts.length) return out;
  }
  const d = parseSegment(line, now) ?? parseNote(line);
  return d ? [d] : [];
}

export function extractWithRules(text: string, now: Date = new Date()): ProposedAction[] {
  const drafts: Draft[] = [];
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    // Sentence split only when every sentence parses, otherwise treat the line as one text.
    const sentences = line.split(/[.!?]+\s+/).map((s) => s.trim()).filter(Boolean);
    if (sentences.length > 1 && !NOTE_START.test(line)) {
      const each = sentences.map((s) => parseLine(s, now));
      if (each.every((d) => d.length > 0)) { each.forEach((d) => drafts.push(...d)); continue; }
    }
    drafts.push(...parseLine(line, now));
  }
  return drafts.map((d) => ({ ...d, id: nextId(d.kind), source: 'rules' as const }) as ProposedAction);
}

export const rulesExtractor: Extractor = {
  source: 'rules',
  async extract(text: string, ctx: ExtractContext) {
    return extractWithRules(text, ctx.now).filter((a) => ctx.allowed.includes(a.kind));
  },
};

// ---------- native output validation ----------
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE24 = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Validates raw JSON from the native extractor. Anything malformed is dropped, never "fixed up". */
export function normalizeNativeActions(raw: unknown[], today: string): ProposedAction[] {
  const out: ProposedAction[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const a = r as Record<string, unknown>;
    const confidence = typeof a.confidence === 'number' ? Math.max(0, Math.min(1, a.confidence)) : 0.6;
    const base = { id: nextId(String(a.kind)), confidence, source: 'native' as const, explain: 'Found by the on-device model.' };
    if (a.kind === 'agenda' && isStr(a.title)) {
      out.push({ ...base, kind: 'agenda', title: a.title.trim(), date: typeof a.date === 'string' && DATE_RE.test(a.date) ? a.date : today, time: typeof a.time === 'string' && TIME_RE24.test(a.time) ? a.time : undefined });
    } else if (a.kind === 'expense' && typeof a.amount === 'number' && a.amount > 0 && isStr(a.description)) {
      const type = a.type === 'income' ? 'income' : 'expense';
      const category = typeof a.category === 'string' && EXPENSE_CATEGORIES.includes(a.category) ? a.category : type === 'income' ? 'Income' : categorize(a.description);
      out.push({ ...base, kind: 'expense', amount: a.amount, description: a.description.trim(), category, type });
    } else if (a.kind === 'note' && isStr(a.content)) {
      out.push({ ...base, kind: 'note', title: isStr(a.title) ? a.title.trim() : a.content.trim().slice(0, 60), content: a.content });
    } else if (a.kind === 'water' && typeof a.glasses === 'number' && a.glasses > 0) {
      out.push({ ...base, kind: 'water', glasses: a.glasses, unsupported: true });
    }
  }
  return out;
}
