import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { IMAGES, SECTIONS, TOPICS, topicByPath, type GuideTopic } from '../guide';
import { blockText, parseMarkdown } from '../lib/markdown';
import { Markdown } from '../components/Markdown';
import { usePageTitle } from '../hooks/usePageTitle';

/** every searchable line of every topic, built once */
const INDEX = TOPICS.map((t) => ({
  topic: t,
  lines: parseMarkdown(t.text).map(blockText).filter(Boolean),
}));

function search(q: string) {
  const terms = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  if (!terms.length) return [];
  const out: { topic: GuideTopic; line: string; score: number }[] = [];
  for (const { topic, lines } of INDEX) {
    const all = `${topic.title} ${lines.join(' ')}`.toLowerCase();
    if (!terms.every((w) => all.includes(w))) continue;
    const inTitle = terms.filter((w) => topic.title.toLowerCase().includes(w)).length;
    const line = lines.find((l) => terms.some((w) => l.toLowerCase().includes(w))) ?? lines[0] ?? '';
    out.push({ topic, line, score: inTitle * 10 + terms.length });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 20);
}

/** a short excerpt of a long line around the first matching word */
function excerpt(line: string, q: string) {
  const w = q.toLowerCase().split(/\s+/).find((x) => x.length > 1 && line.toLowerCase().includes(x));
  const at = w ? line.toLowerCase().indexOf(w) : 0;
  const start = Math.max(0, at - 60);
  return `${start > 0 ? '…' : ''}${line.slice(start, start + 170)}${start + 170 < line.length ? '…' : ''}`;
}

/**
 * The User Guide: contents (module → topic) on the left, the topic in the middle, a search over all
 * topics, permanent links (/guide/<section>/<topic>), previous / next, and "Print or save as PDF" (the
 * whole guide, with the browser's print). Everyone signed in can read it; it shows no data.
 */
export default function GuidePage() {
  const { section, topic } = useParams();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [printing, setPrinting] = useState(false);
  const main = useRef<HTMLElement>(null);
  const current = (section && topic && topicByPath(`${section}/${topic}`)) || TOPICS[0];
  usePageTitle(`Guide: ${current.title}`);
  const results = useMemo(() => search(q), [q]);
  const at = TOPICS.indexOf(current);
  const prev = TOPICS[at - 1];
  const next = TOPICS[at + 1];

  // a link to a heading (#id) scrolls to it; a new topic starts at the top
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    const el = id ? document.getElementById(id) : null;
    if (el) el.scrollIntoView();
    else main.current?.scrollIntoView({ block: 'start' });
  }, [current]);

  // print the whole guide: render every topic, print, then go back to normal
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    const t = setTimeout(() => window.print(), 300);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [printing]);

  if (printing) {
    return (
      <div className="guide-print">
        <h1>InfraMatrix User Guide</h1>
        <ol className="guide-print-toc">
          {SECTIONS.map((s) => <li key={s.id}>{s.title}<ol>{TOPICS.filter((t) => t.section === s.id).map((t) => <li key={t.path}>{t.title}</li>)}</ol></li>)}
        </ol>
        {TOPICS.map((t) => <section key={t.path} className="guide-print-topic"><Markdown text={t.text} images={IMAGES} /></section>)}
        <p className="no-print"><button type="button" className="btn btn-ghost" onClick={() => setPrinting(false)}>Back to the guide</button></p>
      </div>
    );
  }

  return (
    <div className="guide">
      <div className="page-head">
        <h1>User guide</h1>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-ghost" onClick={() => setPrinting(true)}>Print or save as PDF</button>
        </div>
      </div>
      <div className="guide-layout">
        <nav className="guide-nav" aria-label="Guide contents">
          <input className="input" type="search" placeholder="Search the guide…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the guide" />
          <label className="sr-only" htmlFor="guide-jump">Go to a topic</label>
          <select id="guide-jump" className="input guide-jump" value={current.path} onChange={(e) => navigate(`/guide/${e.target.value}`)}>
            {SECTIONS.map((s) => (
              <optgroup key={s.id} label={s.title}>
                {TOPICS.filter((t) => t.section === s.id).map((t) => <option key={t.path} value={t.path}>{t.title}</option>)}
              </optgroup>
            ))}
          </select>
          <div className="guide-toc">
            {SECTIONS.map((s) => (
              <div key={s.id} className="guide-toc-section">
                <div className="guide-toc-title">{s.title}</div>
                <ul>
                  {TOPICS.filter((t) => t.section === s.id).map((t) => (
                    <li key={t.path}>
                      <Link to={`/guide/${t.path}`} className={t === current ? 'active' : ''} aria-current={t === current ? 'page' : undefined}>{t.title}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </nav>
        <section ref={main} className="guide-main card" tabIndex={-1} aria-label="Guide topic">
          <div className="card-body">
            {q.trim().length > 1 ? (
              <div className="guide-results" role="region" aria-live="polite" aria-label="Search results">
                <h2 style={{ marginTop: 0 }}>{results.length ? `${results.length} topic${results.length === 1 ? '' : 's'} found` : `Nothing found for "${q}"`}</h2>
                <ul className="guide-result-list">
                  {results.map((r) => (
                    <li key={r.topic.path}>
                      <Link to={`/guide/${r.topic.path}`} onClick={() => setQ('')}>{r.topic.title}</Link>
                      <div className="muted">{SECTIONS.find((s) => s.id === r.topic.section)?.title} · {excerpt(r.line, q)}</div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <article className="guide-article">
                <div className="guide-crumb muted">{SECTIONS.find((s) => s.id === current.section)?.title}</div>
                <Markdown text={current.text} images={IMAGES} />
                <nav className="guide-pager" aria-label="Previous and next topic">
                  {prev ? <Link to={`/guide/${prev.path}`}>← {prev.title}</Link> : <span />}
                  {next ? <Link to={`/guide/${next.path}`}>{next.title} →</Link> : <span />}
                </nav>
              </article>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
