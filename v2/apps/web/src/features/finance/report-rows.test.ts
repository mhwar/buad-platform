import { BALANCE_DEFS, BUDGET_DIFF_LABEL, summarize, UNCLASSIFIED_REVIEW } from "@buad/domain";
import { DEFAULT_CTRL } from "@buad/schema/finance";
import { describe, expect, it } from "vitest";
import { sar } from "../../lib/format";
import type { ProjectDetail } from "../projects/api";
import type { Finance } from "./api";
import {
  agreementRows,
  budgetRows,
  ledgerSubtotals,
  reportSheetRows,
  summaryRows,
} from "./ProjectFinanceReport";

const fin = {
  ctrl: {
    execV: 10,
    execType: "pct",
    execBase: "net",
    mktV: 500,
    mktType: "fixed",
    mktBase: "net",
    cbV: 0,
    cbType: "pct",
    cbBase: "net",
    cfV: 0,
    cfType: "pct",
    cfBase: "net",
    vatPct: 15,
  },
  summary: { execAmt: 10000, mkt: 500, cb: 0, cfAmt: 0 },
  budget: [{ id: "b1", name: "قاعة", amount: 300000, note: "", sort: 0 }],
  categories: [],
  entries: [
    { cat: "exec", type: "income", amount: 1000000, status: "paid" },
    { cat: "mkt", type: "expense", amount: 20000, status: "paid" },
    { cat: "mkt", type: "expense", amount: 99999, status: "cancelled" },
    { cat: "bdg_b1", type: "expense", amount: 350000, status: "" },
  ],
} as unknown as Finance;

describe("project report rows", () => {
  it("agreement: agreed vs registered (cancelled ignored)", () => {
    expect(agreementRows(fin)).toEqual([
      { label: "أتعاب التنفيذ", basis: "10% من الصافي", agreed: 10000, registered: 10000, diff: 0 },
      {
        label: "التسويق",
        basis: expect.stringContaining("ثابت"),
        agreed: 500,
        registered: 200,
        diff: -300,
      },
    ]);
  });
  it("budget: planned vs actual", () => {
    expect(budgetRows(fin)).toEqual([{ name: "قاعة", planned: 3000, actual: 3500, diff: -500 }]);
  });
});

/** A made-up project: 100,000 + 15% VAT, 30,000 received, three live entries and a cancelled one. */
function full(over: Partial<Finance> = {}): Finance {
  const ctrl = { ...DEFAULT_CTRL, contractValue: 10_000_000, version: 1, updatedAt: null };
  const entry = (o: object) =>
    ({
      id: "e",
      date: "2026-03-01",
      description: "قيد",
      cat: "salary",
      type: "expense",
      amount: 0,
      profitMargin: 0,
      profitMarginType: "pct",
      status: "paid",
      note: "",
      source: "manual",
      ...o,
    }) as Finance["entries"][number];
  const entries = [
    entry({ id: "e1", cat: "salary", amount: 2_000_000 }),
    entry({ id: "e2", cat: "exec", type: "income", amount: 1_000_000 }),
    entry({ id: "e3", cat: "materials", amount: 500_000, status: "pending" }),
    entry({ id: "e4", cat: "materials", amount: 7_777_700, status: "cancelled" }),
  ];
  return {
    ctrl,
    entries,
    budget: [],
    categories: [],
    receipts: [],
    received: 30_000,
    summary: summarize({ ctrl, entries, budget: [] }),
    ...over,
  };
}
const project = (o: object = {}) =>
  ({
    project: { name: "مشروع تجريبي", number: "PRJ-9", status: "active", closedAt: null, ...o },
    client: { name: "عميل تجريبي" },
  }) as unknown as ProjectDetail;
const labels = (rows: (string | number)[][]) => rows.map((r) => r[0]);

