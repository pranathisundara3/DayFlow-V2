'use client';

// Small safe Markdown renderer (no HTML, no links), copied from the Study AI tab so this page stays independent.
import { Fragment, useMemo, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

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

export function Markdown({ content }: { content: string }) {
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
        const items: string[] = [];
        while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*+]|\d+[.)])\s+/, ''));
        const Tag = ordered ? 'ol' : 'ul';
        nodes.push(
          <Tag key={k++} className={cn('space-y-1 pl-5', ordered ? 'list-decimal' : 'list-disc')}>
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
