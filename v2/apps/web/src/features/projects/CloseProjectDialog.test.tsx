import { BALANCE_DEFS, BUDGET_DIFF_LABEL } from "@buad/domain";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithApp, stubApi } from "../../test-utils";
import { CloseProjectDialog, ReopenProjectDialog } from "./CloseProjectDialog";

afterEach(() => vi.unstubAllGlobals());

/** A made-up close check: 115,000 contract, 100,000 received, execution budget overspent. */
const check = (figures: object = {}, warnings: object[] = []) => ({
  ok: true,
  closed: null,
  figures: {
    gross: 115_000,
    received: 100_000,
    remaining: 15_000,
    expenses: 96_000,
    profit: 11_500,
    realized: 10_000,
    distributed: 0,
    undistributed: 10_000,
    unapproved: 0,
    available: 103_500,
    opExpenses: 104_500,
    remainingExec: -1_000,
    pendingExpenses: 2_500,
    pendingIncome: 0,
    ...figures,
  },
  instalments: { count: 0, amount: 0 },
  vat: { outputVat: 0, inputVat: 0, net: 0, reserved: 0, invoices: 0, source: "receipts" },
  warnings,
});

const open = () =>
  renderWithApp(
    <CloseProjectDialog projectId="p1" projectName="مشروع تجريبي" onClose={() => {}} />,
  );

describe("CloseProjectDialog", () => {
  it("shows the execution budget apart from what the client owes, and what closing does to it", async () => {
    stubApi({ "GET /api/projects/p1/close": () => check() });
    await open();
    const exec = within(await screen.findByRole("region", { name: "ميزانية التنفيذ" }));
    expect(exec.getByText("المتاح للتنفيذ").closest("li")).toHaveTextContent(/103,500/);
    expect(exec.getByText("المصروفات المسجّلة على التنفيذ").closest("li")).toHaveTextContent(
      /104,500/,
    );
    // overspent: the balance is negative and stays so; it is information, the close is not blocked
    expect(exec.getByText(BALANCE_DEFS.exec.label).closest("li")).toHaveTextContent(/1,000/);
    expect(exec.getByText(new RegExp(`«${BUDGET_DIFF_LABEL}»`))).toHaveTextContent(
      /صُرف أكثر من ميزانية التنفيذ/,
    );
    expect(exec.getByText("مصروفات معلّقة (غير مدفوعة)").closest("li")).toHaveTextContent(/2,500/);
    expect(exec.queryByText(/دخل معلّق/)).toBeNull(); // zero: not shown
    // the collection balance is its own row, under its own name
    const final = within(screen.getByRole("region", { name: "الأرقام النهائية" }));
    expect(final.getByText(BALANCE_DEFS.owed.label).closest("li")).toHaveTextContent(/15,000/);
    expect(screen.getByRole("button", { name: /إغلاق المشروع/ })).toBeEnabled();
  });

  it("an older server without the execution figures shows no section instead of zeros", async () => {
    stubApi({
      "GET /api/projects/p1/close": () =>
        check({ available: undefined, opExpenses: undefined, remainingExec: undefined }),
    });
    await open();
    await screen.findByRole("region", { name: "الأرقام النهائية" });
    expect(screen.queryByRole("region", { name: "ميزانية التنفيذ" })).toBeNull();
  });

  it("renders the text of a warning whose code it does not know", async () => {
    stubApi({
      "GET /api/projects/p1/close": () =>
        check({}, [
          {
            code: "unregistered_items",
            text: "بنود في الاتفاقية لم تُسجَّل في مالية المشروع: أتعاب التنفيذ.",
            count: 1,
          },
        ]),
    });
    await open();
    expect(await screen.findByRole("region", { name: "قبل الإغلاق" })).toHaveTextContent(
      "بنود في الاتفاقية لم تُسجَّل في مالية المشروع: أتعاب التنفيذ. (1)",
    );
  });

  it("closes without a note (the note stays optional)", async () => {
    const calls = stubApi({
      "GET /api/projects/p1/close": () => check(),
      "POST /api/projects/p1/close": () => ({ ok: true }),
    });
    await open();
    await userEvent.click(await screen.findByRole("button", { name: /إغلاق المشروع/ }));
    expect(await screen.findByText(/أُغلق المشروع وقُفلت قيوده/)).toBeInTheDocument();
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({
      note: "",
      finalValue: null,
      cancelInstalments: false,
    });
  });
});

describe("ReopenProjectDialog", () => {
  it("refreshes everything the close refreshed", async () => {
    stubApi({ "POST /api/projects/p1/close/reopen": () => ({ ok: true }) });
    const { qc } = await renderWithApp(<ReopenProjectDialog projectId="p1" onClose={() => {}} />);
    const invalidated = vi.spyOn(qc, "invalidateQueries");
    await userEvent.type(screen.getByLabelText("سبب إعادة الفتح"), "تصحيح قيد");
    await userEvent.click(screen.getByRole("button", { name: "إعادة الفتح" }));
    await waitFor(() => expect(invalidated).toHaveBeenCalled());
    expect(invalidated.mock.calls.map((c) => (c[0]?.queryKey as string[])[0]).sort()).toEqual(
      [
        "attention",
        "company-finance",
        "finance",
        "finance-overview",
        "project",
        "project-close",
        "projects",
        "receivables",
      ].sort(),
    );
  });
});
