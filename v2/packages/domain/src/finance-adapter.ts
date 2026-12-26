import { type FinInput, finCalc } from "./fincalc";

/** Shape of v2 finance as stored (money in halalas). */
export type StoredFinance = {
  ctrl: {
    contractValue: number;
    vatIncluded: boolean;
    vatPct: number;
    execV: number;
    execType: string;
    execBase: string;
    mktV: number;
    mktType: string;
    mktBase: string;
    mktInternal: boolean;
    cbV: number;
    cbType: string;
    cbBase: string;
    cfV: number;
    cfType: string;
    cfBase: string;
    opCats: string[];
  };
  entries: {
    type: string;
    cat: string;
    amount: number;
    profitMargin: number;
    profitMarginType: string;
    /** "" | paid | pending | cancelled — cancelled entries never count. */
    status?: string;
    /** halalas; see `executionSpent`. */
    fromProfit?: number;
  }[];
  budget: { amount: number }[];
};

/** Converts stored v2 finance to the v1-shaped input finCalc expects (halalas → riyals). */
export function toFinInput(f: StoredFinance): FinInput {
  const c = f.ctrl;
  return {
    ctrl: {
      contract_value: c.contractValue / 100,
      vat_included: c.vatIncluded,
      vat_pct: c.vatPct,
      exec_v: c.execV,
      exec_type: c.execType as "pct",
      exec_base: c.execBase as "net",
      mkt_v: c.mktV,
      mkt_type: c.mktType as "pct",
      mkt_base: c.mktBase as "net",
      mkt_internal: c.mktInternal,
      cb_v: c.cbV,
      cb_type: c.cbType as "pct",
      cb_base: c.cbBase as "net",
      cf_v: c.cfV,
      cf_type: c.cfType as "pct",
      cf_base: c.cfBase as "net",
      op_cats: c.opCats,
    },
    entries: f.entries
      .filter((e) => e.status !== "cancelled")
      .map((e) => ({
        type: e.type as "income",
        cat: e.cat,
        amount: e.amount / 100,
        profit_margin: e.profitMargin,
        profit_margin_type: e.profitMarginType as "pct",
      })),
    budget: f.budget.map((b) => ({ amount: b.amount / 100 })),
  };
}

/** Categories the contract settings already take out of «المتاح للتنفيذ», and under which figure. */
const AGREEMENT_CATS = { exec: "execAmt", mkt: "mkt", cashback: "cb", cf: "cfAmt" } as const;

/** An entry as the balances read it (halalas). */
type LedgerEntry = {
  type: string;
  cat: string;
  amount: number;
  status?: string;
  /** The part of an expense the company bears out of its own profit. */
  fromProfit?: number;
};

/**
 * What the registered entries take out of «المتاح للتنفيذ», in riyals (the owner's rule,
 * 26 Dec 2026): everything registered on the contract, whatever its category, once.
 *  - `expenses`: every expense, on a budget line or under any category. v1 only took the
 *    categories chosen as «تشغيلية» (`opCats`), so the balance stayed too high.
 *  - `profit`: contract money registered as profit apart from the agreed fees («فائض المشروع»).
 *    Income still awaited (pending) has not come in, so it takes nothing yet.
 *  - An agreement item (fees, marketing, cash back, additional fees) is already out of the
 *    available amount, so only what was registered above the agreed amount counts here.
 *  - `fromProfit`: the part of the expenses charged to the profit instead of to execution.
 */
export function executionSpent(
  entries: LedgerEntry[],
  agreed: { execAmt: number; mkt: number; cb: number; cfAmt: number },
) {
  const live = entries.filter(
    (e) => e.status !== "cancelled" && !(e.type === "income" && e.status === "pending"),
  );
  const total = (xs: LedgerEntry[]) => xs.reduce((s, e) => s + e.amount, 0) / 100;
  const above = (cat: keyof typeof AGREEMENT_CATS) =>
    Math.max(0, total(live.filter((e) => e.cat === cat)) - agreed[AGREEMENT_CATS[cat]]);
  const other = live.filter((e) => !(e.cat in AGREEMENT_CATS));
  const fromProfit =
    live.reduce((s, e) => s + (e.type === "expense" ? (e.fromProfit ?? 0) : 0), 0) / 100;
  const expenses =
    total(other.filter((e) => e.type === "expense")) +
    above("mkt") +
    above("cashback") +
    above("cf");
  return {
    expenses: expenses - fromProfit,
    profit: total(other.filter((e) => e.type === "income")) + above("exec"),
    fromProfit,
  };
}

/**
 * How far this entry would take spending above «المتبقي للتنفيذ», in riyals (0 = it fits).
 * Worked out as a change to the current balance, so it needs only the summary. `replaces` is the
 * id of the entry being edited. An entry that takes nothing more than before never warns, even
 * on a project already above its budget.
 */
export function execOverrun(
  f: {
    entries: (LedgerEntry & { id: string })[];
    summary: { remainingExec: number; execAmt: number; mkt: number; cb: number; cfAmt: number };
  },
  entry: LedgerEntry,
  replaces?: string,
) {
  const taken = (xs: LedgerEntry[]) => {
    const t = executionSpent(xs, f.summary);
    return t.expenses + t.profit;
  };
  const others = f.entries.filter((e) => e.id !== replaces);
  const more = taken([...others, entry]) - taken(f.entries);
  const left = f.summary.remainingExec - more;
  return more > 0.005 && left < -0.005 ? Math.round(-left * 100) / 100 : 0;
}

/**
 * The project's numbers (v1 FinCalc) on its live entries, plus what is still pending
 * (registered but not paid yet), so pending amounts can be shown apart. Not v1's:
 *  - `opExpenses` and `remainingExec` follow `executionSpent`.
 *  - An expense charged to the profit lowers the profit, and is not counted a second time
 *    beside the fees it comes out of (`totalDeductions`, `remaining`).
 */
export function summarize(f: StoredFinance) {
  const pending = (type: string) =>
    f.entries
      .filter((e) => e.status === "pending" && e.type === type)
      .reduce((s, e) => s + e.amount / 100, 0);
  const calc = finCalc(toFinInput(f));
  const spent = executionSpent(f.entries, calc);
  return {
    ...calc,
    profit: calc.profit - spent.fromProfit,
    totalDeductions: calc.totalDeductions - spent.fromProfit,
    remaining: calc.remaining + spent.fromProfit,
    remainingFromGross: calc.remainingFromGross + spent.fromProfit,
    /** Every registered expense on execution, whatever its category. */
    opExpenses: spent.expenses,
    /** Registered as profit apart from the agreed fees. */
    otherProfit: spent.profit,
    /** Expenses borne out of the profit (already taken out of `profit`). */
    fromProfit: spent.fromProfit,
    remainingExec: calc.available - spent.expenses - spent.profit,
    pendingExpenses: pending("expense"),
    pendingIncome: pending("income"),
  };
}
