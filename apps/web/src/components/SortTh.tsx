import type { ReactNode, ThHTMLAttributes } from 'react';
import type { SortState } from '../lib/sort';

/**
 * A sortable column header. Click (or Enter/Space on its button) to sort: A→Z, then Z→A, then back
 * to the screen's own order. Screen readers hear the state through aria-sort; the arrow shows it.
 */
export function SortTh({ col, sort, onSort, children, ...th }: {
  col: string;
  sort: SortState;
  onSort: (col: string) => void;
  children: ReactNode;
} & Omit<ThHTMLAttributes<HTMLTableCellElement>, 'children' | 'onClick'> & { 'data-tour'?: string }) {
  const on = sort?.col === col ? sort.dir : null;
  return (
    <th {...th} aria-sort={on === 'asc' ? 'ascending' : on === 'desc' ? 'descending' : 'none'}>
      <button type="button" className="th-sort" onClick={() => onSort(col)}
        title={on === 'asc' ? 'Sorted A→Z: click for Z→A' : on === 'desc' ? 'Sorted Z→A: click to clear' : 'Click to sort'}>
        {children}
        <span className={'th-sort-arrow' + (on ? ' on' : '')} aria-hidden="true">{on === 'asc' ? '▲' : on === 'desc' ? '▼' : '↕'}</span>
      </button>
    </th>
  );
}
