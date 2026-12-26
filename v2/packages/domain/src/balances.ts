/* ─────────────────────────────────────────────────────────────────────────────
 * The balances of a project. Each answers a different question, and they are never added
 * together. The first two are the ones people work with; the third is for review only and is
 * never shown beside them as a headline figure:
 *
 *   owed          «المتبقي على العميل»     contract (with VAT) − approved receipts
 *   exec          «المتبقي للتنفيذ»        execution budget − every expense registered
 *   unclassified  «لم يُسجَّل له قيد بعد»   contract (with VAT) − every registered entry
 *
 * This file is the one place for their names, their definitions and the rules around them, so
 * a screen, a PDF, an Excel sheet and the API cannot each call the same number something else.
 * The arithmetic itself stays in finCalc (pinned to v1 by the parity test): nothing here
 * recomputes a project's figures, it only names them and applies the status rules.
 * Amounts in riyals. Pure.
 * ──────────────────────────────────────────────────────────────────────────── */

export type BalanceKey = "owed" | "exec" | "unclassified";

export const BALANCE_KEYS: readonly BalanceKey[] = ["owed", "exec", "unclassified"];

/** The two people decide with: what is left to receive, and what is left to spend. */
export const HEADLINE_BALANCES = ["owed", "exec"] as const;

export const BALANCE_DEFS: Record<
  BalanceKey,
  { label: string; plural: string; formula: string; note: string }
> = {
  owed: {
    label: "المتبقي على العميل",
    plural: "المتبقي على العملاء",
    formula: "قيمة العقد شامل الضريبة − المقبوضات المعتمدة",
    note: "رصيد تحصيل: ما لم يُستلم بعد من العميل. المشروع الملغى لا يُطالَب بمتبقّيه.",
  },
  exec: {
    label: "المتبقي للتنفيذ",
    plural: "المتبقي للتنفيذ (المشاريع المفتوحة)",
    formula: "المتاح للتنفيذ (قيمة العقد − الأتعاب والاستقطاعات المتفق عليها) − كل مصروف مسجّل",
    note: "ما بقي لنصرفه على المشروع. ينقص مع كل مصروف يُسجَّل، ولو لم يُدفع بعد. وبند الاتفاقية، مثل الأتعاب والتسويق، يُخصم مرة واحدة.",
  },
  unclassified: {
    label: "لم يُسجَّل له قيد بعد",
    plural: "لم يُسجَّل له قيد بعد",
    formula: "قيمة العقد شامل الضريبة − كل القيود المسجّلة (مصروفات وأتعاب ودخل)",
    note: "للمراجعة فقط: جزء من العقد بلا أي قيد. ليس رصيد تحصيل، ولا ميزانية تنفيذ، ولا ربحاً.",
  },
};

/** On paper and in Excel the third figure says it is for review, beside the two balances. */
export const UNCLASSIFIED_REVIEW = `للمراجعة: ${BALANCE_DEFS.unclassified.label}`;

/** What is left of a closed (or cancelled) project's execution budget: a difference, not a need. */
export const BUDGET_DIFF_LABEL = "فرق الميزانية";
export const BUDGET_DIFF_NOTE =
  "ما بقي من ميزانية التنفيذ (أو ما تجاوزها، بالسالب) في مشروع مقفل مالياً أو ملغى. يبقى ظاهراً للمراجعة ولا يدخل في المتبقي للتنفيذ.";

/** Financial close is its own state, apart from the execution status («مكتمل» is not «مقفل»). */
export const FIN_CLOSE_LABEL = "الإقفال المالي";
export const finCloseLabel = (closed: boolean) => (closed ? "مقفل مالياً" : "غير مقفل");

/** The label of the execution balance on one project: a difference once it is closed. */
export function execLabel(closed: boolean, amount: number) {
  if (!closed) return BALANCE_DEFS.exec.label;
  return amount < 0
    ? `${BUDGET_DIFF_LABEL} (تجاوز ميزانية التنفيذ)`
    : `${BUDGET_DIFF_LABEL} (لم يُصرف من ميزانية التنفيذ)`;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * What the client still owes on a project: never from a draft or a cancelled one (what a
 * cancelled project received stays counted, the rest is not claimed), and never negative
 * (an excess paid on one project does not offset another).
 */
export function owedByClient(status: string, gross: number, received: number) {
  if (status === "draft" || status === "cancelled") return 0;
  return r2(Math.max(0, gross - received));
}

export type BalancesInput = {
  status: string;
  /** Financially closed («إغلاق المشروع»). */
  closed: boolean;
  /** Approved receipts so far. */
  received: number;
  /** From finCalc / summarize. */
  summary: {
    grossTotal: number;
    remainingExec: number;
    remainingFromGross: number;
    pendingExpenses?: number;
  };
};

/**
 * One project's three balances, each on its own.
 *  - `exec` is finCalc's execution balance as it is (negative = spent above the budget).
 *  - It is then exactly one of two things: `execOpen` while the project may still spend, or
 *    `budgetDiff` once it is financially closed or cancelled (so execOpen + budgetDiff = exec,
 *    and a closed project never adds to what is still needed for execution).
 */
export function projectBalances(i: BalancesInput) {
  const exec = r2(i.summary.remainingExec);
  const settled = i.closed || i.status === "cancelled";
  return {
    owed: owedByClient(i.status, i.summary.grossTotal, i.received),
    exec,
    execOpen: settled ? 0 : exec,
    budgetDiff: settled ? exec : 0,
    unclassified: r2(i.summary.remainingFromGross),
    /** Registered but not paid yet, whatever the category (already taken out of `exec`). */
    pendingExpenses: r2(i.summary.pendingExpenses ?? 0),
  };
}

export type ProjectBalances = ReturnType<typeof projectBalances>;
