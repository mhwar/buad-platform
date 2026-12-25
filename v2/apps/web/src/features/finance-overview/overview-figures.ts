import { BALANCE_DEFS, BUDGET_DIFF_LABEL } from "@buad/domain";
import type { Overview, OverviewProject } from "./api";

/* ─────────────────────────────────────────────────────────────────────────────
 * What the finance screen, its PDF report and its CSV say about the same overview: the
 * period rule in words, and the rows of the sections whose total must equal a server total.
 * Nothing here computes a balance: every amount is a field of the response, shown under the
 * name @buad/domain gives it. The new fields are read with `??` so a response cached before
 * they existed cannot break a page.
 * Pure (no React, no exceljs), so it is unit-tested.
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * How a period is read, sentence by sentence. It mirrors `projectDate()` and the
 * `paidInPeriod` branch of apps/api/src/modules/finance-overview.ts: change both together.
 */
export const PERIOD_BASIS = [
  "يدخل المشروع الفترة بتاريخه: تاريخ أول مبلغ مستلم مسجَّل له (معتمداً كان أو غير معتمد)، وإلا تاريخ الاستلام المنقول من النظام السابق، وإلا تاريخ العقد، وإلا تاريخ البداية، وإلا تاريخ أول قيد.",
  "ويدخلها كذلك كل مشروع سُجِّل له مبلغ مستلم بتاريخ يقع في الفترة.",
  "المشروع المدرج يظهر بأرقام كامل عمره (قيمة العقد، الربح، المصروفات، الأرصدة)، لذلك لا يساوي مجموع الأرباع رقم السنة.",
  "أما «المستلم من العملاء» والحركة الشهرية والمصروفات حسب التصنيف فتَعدّ المقبوضات والقيود المؤرخة في الفترة فقط (كل قيد بتاريخه ولو كان مشروعه غير مدرج في الفترة)، و«المستلم» يَعدّ المقبوضات المعتمدة فقط.",
] as const;
export const PERIOD_BASIS_TEXT = PERIOD_BASIS.join(" ");
/** The one sentence shown next to the tiles when a period is selected. */
export const LIFETIME_NOTE = PERIOD_BASIS[2];

export const BUDGET_DIFF_SECTION = "فروق الميزانية للمشاريع المقفلة أو الملغاة";
export const BUDGET_DIFF_TOTAL_LABEL = `${BUDGET_DIFF_LABEL} (مشاريع مقفلة أو ملغاة)`;
export const PENDING_INCOME_LABEL = "دخل معلّق (متوقَّع دخوله)";
export const PERIOD_EXPENSE_LABEL = "مصروفات قيود الفترة";
/** The column header where the full name does not fit (the full name is shown beside it). */
export const UNCLASSIFIED_SHORT = "غير المصنّف";

export const hasPeriod = (p: { from?: string; to?: string }) => !!(p.from || p.to);

/** Nothing more is needed for execution: financially closed, or cancelled. */
export const isSettled = (p: Pick<OverviewProject, "closed" | "status">) =>
  !!p.closed || p.status === "cancelled";

/** A project's unclassified amount: the old `remaining` is the same number under its old name. */
export const unclassifiedOf = (p: Pick<OverviewProject, "unclassified" | "remaining">) =>
  p.unclassified ?? p.remaining ?? 0;

/**
 * The three balances as summary lines, each under its own name and never added together,
 * then what closed and cancelled projects left of their budgets (only when there is any).
 */
export function balanceLines(t: Overview["totals"]): { label: string; amount: number }[] {
  const diff = t.budgetDiff ?? 0;
  return [
    { label: BALANCE_DEFS.owed.plural, amount: t.owed ?? 0 },
    { label: BALANCE_DEFS.exec.plural, amount: t.execOpen ?? 0 },
    { label: BALANCE_DEFS.unclassified.plural, amount: t.unclassified ?? t.remaining ?? 0 },
    ...(diff !== 0 ? [{ label: BUDGET_DIFF_TOTAL_LABEL, amount: diff }] : []),
  ];
}

/**
 * The projects of the VAT section: every one with a contract amount, not only those with tax,
 * so the rows add up to the section's total (`totals.net`, `totals.vat`), which is also the
 * summary's «قيمة العقود قبل الضريبة».
 */
export const vatRows = (projects: OverviewProject[]) =>
  projects.filter((p) => p.net !== 0 || p.vat !== 0);

/** Closed and cancelled projects whose execution budget did not end at zero. */
export const budgetDiffRows = (projects: OverviewProject[]) =>
  projects.filter((p) => isSettled(p) && (p.budgetDiff ?? 0) !== 0);
