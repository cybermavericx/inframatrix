import { useMemo, useState } from 'react';

export type SortState = { col: string; dir: 'asc' | 'desc' } | null;

/**
 * Natural comparison for table sorting: numbers numerically, text A→Z ignoring case with numbers in
 * text read as numbers ("server-2" before "server-10"), dates as text (ISO dates sort correctly).
 * Blanks always go to the bottom, in both directions (the caller applies `dir` to the result only for
 * non-blank values; see sortRows).
 */
export function compareValues(va: unknown, vb: unknown): number {
  const na = Number(va), nb = Number(vb);
  const bothNum = typeof va !== 'boolean' && typeof vb !== 'boolean' && va !== '' && vb !== '' && !Number.isNaN(na) && !Number.isNaN(nb);
  return bothNum ? na - nb : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
}

const blank = (v: unknown) => v === null || v === undefined || v === '';

/** Rows sorted by `value(row)` in `dir`; blanks last; equal values keep their original order. */
export function sortRows<T>(rows: T[], value: (r: T) => unknown, dir: 'asc' | 'desc'): T[] {
  const d = dir === 'asc' ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i, v: value(r) }))
    .sort((a, b) => {
      const ea = blank(a.v), eb = blank(b.v);
      if (ea || eb) return ea === eb ? a.i - b.i : ea ? 1 : -1;
      return compareValues(a.v, b.v) * d || a.i - b.i;
    })
    .map((x) => x.r);
}

/** Next state when a header is clicked: ascending → descending → off (the screen's own order). */
export function nextSort(cur: SortState, col: string): SortState {
  if (!cur || cur.col !== col) return { col, dir: 'asc' };
  return cur.dir === 'asc' ? { col, dir: 'desc' } : null;
}

/**
 * Click-to-sort for a table whose rows are already in their default order. `columns` maps a column
 * key to the value it sorts by. Rows with equal values keep the default order, so e.g. sorting
 * Monitoring by server still lists each server's down sites first.
 */
export function useTableSort<T>(rows: T[], columns: Record<string, (r: T) => unknown>) {
  const [sort, setSort] = useState<SortState>(null);
  const sorted = useMemo(() => {
    const get = sort ? columns[sort.col] : undefined;
    return sort && get ? sortRows(rows, get, sort.dir) : rows;
    // `columns` is usually an inline object: its identity is ignored on purpose (same keys every render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  return { rows: sorted, sort, onSort: (col: string) => setSort((s) => nextSort(s, col)) };
}