describe("project report: the three balances", () => {
  it("detailed: each balance is its own row under its own name, with its own number", () => {
    const f = full();
    const rows = summaryRows(f, "detailed");
    const value = (label: string) => rows.filter((r) => r[0] === label).map((r) => r[1]);
    // 115,000 − 30,000 received; never the unclassified figure
    expect(value(BALANCE_DEFS.owed.label)).toEqual([sar(85_000)]);
    expect(value(BALANCE_DEFS.exec.label)).toEqual([sar(f.summary.remainingExec)]);
    expect(value(UNCLASSIFIED_REVIEW)).toEqual([sar(f.summary.remainingFromGross)]);
    expect(value("المستلم من العميل")).toEqual([sar(30_000)]);
    // 115,000 − (20,000 + 10,000 + 5,000): the cancelled entry is not counted
    expect(f.summary.remainingFromGross).toBe(80_000);
    // the old names are gone: a bare «المتبقي» says nothing about which balance it is
    expect(labels(rows)).not.toContain("المتبقي");
    expect(labels(rows)).not.toContain("المتبقي من العقد");
  });

  it("a closed or cancelled project names the execution balance «فرق الميزانية», same number", () => {
    const f = full();
    const rows = summaryRows(f, "detailed", { settled: true });
    expect(labels(rows)).not.toContain(BALANCE_DEFS.exec.label);
    const diff = rows.find((r) => r[0]?.startsWith(BUDGET_DIFF_LABEL));
    expect(diff?.[1]).toBe(sar(f.summary.remainingExec));
  });

  it("client: no fees, no profit, no execution budget; received and owed are stated", () => {
    const f = full();
    const rows = summaryRows(f, "client");
    for (const internal of [
      "إجمالي الأتعاب والاستقطاعات",
      "المتاح للتنفيذ",
      "المصروفات المسجّلة على التنفيذ",
      BALANCE_DEFS.exec.label,
    ])
      expect(labels(rows)).not.toContain(internal);
    expect(labels(rows).some((l) => String(l).includes("الربح"))).toBe(false);
    expect(labels(rows)).toContain("المستلم من العميل");
    expect(rows.find((r) => r[0] === BALANCE_DEFS.owed.label)?.[1]).toBe(sar(85_000));
    // a viewer who may not see profit gets the same rows, whatever mode was asked for
    expect(summaryRows({ ...f, profitHidden: true }, "detailed")).toEqual(rows);
    // What has no entry yet is our own check: not on the client's copy, nor in its sheet.
    expect(labels(rows)).not.toContain(UNCLASSIFIED_REVIEW);
    expect(labels(reportSheetRows(f, project(), "client"))).not.toContain(UNCLASSIFIED_REVIEW);
    expect(labels(rows)).not.toContain("المتبقي من العقد");
  });

  it("a cancelled project's report claims nothing from the client, as on their statement", () => {
    const f = full();
    for (const mode of ["client", "detailed"] as const) {
      const rows = summaryRows(f, mode, { status: "cancelled", settled: true });
      expect(rows.find((r) => r[0] === BALANCE_DEFS.owed.label)?.[1]).toBe(sar(0));
      const sheet = reportSheetRows(f, project({ status: "cancelled" }), mode);
      expect(sheet.find((r) => r[0] === BALANCE_DEFS.owed.label)?.[1]).toBe(0);
    }
  });

  it("ledger: expenses and registered income apart, adding up to the total it always showed", () => {
    const f = full();
    expect(ledgerSubtotals(f)).toEqual([
      ["إجمالي المصروفات", 25_000],
      ["إجمالي الدخل المسجّل", 10_000],
    ]);
    expect(25_000 + 10_000).toBe(f.summary.totalDeductions);
  });

  it("sheet: existing rows keep their place, the unclassified row has its name, new rows follow", () => {
    const f = full();
    const rows = reportSheetRows(f, project(), "detailed");
    expect(rows.slice(0, 7)).toEqual([
      ["المشروع", "مشروع تجريبي", "PRJ-9"],
      ["العميل", "عميل تجريبي"],
      [],
      ["قيمة العقد الكاملة", 115_000],
      ["الضريبة", 15_000],
      ["إجمالي المسجّل على العقد", 35_000],
      [UNCLASSIFIED_REVIEW, 80_000],
    ]);
    expect(labels(rows)).not.toContain("المتبقي");
    expect(rows).toContainEqual(["المستلم من العميل", 30_000]);
    expect(rows).toContainEqual([BALANCE_DEFS.owed.label, 85_000]);
    expect(rows).toContainEqual([BALANCE_DEFS.exec.label, f.summary.remainingExec]);
    expect(rows).toContainEqual(["إجمالي المصروفات", "", "", "", "", 25_000]);
    expect(rows).toContainEqual(["إجمالي الدخل المسجّل", "", "", "", "", 10_000]);
    // closed: the same number under «فرق الميزانية»
    const closed = reportSheetRows(f, project({ closedAt: 1 }), "detailed");
    expect(labels(closed)).not.toContain(BALANCE_DEFS.exec.label);
    expect(closed.find((r) => String(r[0]).startsWith(BUDGET_DIFF_LABEL))?.[1]).toBe(
      f.summary.remainingExec,
    );
    // the client sheet carries nothing internal
    const client = labels(reportSheetRows(f, project(), "client"));
    for (const internal of [
      "صافي الربح",
      "المتاح للتنفيذ",
      BALANCE_DEFS.exec.label,
      "تقرير الاتفاقية",
    ])
      expect(client).not.toContain(internal);
    expect(client).toContain(BALANCE_DEFS.owed.label);
  });
});
