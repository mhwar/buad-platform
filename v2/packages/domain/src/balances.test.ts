import { describe, expect, it } from "vitest";
import {
  BALANCE_DEFS,
  BALANCE_KEYS,
  execLabel,
  finCloseLabel,
  HEADLINE_BALANCES,
  owedByClient,
  projectBalances,
} from "./balances";
import { bankMinimum } from "./company";
import { execOverrun, type StoredFinance, summarize } from "./finance-adapter";

/* Made-up projects (no real names or data). The figures are chosen so each balance has a
 * value of its own that cannot be mistaken for another. Stored money is in halalas. */
const h = (riyals: number) => Math.round(riyals * 100);
const ctrl = (over: Partial<StoredFinance["ctrl"]> = {}): StoredFinance["ctrl"] => ({
  contractValue: h(200000),
  vatIncluded: false,
  vatPct: 15,
  execV: 10,
  execType: "pct",
  execBase: "net",
  mktV: 0,
  mktType: "pct",
  mktBase: "net",
  mktInternal: false,
  cbV: 0,
  cbType: "pct",
  cbBase: "net",
  cfV: 0,
  cfType: "pct",
  cfBase: "net",
  opCats: [],
  ...over,
});
const entry = (type: string, cat: string, riyals: number, status = "paid") => ({
  type,
  cat,
  amount: h(riyals),
  profitMargin: 0,
  profitMarginType: "pct",
  status,
});

/** Contract 230,000 with VAT; fee 20,000; 145,500 operating; fee and 22,500 of charges registered. */
const threeApart: StoredFinance = {
  ctrl: ctrl(),
  entries: [
    entry("expense", "salary", 100000),
    entry("expense", "materials", 45500),
    entry("income", "exec", 20000),
    entry("expense", "cf", 22500),
  ],
  budget: [],
};
const of = (
  f: StoredFinance,
  received: number,
  status = "active",
  closed = false,
): ReturnType<typeof projectBalances> =>
  projectBalances({ status, closed, received, summary: summarize(f) });

