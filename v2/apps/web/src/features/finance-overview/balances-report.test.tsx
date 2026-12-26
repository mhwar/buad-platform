import {
  BALANCE_DEFS,
  BUDGET_DIFF_LABEL,
  BUDGET_DIFF_NOTE,
  FIN_CLOSE_LABEL,
  finCloseLabel,
  summarize,
  UNCLASSIFIED_REVIEW,
} from "@buad/domain";
import { DEFAULT_CTRL } from "@buad/schema/finance";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { csvToRows } from "../../lib/export";
import { sar } from "../../lib/format";
import { renderWithApp, stubApi } from "../../test-utils";
import type { Finance } from "../finance/api";
import { downloadArchive } from "./archive";
import { projectHeadRows, SUMMARY_COLUMNS, summaryRow, summaryTotals } from "./archive-rows";
import { BalanceTile } from "./BalanceTile";
import { Dashboard } from "./FinancePage";
import {
  BUDGET_DIFF_SECTION,
  BUDGET_DIFF_TOTAL_LABEL,
  balanceLines,
  budgetDiffRows,
  PENDING_INCOME_LABEL,
  PERIOD_BASIS,
  PERIOD_BASIS_TEXT,
  PERIOD_EXPENSE_LABEL,
  vatRows,
} from "./overview-figures";
import { reportBlocks, reportCsv } from "./ReportPage";
import { PROJECTS, project, report } from "./test-fixtures";

const YEAR = { from: "2026-01-01", to: "2026-12-31" };
/** The names the unclassified figure used to carry: they read as a collection balance. */
const OLD_NAMES = ["المتبقي", "المتبقي من العقد", "المتبقي من العقود"];
const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
/** An amount as the screen queries see it (they collapse the non-breaking space in it). */
const money = (n: number) => sar(n).replace(/\s+/g, " ").trim();

describe("overview figures (shared by the screen, the PDF and the CSV)", () => {
  it("summary lines: three balances under their own names, each equal to its total", () => {
    const t = report().totals;
    expect(balanceLines(t)).toEqual([
      { label: BALANCE_DEFS.owed.plural, amount: 75000 },
      { label: BALANCE_DEFS.exec.plural, amount: 30000 },
      { label: UNCLASSIFIED_REVIEW, amount: 124000 },
      { label: BUDGET_DIFF_TOTAL_LABEL, amount: 2000 },
    ]);
    // …and each total is the sum of its own column, never of another balance.
    expect(sum(PROJECTS.map((p) => p.owed))).toBe(t.owed);
    expect(sum(PROJECTS.map((p) => p.execOpen))).toBe(t.execOpen);
    expect(sum(PROJECTS.map((p) => p.unclassified))).toBe(t.unclassified);
  });

  it("no budget difference line when closed projects left none", () => {
    const lines = balanceLines({ ...report().totals, budgetDiff: 0 });
    expect(lines.map((l) => l.label)).toEqual([
      BALANCE_DEFS.owed.plural,
      BALANCE_DEFS.exec.plural,
      UNCLASSIFIED_REVIEW,
    ]);
  });

  it("a response cached before the new fields existed still gives numbers", () => {
    const { owed, execOpen, unclassified, budgetDiff, ...old } = report().totals;
    const lines = balanceLines(old as never);
    expect(lines.map((l) => l.amount)).toEqual([0, 0, 124000]);
    expect(budgetDiffRows([{ ...project(), closed: undefined, budgetDiff: undefined } as never]))
      // biome-ignore format: one assertion
      .toEqual([]);
  });

  it("VAT section: the rows add up to its total, with or without tax on a project", () => {
    const t = report().totals;
    const rows = vatRows(PROJECTS);
    // The closed project has no VAT and is listed all the same; the empty one is not.
    expect(rows.map((p) => p.number)).toEqual(["PRJ-1", "PRJ-2", "PRJ-3"]);
    expect(sum(rows.map((p) => p.net))).toBe(t.net);
    expect(sum(rows.map((p) => p.vat))).toBe(t.vat);
  });

  it("budget differences: closed and cancelled projects only, adding up to the total", () => {
    const rows = budgetDiffRows(PROJECTS);
    expect(rows.map((p) => [p.number, p.budgetDiff])).toEqual([
      ["PRJ-2", -2000],
      ["PRJ-3", 4000],
    ]);
    expect(sum(rows.map((p) => p.budgetDiff))).toBe(report().totals.budgetDiff);
    // An open project is never a «difference», whatever its number says.
    expect(budgetDiffRows([project({ budgetDiff: 500 })])).toEqual([]);
  });

  it("the period basis says the real rule: receipts first, whole-life figures", () => {
    expect(PERIOD_BASIS[0]).toMatch(/أول مبلغ مستلم/);
    expect(PERIOD_BASIS[0]).toMatch(/تاريخ العقد.*تاريخ البداية.*أول قيد/);
    expect(PERIOD_BASIS_TEXT).toContain("كامل عمره");
    expect(PERIOD_BASIS_TEXT).toContain("المقبوضات المعتمدة فقط");
    expect(PERIOD_BASIS_TEXT).toContain("المؤرخة في الفترة");
    // The old sentence was wrong: a project does not enter by its contract date first.
    expect(PERIOD_BASIS_TEXT).not.toContain("تدخل الفترة بتاريخ عقدها");
  });
});

