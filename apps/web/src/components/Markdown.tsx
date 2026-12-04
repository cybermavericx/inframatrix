import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { linkTarget, parseMarkdown, type Block } from '../lib/markdown';

/** Renders User Guide markdown (parsed by lib/markdown.ts) as React elements only: text is always a
 *  string child, so React escapes it; no HTML from a topic is ever inserted. */
const INLINE = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[\[[^\]]+\]\]|\[[^\]]+\]\([^)\s]+\))/g;

/** Inline markup → React nodes (text is always passed as a string child: React escapes it). */
function inline(s: string, key = ''): ReactNode[] {
  const parts = s.split(INLINE);
  return parts.map((p, n) => {
    const k = `${key}-${n}`;
    if (!p) return null;
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={k}>{inline(p.slice(2, -2), k)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={k}>{p.slice(1, -1)}</code>;
    if (p.startsWith('[[') && p.endsWith(']]')) return <kbd key={k} className="kbd">{p.slice(2, -2)}</kbd>;
    const a = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(p);
    if (a) {
      const t = linkTarget(a[2]);
      if (t.kind === 'guide' || t.kind === 'app') return <Link key={k} to={t.to}>{inline(a[1], k)}</Link>;
      if (t.kind === 'web') return <a key={k} href={t.to} target="_blank" rel="noopener noreferrer">{inline(a[1], k)}</a>;
      return <Fragment key={k}>{a[1]}</Fragment>;
    }
    if (p.length > 2 && p.startsWith('*') && p.endsWith('*')) return <em key={k}>{inline(p.slice(1, -1), k)}</em>;
    return <Fragment key={k}>{p}</Fragment>;
  });
}

const NOTE_LABEL = { note: 'Note', admin: 'For Admins', warning: 'Important', tip: 'Tip' };

function renderBlock(b: Block, n: number, images: Record<string, string>): ReactNode {
  const k = String(n);
  switch (b.t) {
    case 'h': {
      const H = (b.level === 1 ? 'h1' : b.level === 2 ? 'h2' : 'h3') as 'h1' | 'h2' | 'h3';
      return <H key={k} id={b.id}>{inline(b.text, k)}</H>;
    }
    case 'p': return <p key={k}>{inline(b.text, k)}</p>;
    case 'code': return <pre key={k} className="guide-code"><code>{b.text}</code></pre>;
    case 'hr': return <hr key={k} />;
    case 'note':
      return (
        <div key={k} className={`guide-note guide-note--${b.kind}`} role="note">
          <strong className="guide-note-label">{NOTE_LABEL[b.kind]}</strong> {inline(b.text, k)}
        </div>
      );
    case 'img': {
      const src = images[b.src];
      return src ? (
        <figure key={k} className="guide-figure"><img src={src} alt={b.alt} loading="lazy" /><figcaption>{b.alt}</figcaption></figure>
      ) : <p key={k} className="muted">[{b.alt}]</p>;
    }
    case 'table':
      return (
        <div key={k} className="guide-table-wrap">
          <table className="table guide-table">
            <thead><tr>{b.head.map((c, j) => <th key={j}>{inline(c, `${k}h${j}`)}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, m) => <td key={m}>{inline(c, `${k}r${j}c${m}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    case 'list': {
      const L = b.ordered ? 'ol' : 'ul';
      return (
        <L key={k}>
          {b.items.map((it, j) => (
            <li key={j}>{inline(it.text, `${k}i${j}`)}{it.children.map((c, m) => renderBlock(c, m, images))}</li>
          ))}
        </L>
      );
    }
  }
}

/** Render guide markdown. `images` maps "img/name.png" to its built URL. */
export function Markdown({ text, images = {} }: { text: string; images?: Record<string, string> }) {
  return <>{parseMarkdown(text).map((b, n) => renderBlock(b, n, images))}</>;
}