describe("the three balances of a project", () => {
  it("names two headline balances and one for review, each with a definition", () => {
    expect(BALANCE_KEYS).toEqual(["owed", "exec", "unclassified"]);
    expect(HEADLINE_BALANCES).toEqual(["owed", "exec"]);
    expect(BALANCE_DEFS.owed.label).toBe("المتبقي على العميل");
    expect(BALANCE_DEFS.exec.label).toBe("المتبقي للتنفيذ");
    expect(BALANCE_DEFS.unclassified.label).toBe("لم يُسجَّل له قيد بعد");
    const labels = BALANCE_KEYS.map((k) => BALANCE_DEFS[k].label);
    expect(new Set(labels).size).toBe(3);
    // No balance goes by the bare word that used to name all three.
    for (const k of BALANCE_KEYS) {
      expect(BALANCE_DEFS[k].label).not.toBe("المتبقي");
      expect(BALANCE_DEFS[k].plural).not.toBe("المتبقي");
      expect(BALANCE_DEFS[k].formula.length).toBeGreaterThan(10);
    }
  });

  it("keeps collection, execution and unclassified apart on the same project", () => {
    const b = of(threeApart, 150000);
    expect(b.owed).toBe(80000); // 230,000 − 150,000 received
    expect(b.exec).toBe(42000); // 210,000 available − 145,500 − the 22,500 charge
    expect(b.unclassified).toBe(42000); // 230,000 − 188,000 registered
    // With every agreed item registered the two meet; an agreed fee with no entry yet parts them,
    // and the execution balance has it taken out already.
    const noFee = of(
      { ...threeApart, entries: threeApart.entries.filter((e) => e.cat !== "exec") },
      150000,
    );
    expect(noFee).toMatchObject({ exec: 42000, unclassified: 62000 });
  });

  it("moves only the balance its own event belongs to", () => {
    const base = of(threeApart, 150000);
    // A receipt: collection only.
    const paid = of(threeApart, 175000);
    expect(paid).toMatchObject({ owed: 55000, exec: base.exec, unclassified: base.unclassified });
    // An operating expense: execution and unclassified, not collection.
    const spent = of(
      { ...threeApart, entries: [...threeApart.entries, entry("expense", "other", 1000)] },
      150000,
    );
    expect(spent).toMatchObject({ owed: base.owed, exec: 41000, unclassified: 41000 });
    // An additional charge is an expense like any other.
    const charge = of(
      { ...threeApart, entries: [...threeApart.entries, entry("expense", "cf", 500)] },
      150000,
    );
    expect(charge).toMatchObject({ owed: base.owed, exec: 41500, unclassified: 41500 });
    // A cancelled entry counts nowhere.
    const cancelled = of(
      {
        ...threeApart,
        entries: [...threeApart.entries, entry("expense", "salary", 9000, "cancelled")],
      },
      150000,
    );
    expect(cancelled).toEqual(base);
  });

  it("shows unpaid commitments apart, already inside the execution balance", () => {
    const b = of(
      {
        ...threeApart,
        entries: [...threeApart.entries, entry("expense", "logistics", 4500, "pending")],
      },
      150000,
    );
    expect(b.exec).toBe(37500);
    expect(b.pendingExpenses).toBe(4500);
  });

  it("collection complete, execution budget still open", () => {
    const b = of(threeApart, 230000);
    expect(b.owed).toBe(0);
    expect(b.exec).toBe(42000);
    expect(b.execOpen).toBe(42000);
    expect(b.budgetDiff).toBe(0);
  });

  it("a closed project needs nothing more for execution; its difference stays visible", () => {
    // Contract 115,000 with VAT, fee 10,000, operating 101,400: 3,600 of the budget unspent.
    const f: StoredFinance = {
      ctrl: ctrl({ contractValue: h(100000) }),
      entries: [entry("expense", "salary", 101400), entry("income", "exec", 10000)],
      budget: [],
    };
    const open = of(f, 115000, "completed", false);
    expect(open).toMatchObject({ owed: 0, exec: 3600, execOpen: 3600, budgetDiff: 0 });
    const closed = of(f, 115000, "completed", true);
    expect(closed).toMatchObject({ owed: 0, exec: 3600, execOpen: 0, budgetDiff: 3600 });
    // Whichever it is, the two always add back to the execution balance.
    expect(closed.execOpen + closed.budgetDiff).toBe(closed.exec);
    expect(execLabel(true, closed.exec)).toContain("فرق الميزانية");
    expect(execLabel(false, open.exec)).toBe("المتبقي للتنفيذ");
    expect(finCloseLabel(true)).toBe("مقفل مالياً");
    expect(finCloseLabel(false)).not.toBe("مكتمل");
  });

  it("keeps an overspend negative, never clamped, and says so when closed", () => {
    const f: StoredFinance = {
      ctrl: ctrl({ contractValue: h(100000) }),
      entries: [entry("expense", "salary", 110000)],
      budget: [],
    };
    const b = of(f, 0, "active");
    expect(b.exec).toBe(-5000);
    expect(b.execOpen).toBe(-5000);
    expect(b.unclassified).toBe(5000);
    expect(execLabel(true, -5000)).toContain("تجاوز");
  });

  it("owes nothing on a cancelled or draft project, and never goes negative", () => {
    expect(owedByClient("active", 11500, 5000)).toBe(6500);
    expect(owedByClient("paused", 11500, 5000)).toBe(6500);
    expect(owedByClient("completed", 11500, 5000)).toBe(6500);
    expect(owedByClient("cancelled", 11500, 5000)).toBe(0);
    expect(owedByClient("draft", 11500, 0)).toBe(0);
    expect(owedByClient("active", 1150, 2000)).toBe(0); // overpaid: offsets nothing
    // A refund (negative receipt) gives the amount back to the balance.
    expect(owedByClient("active", 11500, 5000 - 1000)).toBe(7500);
    // A cancelled project's leftover budget is a difference, not a need.
    expect(of(threeApart, 150000, "cancelled")).toMatchObject({
      owed: 0,
      execOpen: 0,
      budgetDiff: 42000,
    });
  });

  it("handles a missing or zero contract without inventing a balance", () => {
    const empty: StoredFinance = { ctrl: ctrl({ contractValue: 0 }), entries: [], budget: [] };
    expect(of(empty, 0)).toEqual({
      owed: 0,
      exec: 0,
      execOpen: 0,
      budgetDiff: 0,
      unclassified: 0,
      pendingExpenses: 0,
    });
  });

  it("rounds to the halala", () => {
    // 33,333.33 + 15% = 38,333.3295: balances are whole halalas, not float tails.
    const f: StoredFinance = {
      ctrl: ctrl({ contractValue: h(33333.33), execV: 7.5 }),
      entries: [entry("expense", "salary", 1234.56)],
      budget: [],
    };
    const b = of(f, 1000.01);
    for (const v of [b.owed, b.exec, b.unclassified])
      expect(Math.abs(v * 100 - Math.round(v * 100))).toBeLessThan(1e-6);
    expect(b.owed).toBe(37333.32);
  });

  it("a closed project is out of the bank minimum even if its status says active", () => {
    const p = (id: string, closed: boolean) => ({
      id,
      status: "active",
      profit: 0,
      remainingExec: 3600,
      closed,
    });
    expect(bankMinimum([p("a", false)])).toBe(3600);
    expect(bankMinimum([p("a", false), p("b", true)])).toBe(3600);
  });
});