describe("report CSV", () => {
  const rows = csvToRows(reportCsv(report(), YEAR));
  const value = (label: string) => rows.find((r) => r[0] === label)?.[1];
  const head = rows.find((r) => r[0] === "رقم المشروع") as string[];
  const line = (number: string) => rows.find((r) => r[0] === number) as (string | number)[];

  it("summary: the three balances by name, equal to the totals", () => {
    const t = report().totals;
    expect(value(BALANCE_DEFS.owed.plural)).toBe(t.owed);
    expect(value(BALANCE_DEFS.exec.plural)).toBe(t.execOpen);
    expect(value(UNCLASSIFIED_REVIEW)).toBe(t.unclassified);
    expect(value(BUDGET_DIFF_TOTAL_LABEL)).toBe(t.budgetDiff);
    expect(value("المستلم من العملاء")).toBe(t.received);
    expect(value(PERIOD_EXPENSE_LABEL)).toBe(t.periodExpense);
    expect(value("أساس الفترة")).toBe(PERIOD_BASIS_TEXT);
  });

  it("nothing is headed with the old name of the unclassified figure", () => {
    for (const r of rows) for (const c of r) expect(OLD_NAMES).not.toContain(c);
  });

  it("project table: the first ten columns as before, the new ones at the end", () => {
    expect(head.slice(0, 9)).toEqual([
      "رقم المشروع",
      "المشروع",
      "العميل",
      "قيمة العقد",
      "قبل الضريبة",
      "الضريبة",
      "المصروف",
      "صافي الربح",
      "الهامش %",
    ]);
    // Same position, same number, real name.
    expect(head[9]).toBe(BALANCE_DEFS.unclassified.label);
    expect(head.slice(10)).toEqual([
      "المستلم",
      BALANCE_DEFS.owed.label,
      BALANCE_DEFS.exec.label,
      BUDGET_DIFF_LABEL,
      FIN_CLOSE_LABEL,
      "تاريخ المشروع",
      "المستلم في الفترة",
    ]);
    expect(line("PRJ-1")).toEqual([
      "PRJ-1",
      "أكاديمية، ق",
      "أجيالنا",
      115000,
      100000,
      15000,
      10000,
      11500,
      10,
      105000,
      40000,
      75000,
      30000,
      0,
      finCloseLabel(false),
      "2026-03-01",
      40000,
    ]);
    // Closed: nothing left «للتنفيذ», its difference in its own column, and the stamp.
    expect(line("PRJ-2").slice(10)).toEqual([
      50000,
      0,
      0,
      -2000,
      finCloseLabel(true),
      "2026-01-15",
      0,
    ]);
  });

  it("each project column adds up to its summary line", () => {
    const body = PROJECTS.map((p) => line(p.number));
    const col = (name: string) => sum(body.map((r) => Number(r[head.indexOf(name)])));
    const t = report().totals;
    expect(col(BALANCE_DEFS.owed.label)).toBe(t.owed);
    expect(col(BALANCE_DEFS.exec.label)).toBe(t.execOpen);
    expect(col(BALANCE_DEFS.unclassified.label)).toBe(t.unclassified);
    expect(col(BUDGET_DIFF_LABEL)).toBe(t.budgetDiff);
    expect(col("المستلم في الفترة")).toBe(t.received);
  });

  it("pending income and budget differences are sections of their own, after the old ones", () => {
    const at = (title: string) => rows.findIndex((r) => r.length === 1 && r[0] === title);
    expect(at("الالتزامات")).toBeGreaterThan(0);
    expect(at(PENDING_INCOME_LABEL)).toBeGreaterThan(at("الالتزامات"));
    expect(at(BUDGET_DIFF_SECTION)).toBeGreaterThan(at(PENDING_INCOME_LABEL));
    // Obligations list money going out only.
    const obligations = rows.slice(at("الالتزامات"), at(PENDING_INCOME_LABEL));
    expect(obligations.some((r) => String(r[0]).includes("دفعة منتظرة"))).toBe(false);
    expect(rows[at(PENDING_INCOME_LABEL) + 2]).toEqual([
      "دفعة منتظرة (معلّق 2026-05-01)",
      "أكاديمية، ق",
      7000,
    ]);
  });

  it("no period: no period-expense line, and no extra sections when there is nothing in them", () => {
    const plain = csvToRows(
      reportCsv(
        report({
          projects: [PROJECTS[0] as (typeof PROJECTS)[number]],
          obligations: { pending: [], pendingIncome: [], unregistered: [] },
        }),
        {},
      ),
    );
    const titles = plain.filter((r) => r.length === 1 && r[0] !== "").map((r) => r[0]);
    expect(titles).toEqual([
      "الملخص",
      "ربحية المشاريع",
      "الحركة الشهرية",
      "المصروفات حسب التصنيف",
      "الالتزامات",
    ]);
    expect(plain.some((r) => r[0] === PERIOD_EXPENSE_LABEL)).toBe(false);
  });
});

