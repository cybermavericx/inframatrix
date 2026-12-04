/**
 * Parsing for the User Guide's markdown (the React rendering is in components/Markdown.tsx). A small reader for the User Guide's markdown (apps/web/src/guide/**). It builds React elements only:
 * no HTML from a file is ever inserted, so text such as <script> shows as text. Supported:
 *   # / ## / ### headings · paragraphs · "- " and "1. " lists (nested by indenting 2 spaces) ·
 *   tables (| a | b | with a |---| line) · ``` code blocks · > notes ("> **Note:** …", "> **Admin:** …",
 *   "> **Warning:** …") · ![alt](img/name.png) on its own line · --- rule ·
 *   inline: **bold**, *italic*, `code`, [[Key]] (a keyboard key), [text](link).
 * Links: "guide:section/topic" (or "guide:section/topic#heading") opens a guide topic, "/path" an app
 * screen, https://… opens in a new tab. Anything else is shown as plain text.
 */

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; text: string; id: string }
  | { t: 'p'; text: string }
  | { t: 'list'; ordered: boolean; items: { text: string; children: Block[] }[] }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'code'; text: string }
  | { t: 'note'; kind: 'note' | 'admin' | 'warning' | 'tip'; text: string }
  | { t: 'img'; src: string; alt: string }
  | { t: 'hr' };

export const slugify = (s: string) =>
  s.toLowerCase().replace(/[*`[\]]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

const indentOf = (l: string) => l.match(/^ */)?.[0].length ?? 0;
const LIST_RE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;

function parseList(lines: string[], start: number, base: number): { block: Block; next: number } {
  const first = LIST_RE.exec(lines[start]);
  const ordered = !!first && /\d/.test(first[2]);
  const items: { text: string; children: Block[] }[] = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST_RE.exec(lines[i]);
    if (!m || m[1].length !== base) break;
    const item = { text: m[3], children: [] as Block[] };
    i++;
    // continuation lines (indented, not a list item) join the item's text
    while (i < lines.length && lines[i].trim() && !LIST_RE.test(lines[i]) && indentOf(lines[i]) > base) {
      item.text += ' ' + lines[i].trim();
      i++;
    }
    // a deeper list belongs to this item
    while (i < lines.length && LIST_RE.test(lines[i]) && (LIST_RE.exec(lines[i])?.[1].length ?? 0) > base) {
      const sub = parseList(lines, i, LIST_RE.exec(lines[i])?.[1].length ?? 0);
      item.children.push(sub.block);
      i = sub.next;
    }
    items.push(item);
  }
  return { block: { t: 'list', ordered, items }, next: i };
}

const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

/** Parse the guide's markdown into blocks (pure; used by the reader, the search and the checks). */
export function parseMarkdown(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) { i++; continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (h) {
      out.push({ t: 'h', level: h[1].length as 1 | 2 | 3, text: h[2], id: slugify(h[2]) });
      i++;
      continue;
    }
    if (trimmed.startsWith('```')) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) buf.push(lines[i++]);
      i++;
      out.push({ t: 'code', text: buf.join('\n') });
      continue;
    }
    if (/^---+$/.test(trimmed)) { out.push({ t: 'hr' }); i++; continue; }
    const img = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(trimmed);
    if (img) { out.push({ t: 'img', alt: img[1], src: img[2] }); i++; continue; }
    if (trimmed.startsWith('>')) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) buf.push(lines[i++].trim().replace(/^>\s?/, ''));
      let text = buf.join(' ');
      let kind: 'note' | 'admin' | 'warning' | 'tip' = 'note';
      const k = /^\*\*(Note|Admin|Warning|Tip):\*\*\s*/i.exec(text);
      if (k) { kind = k[1].toLowerCase() as typeof kind; text = text.slice(k[0].length); }
      out.push({ t: 'note', kind, text });
      continue;
    }
    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]));
      out.push({ t: 'table', head, rows });
      continue;
    }
    if (LIST_RE.test(line)) {
      const r = parseList(lines, i, indentOf(line));
      out.push(r.block);
      i = r.next;
      continue;
    }
    const buf = [trimmed];
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|>|\||!\[|---+$)/.test(lines[i].trim()) && !LIST_RE.test(lines[i])) buf.push(lines[i++].trim());
    out.push({ t: 'p', text: buf.join(' ') });
  }
  return out;
}

/** The plain words of a block, for search (no markup). */
export function plain(s: string): string {
  return s
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '');
}
export function blockText(b: Block): string {
  switch (b.t) {
    case 'h': case 'p': case 'note': case 'code': return plain(b.text);
    case 'list': return b.items.map((x) => [plain(x.text), ...x.children.map(blockText)].join(' ')).join(' ');
    case 'table': return [...b.head, ...b.rows.flat()].map(plain).join(' ');
    case 'img': return b.alt;
    default: return '';
  }
}

/** Where a link goes: a guide topic, an app screen, a safe external page, or nowhere (text). */
export function linkTarget(href: string): { kind: 'guide' | 'app' | 'web' | 'none'; to: string } {
  if (href.startsWith('guide:')) return { kind: 'guide', to: `/guide/${href.slice(6)}` };
  if (/^\/(?!\/)[\w\-/?=&#.%]*$/.test(href)) return { kind: 'app', to: href };
  if (/^https:\/\/[\w.-]+(\/[\w\-./?=&#%:~+]*)?$/i.test(href)) return { kind: 'web', to: href };
  return { kind: 'none', to: '' };
}

