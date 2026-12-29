import type { Chunk, SourceRecord } from './types';

export const CHUNK_MIN = 600;
export const CHUNK_MAX = 900;
export const CHUNK_OVERLAP = 100;
/** Bump when chunking rules change so every record is re-embedded once. */
export const CHUNKER_VERSION = 1;

/** cyrb53: fast, well-distributed 53-bit string hash. Not cryptographic; only detects changes. */
export function hashText(str: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function recordHash(rec: SourceRecord): string {
  return hashText(`v${CHUNKER_VERSION}\u0000${rec.title}\u0000${rec.text}`);
}

/** Breaks one oversized paragraph into pieces <= max, preferring sentence then word boundaries. */
function splitLong(paragraph: string, max: number): string[] {
  const out: string[] = [];
  const sentences = paragraph.match(/[^.!?\n]+[.!?]+["')\]]*\s*|[^.!?\n]+$/g) ?? [paragraph];
  let cur = '';
  const push = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = '';
  };
  for (const s of sentences) {
    if (s.length > max) {
      push();
      let rest = s.trim();
      while (rest.length > max) {
        let cut = rest.lastIndexOf(' ', max);
        if (cut < max * 0.5) cut = max;
        out.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      cur = rest;
    } else if (cur.length + s.length > max) {
      push();
      cur = s;
    } else {
      cur += s;
    }
  }
  push();
  return out;
}

function tailForOverlap(text: string, overlap: number): string {
  if (overlap <= 0 || text.length <= overlap) return '';
  const tail = text.slice(text.length - overlap);
  const space = tail.indexOf(' ');
  return (space >= 0 ? tail.slice(space + 1) : tail).trim();
}

/** Paragraph-aware chunks of ~CHUNK_MIN..CHUNK_MAX chars, each starting with a short tail of the previous one. */
export function chunkText(text: string, opts: { min?: number; max?: number; overlap?: number } = {}): string[] {
  const min = opts.min ?? CHUNK_MIN;
  const max = opts.max ?? CHUNK_MAX;
  const overlap = opts.overlap ?? CHUNK_OVERLAP;
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= max) return [clean];

  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p) => (p.length > max - overlap ? splitLong(p, max - overlap) : [p]));

  const bodies: string[] = [];
  let cur = '';
  for (const p of paragraphs) {
    if (cur && cur.length + 2 + p.length > max - overlap && cur.length >= min * 0.5) {
      bodies.push(cur);
      cur = p;
    } else {
      cur = cur ? `${cur}\n\n${p}` : p;
    }
  }
  if (cur) bodies.push(cur);

  return bodies.map((body, i) => {
    if (i === 0) return body;
    const tail = tailForOverlap(bodies[i - 1], overlap);
    return tail ? `${tail}\n\n${body}` : body;
  });
}

export function chunkRecord(rec: SourceRecord): Chunk[] {
  const pieces = chunkText(rec.text);
  // A record with only a title is still findable.
  const texts = pieces.length ? pieces : rec.title.trim() ? [rec.title.trim()] : [];
  return texts.map((text, index) => ({
    id: `${rec.source}:${rec.recordId}:${index}`,
    source: rec.source,
    recordId: rec.recordId,
    index,
    title: rec.title,
    text,
  }));
}

/** What actually gets embedded: the title gives short chunks their context. */
export function embedInput(chunk: Pick<Chunk, 'title' | 'text'>): string {
  const t = `${chunk.title.trim()}\n${chunk.text}`.trim();
  return t.length > 3900 ? t.slice(0, 3900) : t;
}