describe("report PDF sections", () => {
  const show = (period = YEAR) =>
    render(
      <div>
        {reportBlocks(report(), period).map((b) => (
          <div key={b.key}>{b.node}</div>
        ))}
      </div>,
    );
  /** The cells of the table rows that start with this text. */
  const rowOf = (first: string) =>
    screen
      .getAllByRole("row")
      .map((r) => within(r).queryAllByRole("cell"))
      .filter((cells) => cells[0]?.textContent === first)
      .map((cells) => cells.map((c) => c.textContent));

  it("summary: three balance lines and the closed projects' difference, no «المتبقي من العقود»", () => {
    const { container } = show();
    const t = report().totals;
    expect(rowOf(BALANCE_DEFS.owed.plural)).toEqual([[BALANCE_DEFS.owed.plural, sar(t.owed)]]);
    expect(rowOf(BALANCE_DEFS.exec.plural)).toEqual([[BALANCE_DEFS.exec.plural, sar(t.execOpen)]]);
    expect(rowOf(UNCLASSIFIED_REVIEW)).toEqual([[UNCLASSIFIED_REVIEW, sar(t.unclassified)]]);
    expect(rowOf(BUDGET_DIFF_TOTAL_LABEL)).toEqual([[BUDGET_DIFF_TOTAL_LABEL, sar(2000)]]);
    expect(rowOf(PERIOD_EXPENSE_LABEL)).toEqual([[PERIOD_EXPENSE_LABEL, sar(t.periodExpense)]]);
    expect(container.textContent).not.toContain("المتبقي من العقود");
    for (const cell of screen.getAllByRole("columnheader"))
      expect(OLD_NAMES).not.toContain(cell.textContent);
  });

  it("prints the real period basis", () => {
    const { container } = show();
    for (const lineText of PERIOD_BASIS) expect(container.textContent).toContain(lineText);
    expect(container.textContent).not.toContain("المشاريع تدخل الفترة بتاريخ عقدها");
  });

  it("balances table: a closed project shows «—» for execution and its close stamp", () => {
    show();
    // The same first cell appears in the profitability table: take the balances row (4 cells).
    const closed = screen
      .getAllByRole("row")
      .map((r) =>
        within(r)
          .queryAllByRole("cell")
          .map((c) => c.textContent ?? ""),
      )
      .filter((c) => c.length === 4 && c[0]?.startsWith("ملتقى تجريبي"));
    expect(closed).toHaveLength(1);
    expect(closed[0]?.slice(1)).toEqual([sar(0), "—", finCloseLabel(true)]);
    const total = screen
      .getAllByRole("row")
      .map((r) =>
        within(r)
          .queryAllByRole("cell")
          .map((c) => c.textContent ?? ""),
      )
      .filter((c) => c.length === 4 && c[0] === "الإجمالي");
    expect(total[0]?.slice(1, 3)).toEqual([sar(75000), sar(30000)]);
  });

  it("VAT section lists the project without tax, so the rows reach the total", () => {
    show();
    expect(rowOf("ملتقى تجريبي")).toContainEqual(["ملتقى تجريبي", sar(50000), sar(0)]);
    expect(rowOf("الإجمالي")).toContainEqual(["الإجمالي", sar(170000), sar(18000)]);
  });

  it("pending income and budget differences are listed apart, with their totals and the note", () => {
    const { container } = show();
    expect(screen.getByRole("heading", { name: PENDING_INCOME_LABEL })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: BUDGET_DIFF_SECTION })).toBeInTheDocument();
    expect(rowOf("الإجمالي")).toContainEqual(["الإجمالي", "", sar(7000)]);
    expect(rowOf("الإجمالي")).toContainEqual(["الإجمالي", "", sar(2000)]);
    expect(container.textContent).toContain(BUDGET_DIFF_NOTE);
  });
});

