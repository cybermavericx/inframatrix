import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { Target, Tour } from '../lib/tours';
import { Modal } from './Modal';

const PAD = 6; // space around the highlighted element
const GAP = 12; // between the element and the card
const CARD_W = 380;
const FIND_MS = 3000; // how long a step waits for its element (a page or form opening) before it is skipped

const visible = (el: Element | null): el is HTMLElement =>
  !!el && (el as HTMLElement).getClientRects().length > 0 && !el.closest('.tour-root');

/** the topmost open dialog that isn't the tour's own card */
function topDialog(): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>('[role=dialog]')].filter((d) => visible(d));
  return all.length ? all[all.length - 1] : null;
}

/** the element a step points at, if it is on the screen and visible */
function findTarget(t?: Target): HTMLElement | null {
  if (!t) return null;
  const scope: ParentNode | null = t.inDialog || t.field ? topDialog() : document;
  if (!scope) return null;
  let found: HTMLElement | null = null;
  if (t.field) {
    const label = scope.querySelector(`[id$="-${CSS.escape(t.field)}-label"]`);
    found = (label?.closest('.field') as HTMLElement | null) ?? null;
  } else if (t.tour) {
    found = [...scope.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(t.tour)}"]`)].find((el) => visible(el)) ?? null;
  } else if (t.sel) {
    found = [...scope.querySelectorAll<HTMLElement>(t.sel)].find(
      (el) => visible(el) && (!t.text || (el.textContent ?? '').trim().startsWith(t.text)),
    ) ?? null;
  }
  if (found && t.up) found = (found.closest(t.up) as HTMLElement | null) ?? found;
  return visible(found) ? found : null;
}

const typing = (el: EventTarget | null) => {
  const t = el as HTMLElement | null;
  return !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
};

/**
 * Guided lesson overlay. Opens the step's page, waits for its element (a form, a button), outlines it
 * and explains it in a card placed beside it. Show steps block the page; "do" steps leave the
 * outlined element usable (click it, type in it) and move on by themselves when it is clicked or when
 * the expected result appears (e.g. after Save). "Show me" clicks an opening button for the person;
 * the tour never saves anything itself. Keys: → / ← (when not typing), Esc closes.
 */
