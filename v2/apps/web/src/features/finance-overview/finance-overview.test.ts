import { describe, expect, it } from "vitest";
import { presetPeriod, type Report } from "./api";
import { reportCsv } from "./ReportPage";

describe("finance overview helpers", () => {
  it("turns presets into date ranges", () => {
    const d = new Date("2026-10-14T00:00:00Z");
    expect(presetPeriod("year", d)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(presetPeriod("last", d)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    expect(presetPeriod("all", d)).toEqual({});
  });
  it("exports the report as one CSV with a BOM and titled sections", () => {
    const report: Report = {
      org: { name: "بُعد", reg: "", tax: "", urls: {} },
      generatedAt: 0,
      period: { from: "", to: "" },
      totals: {
        gross: 115000,
        net: 100000,
        vat: 15000,
        profit: 11500,
        margin: 10,
        spent: 10000,
        income: 0,
        remaining: 105000,
        owed: 115000,
        execOpen: 20000,
        unclassified: 105000,
        budgetDiff: 0,
        projects: 1,
        closedProjects: 0,
        withoutFinance: 0,
        pending: 0,
        pendingIncome: 0,
        unregistered: 0,
        received: 0,
        periodExpense: 10000,
        periodIncome: 0,
      },
      projects: [
        {
          id: "p",
          number: "PRJ-1",
          name: "أكاديمية، ق",
          clientId: "c",
          clientName: "أجيالنا",
          status: "active",
          date: "2026-03-01",
          hasFinance: true,
          gross: 115000,
          net: 100000,
          vat: 15000,
          profit: 11500,
          margin: 10,
          spent: 10000,
          income: 0,
          remaining: 105000,
          unclassified: 105000,
          closed: false,
          received: 0,
          receivedInPeriod: 0,
          owed: 115000,
          exec: 20000,
          execOpen: 20000,
          budgetDiff: 0,
          pendingExpenses: 0,
        },
      ],
      clients: [],
      monthly: [{ month: "2026-03", income: 0, expense: 10000 }],
      categories: [{ label: "رواتب", amount: 10000 }],
      obligations: { pending: [], pendingIncome: [], unregistered: [] },
      quality: [],
      filter: { clientName: "", status: "" },
    };
    const csv = reportCsv(report, {});
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"صافي الربح","11500"');
    expect(csv).toContain('"PRJ-1","أكاديمية، ق","أجيالنا","115000"');
    expect(csv).toContain('"2026-03","0","10000"');
    expect(csv).not.toContain("يقتصر على");
    // Limited to a client and a status: the file says so, like the page.
    expect(
      reportCsv({ ...report, filter: { clientName: "أجيالنا", status: "active" } }, {}),
    ).toContain('"يقتصر على","العميل: أجيالنا · الحالة: جاري التنفيذ"');
  });
});
