export interface SortableColumn<T> {
  key: string;
  label: string;
  align?: 'left' | 'right';
  sortValue: (row: T) => number | string;
  renderCell: (row: T) => string;
}

export interface SortState {
  key: string;
  direction: 'asc' | 'desc';
}

export function renderSortableTable<T>(
  container: HTMLElement,
  rows: readonly T[],
  columns: readonly SortableColumn<T>[],
  sortState: SortState,
  onSortChange: (next: SortState) => void,
): void {
  const activeCol = columns.find((c) => c.key === sortState.key) ?? columns[0];
  const sorted = [...rows].sort((a, b) => {
    const va = activeCol.sortValue(a);
    const vb = activeCol.sortValue(b);
    let cmp = 0;
    if (typeof va === 'number' && typeof vb === 'number') {
      cmp = va - vb;
    } else {
      cmp = String(va).localeCompare(String(vb), 'es');
    }
    return sortState.direction === 'asc' ? cmp : -cmp;
  });

  container.innerHTML = `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            ${columns
              .map((col) => {
                const isActive = col.key === activeCol.key;
                const dirLabel = isActive ? (sortState.direction === 'asc' ? ' [ASC]' : ' [DESC]') : '';
                return `<th class="sortable-th ${col.align === 'right' ? 'num' : ''}" data-sort-key="${col.key}">${col.label}<span class="sort-indicator">${dirLabel}</span></th>`;
              })
              .join('')}
          </tr>
        </thead>
        <tbody>
          ${sorted
            .map(
              (row) => `
            <tr>
              ${columns
                .map(
                  (col) =>
                    `<td class="${col.align === 'right' ? 'num' : ''}">${col.renderCell(row)}</td>`,
                )
                .join('')}
            </tr>
          `,
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll<HTMLTableCellElement>('th[data-sort-key]').forEach((th) => {
    th.addEventListener('click', () => {
      const clickedKey = th.dataset.sortKey!;
      if (clickedKey === sortState.key) {
        onSortChange({
          key: clickedKey,
          direction: sortState.direction === 'desc' ? 'asc' : 'desc',
        });
      } else {
        onSortChange({ key: clickedKey, direction: 'desc' });
      }
    });
  });
}