export function TourOverlay({ tour, onClose }: { tour: Tour; onClose: (finished: boolean) => void }) {
  const navigate = useNavigate();
  const loc = useLocation();
  const [i, setI] = useState(0);
  const [dir, setDir] = useState<1 | -1>(1);
  const [found, setFound] = useState<{ step: number; el: HTMLElement | null } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const spotRef = useRef<HTMLDivElement>(null);
  const blockRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  /** the step before was skipped (its element never appeared): a chained step is skipped at once */
  const prevSkipped = useRef(false);
  const titleId = useId();
  const bodyId = useId();
  const step = tour.steps[i];
  const last = i === tour.steps.length - 1;
  const ready = found?.step === i;
  const target = ready ? found.el : null;
  const isDo = !!step?.do && !!target;

  const close = useCallback((finished: boolean) => {
    onClose(finished);
    if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
  }, [onClose, opener]);
  const go = useCallback((d: 1 | -1) => {
    // Next on a step that only opens something (a form, a tab): open it, so the next steps can show it
    const cur = tour.steps[i];
    if (d === 1 && cur?.do === 'click' && cur.showMe && found?.step === i && found.el?.isConnected) found.el.click();
    prevSkipped.current = false;
    if (d === 1 && last) { close(true); return; }
    setDir(d);
    setI((n) => Math.max(0, Math.min(tour.steps.length - 1, n + d)));
  }, [last, close, tour.steps, i, found]);

  // 1. open the step's page, then wait for its element (skip the step if it never appears)
  useEffect(() => {
    if (!step) return;
    if (step.path && !loc.pathname.startsWith(step.path)) {
      navigate(step.path);
      return; // runs again once the page has changed
    }
    const skip = () => {
      prevSkipped.current = true;
      if ((dir === 1 && last) || (dir === -1 && i === 0)) close(dir === 1);
      else setI((n) => n + dir);
    };
    if (step.chained && prevSkipped.current) { skip(); return; }
    // an orCenter step after a skipped one: its form isn't open, so explain it in the middle at once
    if (step.orCenter && prevSkipped.current) { setFound({ step: i, el: null }); return; }
    const started = Date.now();
    const id = setInterval(() => {
      const el = step.target ? findTarget(step.target) : null;
      if (!step.target || el) {
        clearInterval(id);
        if (el) {
          const r = el.getBoundingClientRect();
          if (r.top < 70 || r.bottom > window.innerHeight - 40) el.scrollIntoView({ block: 'center' });
        }
        prevSkipped.current = false;
        setFound({ step: i, el });
      } else if (Date.now() - started > FIND_MS) {
        clearInterval(id);
        if (step.orCenter) { prevSkipped.current = true; setFound({ step: i, el: null }); }
        else skip(); // not on this screen for this person (no permission, nothing to show)
      }
    }, 120);
    return () => clearInterval(id);
  }, [step, i, dir, last, loc.pathname, navigate, close]);

  // 2. place the outline, the click-blockers around it and the card (straight to the DOM: positions
  //    follow scrolling, resizing and forms that grow, every 200 ms)
  const place = useCallback(() => {
    const spot = spotRef.current;
    const cardEl = cardRef.current;
    if (!spot || !cardEl) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(CARD_W, vw - 32);
    cardEl.style.width = `${w}px`;
    const ch = cardEl.offsetHeight || 220;
    const put = (top: number, left: number) => { cardEl.style.top = `${top}px`; cardEl.style.left = `${left}px`; };
    const [bt, bb, bl, br] = blockRefs.current;
    const block = (el: HTMLDivElement | null | undefined, s: Record<string, string>) => { if (el) Object.assign(el.style, s); };
    const el = target && target.isConnected ? target : null;
    if (!el) {
      Object.assign(spot.style, { top: `${vh / 2}px`, left: `${vw / 2}px`, width: '0px', height: '0px' });
      spot.classList.add('tour-spot--none');
      block(bt, { top: '0', left: '0', width: '100vw', height: '100vh' });
      for (const x of [bb, bl, br]) block(x, { width: '0', height: '0' });
      put(Math.max(16, (vh - ch) / 2), Math.max(16, (vw - w) / 2));
      return;
    }
    spot.classList.remove('tour-spot--none');
    const r = el.getBoundingClientRect();
    const b = { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
    Object.assign(spot.style, { top: `${b.top}px`, left: `${b.left}px`, width: `${b.width}px`, height: `${b.height}px` });
    if (isDo) {
      // four blockers around the outline: the outlined element stays usable, the rest of the page doesn't
      block(bt, { top: '0', left: '0', width: '100vw', height: `${Math.max(0, b.top)}px` });
      block(bb, { top: `${b.top + b.height}px`, left: '0', width: '100vw', height: `${Math.max(0, vh - b.top - b.height)}px` });
      block(bl, { top: `${b.top}px`, left: '0', width: `${Math.max(0, b.left)}px`, height: `${b.height}px` });
      block(br, { top: `${b.top}px`, left: `${b.left + b.width}px`, width: `${Math.max(0, vw - b.left - b.width)}px`, height: `${b.height}px` });
    } else {
      block(bt, { top: '0', left: '0', width: '100vw', height: '100vh' });
      for (const x of [bb, bl, br]) block(x, { width: '0', height: '0' });
    }
    const clampLeft = (x: number) => Math.min(Math.max(16, x), vw - w - 16);
    const below = b.top + b.height + GAP;
    const above = b.top - GAP - ch;
    if (below + ch <= vh - 16) put(below, clampLeft(b.left));
    else if (above >= 16) put(above, clampLeft(b.left));
    else put(Math.max(16, Math.min(vh - ch - 16, b.top)), b.left + b.width + GAP + w <= vw - 16 ? b.left + b.width + GAP : clampLeft(b.left - GAP - w));
  }, [target, isDo]);

  useEffect(() => {
    if (!ready) return;
    place();
    const id = setInterval(place, 200);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { clearInterval(id); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [ready, place]);

  // mark the outlined element while its step is shown (lets QA check the outline sits on it)
  useEffect(() => {
    if (!target) return;
    target.setAttribute('data-tour-active', '');
    return () => target.removeAttribute('data-tour-active');
  }, [target]);

  // focus the card on every new step, so the new text is read out
  useEffect(() => {
    if (ready) cardRef.current?.focus({ preventScroll: true });
  }, [ready, i]);

  // 3. "do" steps move on by themselves: a click on the outlined element, or the expected result
  useEffect(() => {
    if (!ready || !step?.do || !target) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      if (step.do === 'click' && !step.doneWhen && target.contains(e.target as Node)) timer = setTimeout(() => go(1), 450);
    };
    document.addEventListener('click', onClick, true);
    const poll = step.doneWhen ? setInterval(() => { if (findTarget(step.doneWhen)) go(1); }, 300) : undefined;
    return () => { document.removeEventListener('click', onClick, true); clearTimeout(timer); clearInterval(poll); };
  }, [ready, step, target, go]);

  // 4. keys: before the app's own shortcuts (capture). While typing in the outlined field only Esc counts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false); return; }
      if (typing(e.target)) return;
      const inCard = cardRef.current?.contains(e.target as Node);
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); go(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(-1); }
      else if (e.key === 'Tab' && !isDo) {
        const items = [...(cardRef.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        if (!items.length) return;
        const cur = document.activeElement;
        e.stopPropagation();
        if (!inCard) { e.preventDefault(); items[0].focus(); }
        else if (e.shiftKey && (cur === items[0] || cur === cardRef.current)) { e.preventDefault(); items[items.length - 1].focus(); }
        else if (!e.shiftKey && cur === items[items.length - 1]) { e.preventDefault(); items[0].focus(); }
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.stopPropagation(); // no app shortcuts (N, ?, g …) while a lesson runs
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [close, go, isDo]);

  if (!step) return null;
  const hint = !isDo ? null : step.do === 'click'
    ? (step.doneWhen ? 'Do it in the outlined area: the lesson moves on when it is done.' : 'Click the outlined button.')
    : 'Type in the outlined area, then press Next.';
  return (
    <div className="tour-root">
      {[0, 1, 2, 3].map((n) => <div key={n} ref={(el) => { blockRefs.current[n] = el; }} className="tour-blocker" aria-hidden="true" />)}
      <div ref={spotRef} className={'tour-spot' + (isDo ? ' tour-spot--do' : '') + (ready ? '' : ' tour-spot--wait')} aria-hidden="true" />
      <div ref={cardRef} className="tour-card" role="dialog" aria-modal="false" aria-labelledby={titleId} aria-describedby={bodyId} tabIndex={-1}
        style={{ top: -9999, left: -9999, visibility: ready ? 'visible' : 'hidden' }}>
        <div className="tour-progress" aria-hidden="true">
          {tour.steps.map((_, n) => <span key={n} className={n === i ? 'on' : n < i ? 'done' : ''} />)}
        </div>
        <div className="tour-count">{tour.name} · step {i + 1} of {tour.steps.length}</div>
        <h3 id={titleId} className="tour-title">{step.title}</h3>
        <p id={bodyId} className="tour-body">{step.body}</p>
        {hint && <p className="tour-do">👉 {hint}</p>}
        <div className="tour-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => close(false)}>{last ? 'Close' : 'Exit lesson'}</button>
          <span style={{ flex: 1 }} />
          {i > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => go(-1)}>Back</button>}
          {isDo && step.showMe && step.do === 'click' && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => target?.click()}>Show me</button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={() => go(1)}>{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}

/** "Getting started": the lessons this person can use, grouped, with ✓ for the finished ones. */
export function GettingStarted({ lessons, done, onStart, onClose }: {
  lessons: Tour[]; done: string[]; onStart: (t: Tour) => void; onClose: () => void;
}) {
  const titleId = useId();
  const groups = [...new Set(lessons.map((l) => l.group))];
  const finished = lessons.filter((l) => done.includes(l.id)).length;
  return (
    <Modal onClose={onClose} titleId={titleId} style={{ width: 'min(640px, 100%)' }}>
      <div className="card-body">
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <h3 id={titleId} style={{ margin: 0 }}>Getting started</h3>
          <span className="muted" style={{ fontSize: 13 }}>{finished} of {lessons.length} done</span>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose}>Close</button>
        </div>
        <p className="muted" style={{ margin: '6px 0 12px', fontSize: 13.5 }}>
          Short lessons that walk you through the real screens. Each one opens the right page and form and explains every field;
          follow along with your own work or just read. Reopen this list any time from the <strong>?</strong> button.
          {' '}For how things work (rules, settings, set-up), see the <Link to="/guide" onClick={onClose}>User guide</Link>.
        </p>
        <div className="gs-progress" aria-hidden="true"><span style={{ width: `${lessons.length ? (finished * 100) / lessons.length : 0}%` }} /></div>
        {groups.map((g) => (
          <section key={g} style={{ marginTop: 14 }}>
            <h4 className="gs-group">{g}</h4>
            <ul className="gs-list">
              {lessons.filter((l) => l.group === g).map((l) => {
                const ok = done.includes(l.id);
                return (
                  <li key={l.id} className="gs-item">
                    <span className={'gs-check' + (ok ? ' on' : '')} aria-hidden="true">{ok ? '✓' : ''}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="gs-name">{l.name}{ok && <span className="sr-only"> (done)</span>}</div>
                      <div className="muted" style={{ fontSize: 12.5 }}>{l.summary} · about {l.minutes} min</div>
                    </div>
                    <button type="button" className={'btn btn-sm ' + (ok ? 'btn-ghost' : 'btn-primary')} onClick={() => onStart(l)}
                      aria-label={`${ok ? 'Repeat' : 'Start'}: ${l.name}`}>{ok ? 'Repeat' : 'Start'}</button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}

/** A small, dismissible offer of the lesson for this page, shown the first time someone opens it. */
export function TourHint({ tour, onStart, onDismiss }: { tour: Tour; onStart: () => void; onDismiss: () => void }) {
  return (
    <div className="tour-hint" role="status">
      <span>New here? Lesson: <strong>{tour.name}</strong> (about {tour.minutes} min)</span>
      <button type="button" className="btn btn-primary btn-sm" onClick={onStart}>Start</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onDismiss}>Not now</button>
    </div>
  );
}
