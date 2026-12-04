import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';

const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * The one dialog shell (WCAG 2.4.3 / 4.1.2). Renders the usual `.modal-backdrop` + `.modal` markup,
 * so the look, "click the backdrop to close" and the Esc shortcut (hooks/useShortcuts.ts clicks the
 * topmost backdrop) are unchanged. Adds: role="dialog" + aria-modal + a name (`titleId` = the id of
 * the dialog's heading, or `label`); on open, focus moves into the dialog (a child with autoFocus
 * keeps it; otherwise the dialog itself, so a searchable dropdown doesn't pop open); Tab and
 * Shift+Tab stay inside; on close, focus goes back to whatever opened it.
 */
export function Modal({
  onClose, titleId, label, describedBy, as = 'div', onSubmit, style, backdropStyle, children,
}: {
  onClose: () => void;
  /** id of the heading that names the dialog */
  titleId?: string;
  /** name for a dialog without a visible heading */
  label?: string;
  /** id of the text that describes the dialog (e.g. a confirm's message) */
  describedBy?: string;
  /** 'form' makes the dialog box itself the <form> (as the CrudPage editor does) */
  as?: 'div' | 'form';
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  style?: CSSProperties;
  backdropStyle?: CSSProperties;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement | null>(null);
  // Read during the first render, before an autoFocus child takes focus: this is the opener.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const box = ref.current;
    if (box && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
    return () => {
      if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const box = ref.current;
    if (e.key !== 'Tab' || !box) return;
    e.stopPropagation(); // the innermost dialog handles Tab; an outer one must not
    const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    const cur = document.activeElement;
    if (e.shiftKey && (cur === first || cur === box)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
  };

  const boxProps = {
    className: 'modal',
    role: 'dialog',
    'aria-modal': true,
    'aria-labelledby': titleId,
    'aria-label': titleId ? undefined : label,
    'aria-describedby': describedBy,
    tabIndex: -1,
    style,
    onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
    onKeyDown,
  } as const;

  return (
    <div className="modal-backdrop" style={backdropStyle} onClick={onClose}>
      {as === 'form'
        ? <form ref={(el) => { ref.current = el; }} {...boxProps} onSubmit={onSubmit}>{children}</form>
        : <div ref={(el) => { ref.current = el; }} {...boxProps}>{children}</div>}
    </div>
  );
}
