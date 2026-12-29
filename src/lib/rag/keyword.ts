import type { Chunk } from './types';

const STOPWORDS = new Set(
  'a an and are as at be but by can did do does for from had has have how i if in into is it its me my of on or our so than that the their them then there these they this to was we were what when where which who why will with you your about'.split(' '),
);

export function tokenize(text: string): string[] {
  return (text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (t) => t.length > 1 && !STOPWORDS.has(t),
  );
}

export interface KeywordHit<T extends Pick<Chunk, 'title' | 'text'>> {
  chunk: T;
  score: number;
}

/** BM25-ish scoring over title + text. Title terms count twice. Returns only chunks matching at least one term. */
export function keywordSearch<T extends Pick<Chunk, 'title' | 'text'>>(chunks: T[], query: string, k: number): KeywordHit<T>[] {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length || !chunks.length) return [];

  const docs = chunks.map((c) => {
    const tokens = [...tokenize(c.title), ...tokenize(c.title), ...tokenize(c.text)];
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { tf, len: tokens.length };
  });
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length || 1;
  const N = docs.length;
  const df = new Map<string, number>();
  for (const t of terms) df.set(t, docs.reduce((n, d) => n + (d.tf.has(t) ? 1 : 0), 0));

  const k1 = 1.4;
  const b = 0.75;
  const hits: KeywordHit<T>[] = [];
  docs.forEach((d, i) => {
    let score = 0;
    for (const t of terms) {
      const f = d.tf.get(t);
      if (!f) continue;
      const n = df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / avgLen)));
    }
    if (score > 0) hits.push({ chunk: chunks[i], score });
  });
  hits.sort((a, b2) => b2.score - a.score);
  return hits.slice(0, k);
}
