import type { ReactNode } from "react";

export interface Column<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  className?: string;
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[] | null; // null = first load, renders skeleton rows
  rowKey: (row: T) => string;
  empty: ReactNode;
  caption: string;
  skeletonRows?: number;
}

// Generic data table: column definitions render each cell. Shows skeleton rows while rows is null
// and the `empty` node when there are none.
export function Table<T>({ columns, rows, rowKey, empty, caption, skeletonRows = 6 }: Props<T>) {
  return (
    <table className="w-full table-fixed border-collapse text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
          {columns.map((c) => (
            <th key={c.key} scope="col" className={`px-4 py-2 font-medium ${c.className ?? ""}`}>
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows === null &&
          Array.from({ length: skeletonRows }, (_, i) => (
            <tr key={i} className="border-b border-zinc-100" aria-hidden>
              {columns.map((c) => (
                <td key={c.key} className={`px-4 py-4 ${c.className ?? ""}`}>
                  <div className="h-3.5 animate-pulse rounded bg-zinc-100" style={{ width: `${55 + ((i * 17 + c.key.length * 7) % 40)}%` }} />
                </td>
              ))}
            </tr>
          ))}
        {rows?.length === 0 && (
          <tr>
            <td colSpan={columns.length} className="px-4 py-16 text-center">
              {empty}
            </td>
          </tr>
        )}
        {rows?.map((row) => (
          <tr key={rowKey(row)} className="border-b border-zinc-100 hover:bg-zinc-50/70">
            {columns.map((c) => (
              <td key={c.key} className={`px-4 py-3.5 align-middle ${c.className ?? ""}`}>
                {c.render(row)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
