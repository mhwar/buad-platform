import { BALANCE_DEFS, FIN_CLOSE_LABEL } from "@buad/domain";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { meUser, stubApi } from "../../test-utils";
import { ExecutionReport } from "./ExecutionReport";
import { PortfolioReport } from "./PortfolioReport";
import { ReportsPage } from "./ReportsPage";
import { REPORTS, visibleReports } from "./registry";

// The Excel builder is replaced so a test can read the columns a report hands it.
const exported = vi.hoisted(() => ({ table: vi.fn() }));
vi.mock("../../lib/export", async (original) => ({
  ...(await original<typeof import("../../lib/export")>()),
  exportTable: exported.table,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function open(path: string, at: string, Page: typeof PortfolioReport) {
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: at,
    validateSearch: (s: Record<string, unknown>) => s as Record<string, string>,
    component: Page,
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

describe("reports register", () => {
  it("has unique keys, a question each, and lists only what a role may open", () => {
    expect(new Set(REPORTS.map((r) => r.key)).size).toBe(REPORTS.length);
    for (const r of REPORTS) expect(r.question.length).toBeGreaterThan(10);
    const acc = visibleReports(meUser("finance-manager").perms).map((r) => r.key);
    expect(acc).toContain("finance-report");
    expect(acc).not.toContain("sales");
    const member = visibleReports(meUser("member").perms).map((r) => r.key);
    expect(member).toContain("portfolio");
    expect(member).not.toContain("finance-report");
  });
});

describe("reports page", () => {
  it("groups the reports by subject, carries the period into periodic ones, and keeps favourites", async () => {
    stubApi({ "GET /api/me": () => ({ ok: true, user: meUser("owner") }) });
    await open("/reports?preset=year&year=2026", "/reports", ReportsPage);
    const finance = within(await screen.findByRole("region", { name: "المالية" }));
    expect(finance.getByRole("link", { name: "التقرير المالي للجهة" })).toHaveAttribute(
      "href",
      "/finance/report?from=2026-01-01&to=2026-12-31",
    );
    const vat = screen.getByRole("link", { name: "إقرار ضريبة القيمة المضافة" });
    expect(vat.getAttribute("href")).toBe("/finance/vat/report?year=2026&q=1");
    await userEvent.click(screen.getByRole("button", { name: "إضافة محفظة المشاريع إلى المفضلة" }));
    const favs = within(screen.getByRole("region", { name: "المفضلة" }));
    expect(favs.getByRole("link", { name: "محفظة المشاريع" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("buad-report-favs") ?? "[]")).toEqual(["portfolio"]);
    await userEvent.type(screen.getByRole("searchbox"), "الضريبة");
    expect(screen.queryByRole("link", { name: "محفظة المشاريع" })).toBeNull();
  });
});

describe("portfolio report", () => {
  it("totals contracts and money in, and flags late projects", async () => {
    stubApi({
      "GET /api/me": () => ({ ok: true, user: meUser("owner") }),
      "GET /api/projects": () => ({
        ok: true,
        counts: {},
        items: [
          {
            id: "p1",
            number: "P1",
            name: "أ",
            status: "active",
            clientName: "ع",
            contractTotal: 10_000_000,
            received: 2_500_000,
            late: true,
            endDate: "2020-01-01",
            stagesTotal: 4,
            stagesDone: 2,
            nextDueDate: "2020-02-01",
            nextDueAmount: 100,
          },
          {
            id: "p2",
            number: "P2",
            name: "ب",
            status: "active",
            clientName: "ع",
            contractTotal: 5_000_000,
            received: 0,
            late: false,
            endDate: "",
            stagesTotal: 0,
            tasksOpen: 0,
            tasksDone: 0,
            nextDueDate: "",
          },
        ],
      }),
    });
    await open("/reports/portfolio", "/reports/portfolio", PortfolioReport);
    expect(
      await screen.findByText("المشاريع الجارية · 2 مشروع · مرتبة بالأقرب انتهاءً"),
    ).toBeInTheDocument();
    expect(screen.getByText("17%")).toBeInTheDocument(); // 25,000 of 150,000 collected
    expect(within(screen.getByRole("table")).getByText("50%")).toBeInTheDocument(); // stages 2/4
    expect(screen.getAllByText(/متأخر/).length).toBeGreaterThan(0);
    // The print sheet hides everything outside `print-root`: the table must be inside it.
    expect(screen.getByRole("table").closest(".print-root")).not.toBeNull();
    // The phone's cards say what the table's rows say, and close with the same totals.
    const cards = screen
      .getAllByRole("listitem")
      .filter((li) => li.closest("ul")?.className.includes("md:hidden"));
    expect(cards).toHaveLength(3);
    expect(cards[0]).toHaveTextContent(/قيمة العقد\u200f?100,000\s.*المحصّل\u200f?25,000\s/);
    expect(cards[2]).toHaveTextContent(
      /^الإجماليقيمة العقد\u200f?150,000\s.*المحصّل\u200f?25,000\s/,
    );
  });

  it("shows the financial close apart from the execution status, on screen and in Excel", async () => {
    const project = (o: object) => ({
      id: "p1",
      number: "P1",
      name: "أ",
      status: "completed",
      clientName: "ع",
      contractTotal: 10_000_000,
      received: 4_000_000,
      late: false,
      endDate: "",
      nextDueDate: "",
      ...o,
    });
    stubApi({
      "GET /api/me": () => ({ ok: true, user: meUser("owner") }),
      "GET /api/projects": () => ({
        ok: true,
        counts: {},
        // both are «مكتمل»; only the first is financially closed
        items: [
          project({ closedAt: 1_700_000_000 }),
          project({ id: "p2", number: "P2", name: "ب" }),
        ],
      }),
    });
    await open("/reports/portfolio", "/reports/portfolio", PortfolioReport);
    await screen.findByText("المشاريع الجارية · 2 مشروع · مرتبة بالأقرب انتهاءً");
    // Under the status, not a column of its own: the table still fits a laptop screen.
    expect(screen.queryByRole("columnheader", { name: FIN_CLOSE_LABEL })).toBeNull();
    const row = (name: string) =>
      within(within(screen.getByRole("table")).getByText(name).closest("tr") as HTMLElement);
    expect(row("أ").getByText("مقفل مالياً")).toBeInTheDocument();
    expect(row("ب").getByText("غير مقفل")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Excel/ }));
    const [, columns, rows] = exported.table.mock.calls.at(-1) as [
      string,
      { header: string; value: (p: unknown) => unknown }[],
      unknown[],
    ];
    const headers = columns.map((c) => c.header);
    // the sheet people already reuse keeps its columns in place; the new one is last
    expect(headers).toEqual([
      "رقم المشروع",
      "المشروع",
      "العميل",
      "الحالة",
      "الانتهاء",
      "متأخر",
      "التنفيذ",
      "قيمة العقد",
      "المحصّل",
      BALANCE_DEFS.owed.label,
      "الدفعة القادمة",
      FIN_CLOSE_LABEL,
    ]);
    expect(rows.map((r) => columns.at(-1)?.value(r))).toEqual(["مقفل مالياً", "غير مقفل"]);
    // 100,000 − 40,000: the number itself is computed as before
    expect(columns[9]?.value(rows[0])).toBe(60_000);
  });
});

describe("execution report", () => {
  it("shows totals and switches between people and projects", async () => {
    stubApi({
      "GET /api/me": () => ({ ok: true, user: meUser("owner") }),
      "GET /api/reports/execution": () => ({
        ok: true,
        period: { from: "2026-01-01", to: "2026-12-31" },
        totals: { open: 3, late: 1, done: 4, onTime: 3, minutes: 150 },
        people: [{ key: "u1", name: "نورة", open: 2, late: 1, done: 4, onTime: 3, minutes: 150 }],
        projects: [
          { key: "p1", name: "ملتقى", open: 3, late: 1, done: 4, onTime: 3, minutes: 150 },
        ],
      }),
    });
    await open(
      "/reports/execution?from=2026-01-01&to=2026-12-31",
      "/reports/execution",
      ExecutionReport,
    );
    const table = within(await screen.findByRole("table"));
    expect(await table.findByText("نورة")).toBeInTheDocument();
    expect(screen.getAllByText("75%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2.5 س").length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("tab", { name: "حسب المشاريع" }));
    await waitFor(() => expect(table.getByText("ملتقى")).toBeInTheDocument());
  });
});
