import {
  BALANCE_DEFS,
  BUDGET_DIFF_LABEL,
  execLabel,
  FIN_CLOSE_LABEL,
  finCloseLabel,
  owedByClient,
} from "@buad/domain";
import type { Finance } from "../finance/api";
import { label, PROJECT_STATUS_LABELS } from "../labels";
import type { OverviewProject } from "./api";
import { isSettled } from "./overview-figures";

/* ─────────────────────────────────────────────────────────────────────────────
 * The rows of the «أرشيف Excel» workbook, apart from exceljs (which loads only when an archive
 * is made), so what the workbook says can be unit-tested.
 * Column keys never change and new columns go at the end: people build on these files.
 * ──────────────────────────────────────────────────────────────────────────── */

export type SummaryColumn = { header: string; key: string; width: number; money?: boolean };

/** The summary sheet's columns. */
export const SUMMARY_COLUMNS: SummaryColumn[] = [
  { header: "رقم المشروع", key: "number", width: 16 },
  { header: "المشروع", key: "name", width: 34 },
  { header: "العميل", key: "client", width: 26 },
  { header: "الحالة", key: "status", width: 12 },
  { header: "قيمة العقد", key: "gross", width: 16, money: true },
  { header: "الضريبة", key: "vat", width: 14, money: true },
  { header: "المصروف", key: "spent", width: 16, money: true },
  { header: "صافي الربح", key: "profit", width: 16, money: true },
  { header: "الهامش %", key: "margin", width: 10 },
  // Was headed «المتبقي» and read as a collection balance: same key, same number, real name.
  { header: BALANCE_DEFS.unclassified.label, key: "remaining", width: 22, money: true },
  // Appended.
  { header: "المستلم", key: "received", width: 16, money: true },
  { header: BALANCE_DEFS.owed.label, key: "owed", width: 20, money: true },
  { header: BALANCE_DEFS.exec.label, key: "execOpen", width: 18, money: true },
  { header: BUDGET_DIFF_LABEL, key: "budgetDiff", width: 16, money: true },
  { header: FIN_CLOSE_LABEL, key: "closed", width: 14 },
];

/** One project's line in the summary sheet. */
export function summaryRow(p: OverviewProject) {
  return {
    number: p.number,
    name: p.name,
    client: p.clientName,
    status: label(PROJECT_STATUS_LABELS, p.status),
    gross: p.gross,
    vat: p.vat,
    spent: p.spent,
    profit: p.profit,
    margin: p.margin,
    remaining: p.remaining,
    received: p.received ?? 0,
    owed: p.owed ?? 0,
    execOpen: p.execOpen ?? 0,
    budgetDiff: p.budgetDiff ?? 0,
    closed: finCloseLabel(!!p.closed),
  };
}

/** The totals line: every money column that is a sum of the rows above it. */
export function summaryTotals(projects: OverviewProject[]) {
  const rows = projects.map(summaryRow);
  const sum = (k: "gross" | "vat" | "spent" | "profit" | "remaining" | SummaryAdded) =>
    rows.reduce((a, r) => a + r[k], 0);
  return {
    name: "الإجمالي",
    gross: sum("gross"),
    vat: sum("vat"),
    spent: sum("spent"),
    profit: sum("profit"),
    remaining: sum("remaining"),
    received: sum("received"),
    owed: sum("owed"),
    execOpen: sum("execOpen"),
    budgetDiff: sum("budgetDiff"),
  };
}
type SummaryAdded = "received" | "owed" | "execOpen" | "budgetDiff";

/**
 * The figures at the top of a project's sheet, from the project's own finance (the numbers its
 * page shows). The first five lines keep their cells; the rest are added under them.
 * «إجمالي المصروف» is every registered entry, so «منها مصروفات» names its expense part: that
 * is the figure the summary sheet's «المصروف» column carries.
 */
export function projectHeadRows(
  p: Pick<OverviewProject, "status" | "closed">,
  fin: Pick<Finance, "received" | "summary">,
): [string, number | string][] {
  const s = fin.summary;
  // Closed or cancelled: what is left of the execution budget is a difference, not a need.
  const settled = isSettled(p);
  return [
    ["قيمة العقد الكاملة", s.grossTotal],
    ["الضريبة", s.vatAmt],
    ["إجمالي المصروف", s.totalDeductions],
    ["صافي الربح", s.profit],
    // Was «المتبقي»: the same cell and number under its real name.
    [BALANCE_DEFS.unclassified.label, s.remainingFromGross],
    ["منها مصروفات (من إجمالي المصروف)", s.totalSpent],
    ["المستلم من العميل", fin.received],
    [BALANCE_DEFS.owed.label, owedByClient(p.status, s.grossTotal, fin.received)],
    [execLabel(settled, s.remainingExec), s.remainingExec],
    [FIN_CLOSE_LABEL, finCloseLabel(!!p.closed)],
  ];
}
