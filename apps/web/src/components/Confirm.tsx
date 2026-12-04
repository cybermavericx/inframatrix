import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from 'react';
import { Modal } from './Modal';

export interface ConfirmOptions {
  message: string;
  title?: string;
  /** text of the confirm button, a verb ("Delete", "Remove"); default "OK" */
  confirmLabel?: string;
  /** red confirm button, and focus starts on Cancel so Enter can't delete by accident */
  danger?: boolean;
}

type ConfirmFn = (opts: ConfirmOptions | string) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

/** In-app replacement for window.confirm(), built on Modal. Wrap the app once (main.tsx) and call
 *  `const confirm = useConfirm(); if (await confirm({ message, danger: true, confirmLabel: 'Delete' })) …`.
 *  Esc, a backdrop click and Cancel all answer false. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const titleId = useId();
  const msgId = useId();

  const confirm = useCallback<ConfirmFn>((opts) => {
    resolver.current?.(false); // only one at a time: a new one cancels the previous
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setOpen(typeof opts === 'string' ? { message: opts } : opts);
    });
  }, []);

  const answer = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {open && (
        <Modal onClose={() => answer(false)} titleId={titleId} describedBy={msgId} style={{ width: 'min(460px, 100%)' }} backdropStyle={{ zIndex: 85 }}>
          <div className="card-body">
            <h3 id={titleId} style={{ marginTop: 0 }}>{open.title ?? (open.danger ? 'Are you sure?' : 'Please confirm')}</h3>
            <p id={msgId} style={{ marginTop: 0, whiteSpace: 'pre-line' }}>{open.message}</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn btn-ghost" autoFocus={open.danger} onClick={() => answer(false)}>Cancel</button>
              <button type="button" className={open.danger ? 'btn btn-danger' : 'btn btn-primary'} autoFocus={!open.danger} onClick={() => answer(true)}>
                {open.confirmLabel ?? 'OK'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}

/** The confirm function. Outside the provider it falls back to window.confirm (never crashes a screen). */
// eslint-disable-next-line react-refresh/only-export-components
export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (ctx) return ctx;
  return async (opts) => window.confirm(typeof opts === 'string' ? opts : opts.message);
}