describe("«المتبقي للتنفيذ»: every expense, each agreed item once", () => {
  // Contract 115,000 with VAT; fees 10,000 agreed, marketing 5,000 agreed: 100,000 available.
  const base = (entries: StoredFinance["entries"]): StoredFinance => ({
    ctrl: ctrl({ contractValue: h(100000), mktV: 5 }),
    entries,
    budget: [{ amount: h(9000) }],
  });
  const left = (entries: StoredFinance["entries"]) => summarize(base(entries)).remainingExec;

  it("takes an expense of any category, also on a budget line; a planned line alone takes nothing", () => {
    expect(left([])).toBe(100000);
    for (const cat of ["salary", "bdg_1", "cc_travel", "cf", "vat"])
      expect(left([entry("expense", cat, 1000)])).toBe(99000);
  });

  it("an agreed item is taken once, whether only agreed or registered too; above it, the excess", () => {
    expect(left([entry("income", "exec", 10000), entry("expense", "mkt", 5000)])).toBe(100000);
    expect(left([entry("expense", "mkt", 2000)])).toBe(100000);
    expect(left([entry("expense", "mkt", 7000)])).toBe(98000);
  });

  it("a surplus registered as profit empties the balance", () => {
    const s = summarize(base([entry("expense", "salary", 70000), entry("income", "other", 30000)]));
    expect(s.remainingExec).toBe(0);
    expect(s.otherProfit).toBe(30000);
    // Awaited income is not in yet: it takes nothing from the balance.
    expect(left([entry("income", "other", 30000, "pending")])).toBe(100000);
  });

  it("an expense charged to the profit lowers the profit, not the balance, and is counted once", () => {
    const paid = [entry("income", "exec", 10000), entry("expense", "mkt", 5000)];
    const spent = { ...entry("expense", "salary", 103000), fromProfit: h(3000) };
    const s = summarize(base([...paid, spent]));
    expect(s).toMatchObject({
      remainingExec: 0,
      profit: 7000,
      fromProfit: 3000,
      opExpenses: 100000,
    });
    expect(s.totalExpenses).toBe(108000); // all of it was really spent
    expect(s.remainingFromGross).toBe(0);
    // A loss is said, not rounded up to zero.
    expect(summarize(base([...paid, { ...spent, fromProfit: h(12000) }])).profit).toBe(-2000);
  });

  it("execOverrun: how far a new or edited entry goes above what is left", () => {
    const rows = [{ ...entry("expense", "salary", 99000), id: "a" }];
    const f = { entries: rows, summary: summarize(base(rows)) };
    expect(execOverrun(f, entry("expense", "other", 1000))).toBe(0);
    expect(execOverrun(f, entry("expense", "other", 1500))).toBe(500);
    expect(execOverrun(f, entry("expense", "other", 1500, "cancelled"))).toBe(0);
    expect(execOverrun(f, entry("expense", "mkt", 5000))).toBe(0); // agreed, already out
    expect(execOverrun(f, { ...entry("expense", "other", 1500), fromProfit: h(500) })).toBe(0);
    // Editing counts the difference only, and lowering an entry never warns.
    expect(execOverrun(f, entry("expense", "salary", 100500), "a")).toBe(500);
    const over = [{ ...entry("expense", "salary", 105000), id: "a" }];
    const g = { entries: over, summary: summarize(base(over)) };
    expect(execOverrun(g, entry("expense", "salary", 104000), "a")).toBe(0);
  });
});
