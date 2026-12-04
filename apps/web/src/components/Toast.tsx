import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

/** A transient toast. `kind` drives the colour; `id` is used to dismiss it. */
type ToastKind = 'success' | 'error' | 'info';
interface Toast { id: number; kind: ToastKind; message: string }

interface ToastApi {
  /** Green confirmation, e.g. notify('Saved'). */
  notify: (message: string) => void;
  /** Red error toast (stays a little longer). */
  error: (message: string) => void;
  /** Neutral info toast. */
  info: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Reusable toast/notification system. Wrap the app once (see main.tsx) and call `useToast()`
 *  anywhere to show "Saved" confirmations or errors instead of silent saves / blocking alert(). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const timers = useRef(new Map<number, number>());
  // What screen readers hear: the latest success/info politely, the latest error at once (role=alert).
  const [said, setSaid] = useState<{ status: string; alert: string }>({ status: '', alert: '' });

  const remove = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  // errors linger longer so they can be read; success/info auto-dismiss quickly
  const startTimer = useCallback((id: number, kind: ToastKind) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.set(id, window.setTimeout(() => remove(id), kind === 'error' ? 6000 : 3000));
  }, [remove]);
  /** Hovering or focusing a toast pauses its timer, so it can be read. */
  const pause = (id: number) => { window.clearTimeout(timers.current.get(id)); timers.current.delete(id); };

  const push = useCallback((kind: ToastKind, message: string) => {
    const id = ++seq.current;
    setToasts((list) => [...list, { id, kind, message }]);
    // a repeat of the same text gets a trailing no-break space so it is announced again
    const fresh = (prev: string) => (prev === message ? `${message}\u00a0` : message);
    setSaid((s) => (kind === 'error' ? { ...s, alert: fresh(s.alert) } : { ...s, status: fresh(s.status) }));
    startTimer(id, kind);
  }, [startTimer]);

  // push is stable (useCallback), so the api object is built once and never changes identity.
  const api = useMemo<ToastApi>(() => ({
    notify: (m) => push('success', m),
    error: (m) => push('error', m),
    info: (m) => push('info', m),
  }), [push]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="sr-only" role="status" aria-live="polite">{said.status}</div>
      <div className="sr-only" role="alert">{said.alert}</div>
      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} onClick={() => remove(t.id)}
            onMouseEnter={() => pause(t.id)} onMouseLeave={() => startTimer(t.id, t.kind)}
            onFocus={() => pause(t.id)} onBlur={() => startTimer(t.id, t.kind)}>
            <span className="toast-icon" aria-hidden="true">{t.kind === 'success' ? '✓' : t.kind === 'error' ? '!' : 'i'}</span>
            <span className="toast-msg">{t.message}</span>
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={(e) => { e.stopPropagation(); remove(t.id); }}>×</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Access the toast api. Falls back to a no-op-ish console logger if used outside the provider
 *  (so a stray call never crashes a screen). */
// eslint-disable-next-line react-refresh/only-export-components
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (ctx) return ctx;
  return {
    notify: (m) => console.log('[toast]', m),
    error: (m) => console.error('[toast]', m),
    info: (m) => console.log('[toast]', m),
  };
}
