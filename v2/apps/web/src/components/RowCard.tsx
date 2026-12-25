import { Fragment, type ReactNode } from "react";

/**
 * A table's row as a card on a phone, when every column matters (a report): one line a column, so
 * no amount is cut. `DataTable` shows the three key figures instead.
 */
export function RowCard({
  title,
  note,
  badge,
  facts,
  tone,
}: {
  title: ReactNode;
  note?: ReactNode;
  badge?: ReactNode;
  /** What the table's columns say, in their order: [the column's name, the value, late?]. */
  facts: [string, ReactNode, boolean?][];
  tone?: "bad" | "total";
}) {
  return (
    <li
      className={`rounded-card border border-line p-4 shadow-card ${tone === "bad" ? "bg-danger-soft/60" : tone === "total" ? "bg-canvas/60 font-semibold" : "bg-surface"}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 break-words">
          <p className="font-semibold">{title}</p>
          {note && <p className="text-xs text-muted">{note}</p>}
        </div>
        {badge && <div className="shrink-0">{badge}</div>}
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t pt-3 text-sm">
        {facts.map(([name, value, bad]) => (
          <Fragment key={name}>
            <dt className="text-muted">{name}</dt>
            <dd className={`text-end tabular-nums ${bad ? "font-semibold text-danger-ink" : ""}`}>
              {value}
            </dd>
          </Fragment>
        ))}
      </dl>
    </li>
  );
}
