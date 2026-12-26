import { CircleHelp } from "lucide-react";
import type { ReactNode } from "react";
import type { StatTone } from "../../components/StatTile";
import { Card, cx } from "../../components/ui";

const TONE: Record<StatTone, string> = {
  good: "text-success-ink",
  bad: "text-danger-ink",
  warn: "text-warning-ink",
};

/**
 * A balance with its definition one tap away: the tile itself is the disclosure (a native
 * <details>, so it works with a tap, a click and the keyboard), and opening it shows how the
 * number is calculated and what it is not. Looks like the shared StatTile next to it.
 */
export function BalanceTile({
  title,
  value,
  sub,
  tone,
  formula,
  note,
  children,
}: {
  title: string;
  value: string;
  sub?: string;
  tone?: StatTone;
  formula?: string;
  note: string;
  /** What the number is made of, under its definition. */
  children?: ReactNode;
}) {
  return (
    <Card className="p-0">
      <details className="group">
        <summary className="cursor-pointer list-none rounded-card p-4 [&::-webkit-details-marker]:hidden">
          <span className="flex items-start justify-between gap-2 text-xs text-muted">
            {title}
            <CircleHelp className="size-3.5 shrink-0" aria-hidden="true" />
          </span>
          <span className={cx("mt-0.5 block text-xl font-bold tabular-nums", tone && TONE[tone])}>
            {value}
          </span>
          {sub && <span className="mt-0.5 block text-xs text-muted">{sub}</span>}
          <span className="mt-1 block text-xs text-brand group-open:hidden">التعريف</span>
        </summary>
        <div className="border-t px-4 py-3 text-xs">
          {formula && <p className="font-medium">{formula}</p>}
          <p className="mt-1 text-muted">{note}</p>
          {children}
        </div>
      </details>
    </Card>
  );
}
