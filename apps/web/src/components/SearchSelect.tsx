import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';

/**
 * Searchable dropdown (combobox). Type to filter; every typed word must appear in the option's label,
 * its hint (the muted second line, e.g. a server's IPs) or its extra search text. Keyboard: ↑/↓ move,
 * Enter picks, Esc closes. All text is rendered by React (escaped). Use `SmartSelect` when a list may
 * be short: it keeps a plain <select> for up to 8 options without hints.
 */
import type { SelectOption } from '../lib/refOptions';

export type { SelectOption };

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

export function SearchSelect({
  options, value, onChange, emptyLabel, placeholder = 'Type to search…', ariaLabel, disabled, style, inputId,
}: {
  options: SelectOption[];
  value: string;
  onChange: (v: string) => void;
  /** adds a first option with value '' (e.g. '—', 'Choose…', 'All servers') */
  emptyLabel?: string;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  style?: CSSProperties;
  /** id for the input, so a visible <label htmlFor> focuses it */
  inputId?: string;
}) {
  const id = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);

  const all = useMemo(
    () => (emptyLabel !== undefined ? [{ value: '', label: emptyLabel }, ...options] : options),
    [options, emptyLabel],
  );
  const selected = all.find((o) => o.value === value);
  const terms = norm(text).split(/\s+/).filter(Boolean);
  const filtered = terms.length
    ? all.filter((o) => o.value !== '' && terms.every((t) => norm(`${o.label} ${o.hint ?? ''} ${o.search ?? ''}`).includes(t)))
    : all;
  const shown = filtered.slice(0, 200);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) close(); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  function close() { setOpen(false); setText(''); }
  function openList() {
    if (disabled) return;
    setOpen(true);
    setActive(Math.max(0, all.findIndex((o) => o.value === value)));
  }
  function pick(o: SelectOption) {
    onChange(o.value);
    close();
    inputRef.current?.blur();
  }

  const listId = `${id}-list`;
  return (
    <div ref={boxRef} className="search-select" style={{ position: 'relative', ...style }}>
      <input
        ref={inputRef}
        id={inputId}
        className="input search-select-input"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${id}-${active}` : undefined}
        disabled={disabled}
        placeholder={open ? placeholder : (selected ? undefined : emptyLabel ?? placeholder)}
        value={open ? text : (selected ? (selected.hint ? `${selected.label} · ${selected.hint}` : selected.label) : '')}
        title={selected && !open ? (selected.hint ? `${selected.label} · ${selected.hint}` : selected.label) : undefined}
        onFocus={openList}
        onClick={openList}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) openList(); else setActive((a) => Math.min(a + 1, shown.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter') { if (open && shown[active]) { e.preventDefault(); pick(shown[active]); } }
          else if (e.key === 'Escape') { if (open) { e.preventDefault(); close(); } }
          else if (e.key === 'Tab') close();
        }}
      />
      <span className="search-select-caret" aria-hidden="true">▾</span>
      {open && (
        <ul id={listId} role="listbox" className="search-select-list">
          {shown.map((o, i) => (
            <li
              key={o.value || '__empty'}
              id={`${id}-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={'search-select-item' + (i === active ? ' active' : '') + (o.value === value ? ' selected' : '')}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="search-select-label">{o.label}</span>
              {o.hint && <span className="search-select-hint">{o.hint}</span>}
            </li>
          ))}
          {!shown.length && <li className="search-select-empty">No match for "{text}"</li>}
          {filtered.length > shown.length && <li className="search-select-empty">{filtered.length - shown.length} more — keep typing to narrow down</li>}
        </ul>
      )}
    </div>
  );
}

/** A plain <select> for short, fixed lists; a searchable one for longer lists or options with hints. */
export function SmartSelect(props: Parameters<typeof SearchSelect>[0] & { threshold?: number }) {
  const { threshold = 8, ...rest } = props;
  const searchable = rest.options.length > threshold || rest.options.some((o) => o.hint);
  if (searchable) return <SearchSelect {...rest} />;
  return (
    <select id={rest.inputId} className="input" aria-label={rest.ariaLabel} disabled={rest.disabled} style={rest.style}
      value={rest.value} onChange={(e) => rest.onChange(e.target.value)}>
      {rest.emptyLabel !== undefined && <option value="">{rest.emptyLabel}</option>}
      {rest.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