describe("finance screen", () => {
  it("a balance tile carries its definition", () => {
    render(
      <BalanceTile
        title={BALANCE_DEFS.owed.plural}
        value={sar(75000)}
        formula={BALANCE_DEFS.owed.formula}
        note={BALANCE_DEFS.owed.note}
      />,
    );
    const tile = screen.getByText(BALANCE_DEFS.owed.plural).closest("details") as HTMLElement;
    expect(within(tile).getByText(money(75000))).toBeInTheDocument();
    expect(within(tile).getByText(BALANCE_DEFS.owed.formula)).toBeInTheDocument();
    expect(within(tile).getByText(BALANCE_DEFS.owed.note)).toBeInTheDocument();
  });

  it("two balance tiles, the close state apart from the status, differences and pending income", async () => {
    const data = report();
    const { container } = await renderWithApp(
      <Dashboard data={data} sort="profit" setSort={() => {}} />,
    );
    const tileOf = (title: string) =>
      screen
        .getAllByText(title)
        .map((e) => e.closest("details"))
        .find(Boolean) as HTMLElement;
    expect(within(tileOf(BALANCE_DEFS.owed.plural)).getByText(money(75000))).toBeInTheDocument();
    expect(within(tileOf(BALANCE_DEFS.exec.plural)).getByText(money(30000))).toBeInTheDocument();
    // The third figure is a closed list for review, not a tile, a column or a definition.
    const review = screen.getByText(`للمراجعة: ${BALANCE_DEFS.unclassified.plural}`);
    expect(review.closest("details")).not.toHaveAttribute("open");
    expect(within(review.closest("details")!).getByText(money(124000))).toBeInTheDocument();
    expect(screen.queryAllByText(BALANCE_DEFS.unclassified.plural)).toHaveLength(0);
    expect(container.textContent).not.toContain("المتبقي من العقود");
    // «مكتمل» and «مقفل مالياً» are two things: one closed, one completed and still open.
    expect(screen.getAllByText(finCloseLabel(true)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(finCloseLabel(false)).length).toBeGreaterThan(0);
    for (const h of screen.getAllByRole("columnheader"))
      expect(OLD_NAMES).not.toContain(h.textContent?.trim());
    // Budget differences of closed and cancelled projects, with their total.
    const diffs = screen.getByRole("heading", { name: BUDGET_DIFF_SECTION }).parentElement!;
    expect(within(diffs).getByText(money(-2000))).toBeInTheDocument();
    expect(within(diffs).getByText(money(4000))).toBeInTheDocument();
    expect(within(diffs).getByText(money(2000))).toBeInTheDocument();
    // Pending income: its own list and total, outside the obligations figure.
    const income = screen.getByRole("heading", { name: PENDING_INCOME_LABEL }).parentElement!;
    expect(within(income).getByText(/دفعة منتظرة/)).toBeInTheDocument();
    expect(within(income).getAllByText(money(7000)).length).toBeGreaterThan(0);
    expect(screen.getByText(money(3000 + 11500))).toBeInTheDocument();
    // A period is selected: the whole-life note and the period's own expenses are said.
    expect(screen.getByText(PERIOD_BASIS[2])).toBeInTheDocument();
    expect(screen.getAllByText(money(12000)).length).toBeGreaterThan(0);
  });

  it("without a period there is no whole-life note", async () => {
    await renderWithApp(
      <Dashboard
        data={{ ...report(), period: { from: "", to: "" } }}
        sort="profit"
        setSort={() => {}}
      />,
    );
    expect(screen.queryByText(PERIOD_BASIS[2])).toBeNull();
  });
});

describe("archive workbook rows", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("summary sheet: keys as before, the old «المتبقي» renamed, new columns at the end", () => {
    expect(SUMMARY_COLUMNS.map((c) => c.key)).toEqual([
      "number",
      "name",
      "client",
      "status",
      "gross",
      "vat",
      "spent",
      "profit",
      "margin",
      "remaining",
      "received",
      "owed",
      "execOpen",
      "budgetDiff",
      "closed",
    ]);
    const header = (key: string) => SUMMARY_COLUMNS.find((c) => c.key === key)?.header;
    expect(header("remaining")).toBe(BALANCE_DEFS.unclassified.label);
    expect(header("owed")).toBe(BALANCE_DEFS.owed.label);
    expect(header("execOpen")).toBe(BALANCE_DEFS.exec.label);
    expect(header("budgetDiff")).toBe(BUDGET_DIFF_LABEL);
    expect(header("closed")).toBe(FIN_CLOSE_LABEL);
    for (const c of SUMMARY_COLUMNS) expect(OLD_NAMES).not.toContain(c.header);
  });

  it("summary sheet: a row per project and a totals row that sums each money column", () => {
    expect(summaryRow(PROJECTS[1] as (typeof PROJECTS)[number])).toMatchObject({
      number: "PRJ-2",
      remaining: 1000,
      received: 50000,
      owed: 0,
      execOpen: 0,
      budgetDiff: -2000,
      closed: finCloseLabel(true),
    });
    expect(summaryTotals(PROJECTS)).toEqual({
      name: "الإجمالي",
      gross: 188000,
      vat: 18000,
      spent: 59000,
      profit: 16500,
      remaining: 124000,
      received: 95000,
      owed: 75000,
      execOpen: 30000,
      budgetDiff: 2000,
    });
  });

  /** A made-up project: 100,000 + 15% VAT, 30,000 received, expenses 25,000 and fees 10,000. */
  const fin = (): Pick<Finance, "received" | "summary"> => {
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
    ];
    return { received: 30_000, summary: summarize({ ctrl, entries, budget: [] }) };
  };

  it("the workbook itself carries these headers and rows", async () => {
    const f = fin();
    stubApi({
      "GET /api/projects/p2/finance": () => ({
        ok: true,
        ...f,
        ctrl: DEFAULT_CTRL,
        entries: [],
        budget: [],
        categories: [],
        receipts: [],
      }),
      "POST /api/exports": () => ({ ok: true }),
    });
    // The download is a Blob handed to a link: keep its bytes instead.
    let bytes: ArrayBuffer | undefined;
    class KeptBlob {
      constructor(parts: ArrayBuffer[]) {
        bytes = parts[0];
      }
    }
    vi.stubGlobal("Blob", KeptBlob);
    const url = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => {};
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await downloadArchive([PROJECTS[1] as (typeof PROJECTS)[number]]);
    } finally {
      URL.createObjectURL = url.create;
      URL.revokeObjectURL = url.revoke;
      click.mockRestore();
    }
    const { default: ExcelJS } = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as ArrayBuffer);
    const summary = wb.worksheets[0]!;
    const cells = (row: number) => (summary.getRow(row).values as unknown[]).slice(1);
    expect(cells(1)).toEqual(SUMMARY_COLUMNS.map((c) => c.header));
    expect(cells(2).slice(9)).toEqual([1000, 50000, 0, 0, -2000, finCloseLabel(true)]);
    const sheet = wb.worksheets[1]!;
    const names = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((r) => sheet.getCell(r, 1).value);
    expect(names).toEqual(
      projectHeadRows({ status: "completed", closed: true }, f).map((r) => r[0]),
    );
    // «المتبقي» is gone from the project sheet too: the same cell, under its real name.
    expect(sheet.getCell(8, 1).value).toBe(BALANCE_DEFS.unclassified.label);
    expect(sheet.getCell(8, 6).value).toBe(f.summary.remainingFromGross);
  });

  it("project sheet: the first five lines keep their place, then the balances by name", () => {
    const f = fin();
    const rows = projectHeadRows({ status: "active", closed: false }, f);
    expect(rows.map((r) => r[0])).toEqual([
      "قيمة العقد الكاملة",
      "الضريبة",
      "إجمالي المصروف",
      "صافي الربح",
      BALANCE_DEFS.unclassified.label,
      "منها مصروفات (من إجمالي المصروف)",
      "المستلم من العميل",
      BALANCE_DEFS.owed.label,
      BALANCE_DEFS.exec.label,
      FIN_CLOSE_LABEL,
    ]);
    const value = (label: string) => rows.find((r) => r[0] === label)?.[1];
    // «إجمالي المصروف» is every entry (35,000); its expense part is what the summary sheet shows.
    expect(value("إجمالي المصروف")).toBe(35_000);
    expect(value("منها مصروفات (من إجمالي المصروف)")).toBe(25_000);
    expect(value("المستلم من العميل")).toBe(30_000);
    expect(value(BALANCE_DEFS.owed.label)).toBe(85_000);
    expect(value(BALANCE_DEFS.exec.label)).toBe(f.summary.remainingExec);
    expect(value(BALANCE_DEFS.unclassified.label)).toBe(f.summary.remainingFromGross);
    expect(value(FIN_CLOSE_LABEL)).toBe(finCloseLabel(false));
  });

  it("project sheet: closed or cancelled, the execution balance is a difference, not a need", () => {
    const f = fin();
    const closed = projectHeadRows({ status: "completed", closed: true }, f);
    expect(closed.map((r) => r[0])).not.toContain(BALANCE_DEFS.exec.label);
    const diff = closed.find((r) => String(r[0]).startsWith(BUDGET_DIFF_LABEL));
    expect(diff?.[1]).toBe(f.summary.remainingExec);
    expect(closed.at(-1)).toEqual([FIN_CLOSE_LABEL, finCloseLabel(true)]);
    // Cancelled: nothing is claimed from the client, and the budget is a difference too.
    const cancelled = projectHeadRows({ status: "cancelled", closed: false }, f);
    expect(cancelled.find((r) => r[0] === BALANCE_DEFS.owed.label)?.[1]).toBe(0);
    expect(cancelled.some((r) => String(r[0]).startsWith(BUDGET_DIFF_LABEL))).toBe(true);
    expect(cancelled.at(-1)).toEqual([FIN_CLOSE_LABEL, finCloseLabel(false)]);
  });
});
