import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';

export interface Column<Row> {
  key: string;
  label: string;
  numeric?: boolean;
  /** Monospace for paths, messages and other data copied from the input. */
  code?: boolean;
  value: (row: Row) => string | number | undefined;
  render?: (row: Row) => ComponentChildren;
}

/** A sortable table with real header buttons and aria-sort. */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  initialSort,
  limit = 50,
  moreLabel,
  sortable = true,
}: {
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  initialSort?: string;
  limit?: number;
  moreLabel?: (n: number) => string;
  /** Off for tables whose rows are different measures, where an order means nothing. */
  sortable?: boolean;
}) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | undefined>(
    initialSort ? { key: initialSort, dir: -1 } : undefined,
  );
  const [expanded, setExpanded] = useState(false);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((c) => c.key === sort.key);
    if (!column) return rows;
    return [...rows].sort((a, b) => {
      const x = column.value(a);
      const y = column.value(b);
      if (x === y) return 0;
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return (x > y ? 1 : -1) * sort.dir;
    });
  }, [rows, sort, columns]);
  if (!rows.length) return null;
  const shown = expanded ? sorted : sorted.slice(0, limit);
  return (
    // Focusable so a table wider than the screen can be scrolled with the keyboard.
    <div class="table-wrap" tabIndex={0} role="region" aria-label={caption}>
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th
                  key={c.key}
                  scope="col"
                  class={c.numeric ? 'num' : undefined}
                  aria-sort={
                    !sortable
                      ? undefined
                      : active
                        ? sort!.dir === 1
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                  }
                >
                  {sortable ? (
                    <button
                      type="button"
                      class="sort"
                      onClick={() =>
                        setSort({ key: c.key, dir: active && sort!.dir === -1 ? 1 : -1 })
                      }
                    >
                      {c.label}
                      <svg
                        class="sort-mark"
                        viewBox="0 0 10 10"
                        width="10"
                        height="10"
                        aria-hidden="true"
                      >
                        {active && (
                          <path
                            d={sort!.dir === 1 ? 'M2 6.5 5 3.5 8 6.5' : 'M2 3.5 5 6.5 8 3.5'}
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.6"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                          />
                        )}
                      </svg>
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td
                  key={c.key}
                  class={
                    [c.numeric && 'num', c.code && 'code'].filter(Boolean).join(' ') || undefined
                  }
                >
                  {c.render ? c.render(row) : c.value(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > limit && (
        <button type="button" class="link" onClick={() => setExpanded(!expanded)}>
          {expanded ? '−' : (moreLabel?.(rows.length - limit) ?? `+${rows.length - limit}`)}
        </button>
      )}
    </div>
  );
}
