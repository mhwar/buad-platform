import { BALANCE_DEFS } from "@buad/domain";
import { orgs, users } from "@buad/schema/db";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp, type Env } from "./app";
import { hashPassword } from "./auth/password";
import { testDb } from "./test-db";

/* The three balances, the financial close and the reports, end to end through the API.
 * Every project here is made up (no real names or figures from production); the amounts are
 * chosen so each definition gives a number of its own. */

const env = { APP_VERSION: "t", JWT_SECRET: "test-secret-at-least-16-chars" } as Env;
let ctx: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>;
let cookie = "";
// biome-ignore lint/suspicious/noExplicitAny: test helper
type J = any;
const call = async (method: string, path: string, body?: unknown) => {
  const r = await app.request(
    path,
    {
      method,
      headers: { "content-type": "application/json", cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );
  return { status: r.status, body: (await r.json()) as J };
};
let clientA = "";
let clientB = "";

beforeEach(async () => {
  ctx = testDb();
  app = createApp({ getDb: () => ctx.db });
  await ctx.db.insert(orgs).values({ id: "o1", name: "منشأة تجريبية" });
  await ctx.db.insert(users).values({
    id: "own",
    orgId: "o1",
    email: "own@a.sa",
    role: "owner",
    passwordHash: await hashPassword("password-123"),
  });
  const r = await app.request(
    "/api/auth/login",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "own@a.sa", password: "password-123" }),
    },
    env,
  );
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  clientA = (await call("POST", "/api/clients", { name: "جهة أ" })).body.id;
  clientB = (await call("POST", "/api/clients", { name: "جهة ب" })).body.id;
});

const F = (id: string) => `/api/projects/${id}/finance`;
const project = async (name: string, clientId: string, extra: J = {}) =>
  (
    await call("POST", "/api/projects", {
      clientId,
      name,
      status: "active",
      startDate: "2026-01-10",
      ...extra,
    })
  ).body.id as string;
const contract = (id: string, value: number, extra: J = {}) =>
  call("PATCH", `${F(id)}/ctrl`, { version: 0, contractValue: value, ...extra });
const receipt = (id: string, amount: number, date = "2026-02-01") =>
  call("POST", `${F(id)}/receipts`, { date, amount, note: "" });
const entry = (id: string, extra: J) =>
  call("POST", `${F(id)}/entries`, {
    description: "قيد",
    type: "expense",
    cat: "salary",
    amount: 0,
    date: "2026-02-10",
    status: "paid",
    ...extra,
  });
const overview = async (q = "") => (await call("GET", `/api/finance/overview${q}`)).body;
const row = (o: J, id: string) => o.projects.find((p: J) => p.id === id);
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * «ثلاثة أرصدة»: contract 200,000 + VAT = 230,000; fee 10% = 20,000 → 210,000 for execution.
 * Received 150,000; 145,500 operating; the fee and 22,500 of charges registered.
 */
const threeApart = async () => {
  const id = await project("مشروع الأرصدة الثلاثة", clientA);
  await contract(id, 200000, { execBase: "net" });
  await receipt(id, 150000);
  await entry(id, { cat: "salary", amount: 100000 });
  await entry(id, { cat: "materials", amount: 45500 });
  await entry(id, { type: "income", cat: "exec", amount: 20000 });
  await entry(id, { cat: "cf", amount: 22500 });
  return id;
};

describe("الأرصدة الثلاثة", () => {
  it("are three separate figures on the project, the overview and the statement", async () => {
    const id = await threeApart();
    const fin = (await call("GET", F(id))).body;
    const s = fin.summary;
    expect(r2(s.grossTotal - fin.received)).toBe(80000); // المتبقي على العميل
    expect(r2(s.remainingExec)).toBe(42000); // المتبقي للتنفيذ
    expect(r2(s.remainingFromGross)).toBe(42000); // لم يُسجَّل له قيد بعد

    const o = await overview();
    expect(row(o, id)).toMatchObject({
      owed: 80000,
      exec: 42000,
      execOpen: 42000,
      budgetDiff: 0,
      unclassified: 42000,
      remaining: 42000, // the old field name: the same unclassified figure, never a collection balance
      received: 150000,
      closed: false,
    });
    expect(o.totals).toMatchObject({ owed: 80000, execOpen: 42000, unclassified: 42000 });
    // The totals are not each other's sum.
    expect(o.totals.owed).not.toBe(o.totals.execOpen + o.totals.unclassified);

    const st = (await call("GET", `/api/clients/${clientA}/statement`)).body;
    expect(st.items[0]).toMatchObject({ owed: 80000, remaining: 42000, received: 150000 });
    const close = (await call("GET", `/api/projects/${id}/close`)).body.figures;
    expect(close).toMatchObject({
      remaining: 80000,
      unclassified: 42000,
      available: 210000,
      opExpenses: 168000,
      remainingExec: 42000,
    });
  });

  it("each total is the sum of the rows listed under it", async () => {
    const a = await threeApart();
    const b = await project("مشروع ثانٍ", clientB);
    await contract(b, 50000);
    await receipt(b, 20000, "2026-03-05");
    await entry(b, { cat: "logistics", amount: 12000, date: "2026-03-08" });
    const o = await overview();
    expect(o.projects.map((p: J) => p.id).sort()).toEqual([a, b].sort());
    for (const k of ["owed", "execOpen", "budgetDiff", "gross", "profit", "spent"] as const)
      expect(o.totals[k]).toBe(r2(o.projects.reduce((s: number, p: J) => s + p[k], 0)));
    expect(o.totals.unclassified).toBe(
      r2(o.projects.reduce((s: number, p: J) => s + p.unclassified, 0)),
    );
    expect(o.totals.received).toBe(
      r2(o.projects.reduce((s: number, p: J) => s + p.receivedInPeriod, 0)),
    );
    // The client summary adds up to the same projects.
    expect(r2(o.clients.reduce((s: number, c: J) => s + c.gross, 0))).toBe(o.totals.gross);
    expect(o.clients.reduce((s: number, c: J) => s + c.projects, 0)).toBe(o.totals.projects);
    // The statement of each client agrees with its rows in the overview.
    for (const cid of [clientA, clientB]) {
      const st = (await call("GET", `/api/clients/${cid}/statement`)).body;
      const rows = o.projects.filter((p: J) => p.clientId === cid);
      expect(st.totals.owed).toBe(r2(rows.reduce((s: number, p: J) => s + p.owed, 0)));
      expect(st.totals.gross).toBe(r2(rows.reduce((s: number, p: J) => s + p.gross, 0)));
    }
  });

  it("in a period, received and the monthly breakdown still add up to their rows", async () => {
    const a = await threeApart(); // receipt 2026-02-01
    const b = await project("مشروع الربع الثاني", clientB, { startDate: "2026-04-02" });
    await contract(b, 50000);
    await receipt(b, 20000, "2026-04-05");
    await entry(b, { cat: "logistics", amount: 12000, date: "2026-04-08" });
    const q1 = await overview("?from=2026-01-01&to=2026-03-31");
    expect(q1.projects.map((p: J) => p.id)).toEqual([a]);
    expect(q1.totals.received).toBe(150000);
    expect(row(q1, a).receivedInPeriod).toBe(150000);
    expect(q1.totals.periodExpense).toBe(
      r2(q1.monthly.reduce((s: number, m: J) => s + m.expense, 0)),
    );
    expect(q1.totals.periodExpense).toBe(168000); // the three expense entries dated in Q1
    const q2 = await overview("?from=2026-04-01&to=2026-06-30");
    expect(q2.totals.received).toBe(20000);
    expect(q2.totals.received).toBe(
      r2(q2.projects.reduce((s: number, p: J) => s + p.receivedInPeriod, 0)),
    );
    expect(q2.totals.periodExpense).toBe(12000);
  });

  it("collection complete, execution budget still open", async () => {
    const id = await project("مشروع محصَّل بالكامل", clientA);
    await contract(id, 100000);
    await receipt(id, 115000);
    await entry(id, { cat: "salary", amount: 60000 });
    const p = row(await overview(), id);
    expect(p).toMatchObject({ owed: 0, exec: 43500, execOpen: 43500, budgetDiff: 0 });
  });
});

describe("الإقفال المالي غير اكتمال التنفيذ", () => {
  /** Contract 100,000 + VAT = 115,000, fully collected; 3,600 of the execution budget unspent. */
  const finished = async () => {
    const id = await project("مشروع منتهٍ", clientA);
    await contract(id, 100000, { execBase: "net" });
    await receipt(id, 115000);
    await entry(id, { cat: "salary", amount: 101400 });
    await entry(id, { type: "income", cat: "exec", amount: 10000 });
    return id;
  };

  it("«مكتمل» alone is not closed: the budget is still open", async () => {
    const id = await finished();
    await call("PATCH", `/api/projects/${id}`, { status: "completed" });
    const p = row(await overview(), id);
    expect(p).toMatchObject({ status: "completed", closed: false, execOpen: 3600, budgetDiff: 0 });
  });

  it("a closed project needs nothing more; its difference stays visible, nothing stored changes", async () => {
    const id = await finished();
    const before = (await call("GET", F(id))).body;
    const check = (await call("GET", `/api/projects/${id}/close`)).body;
    expect(check.figures).toMatchObject({
      remaining: 0,
      available: 105000,
      opExpenses: 101400,
      remainingExec: 3600,
      pendingExpenses: 0,
    });
    // A difference is shown as a figure, not raised as a warning on every close.
    expect(check.warnings.map((w: J) => w.code)).not.toContain("budget_difference");

    expect(
      (await call("POST", `/api/projects/${id}/close`, { note: "أُقفل بعد المراجعة" })).status,
    ).toBe(200);
    const o = await overview();
    expect(row(o, id)).toMatchObject({
      status: "completed",
      closed: true,
      owed: 0,
      exec: 3600,
      execOpen: 0, // nothing more needed for execution
      budgetDiff: 3600, // the historic difference stays
    });
    expect(o.totals).toMatchObject({ execOpen: 0, budgetDiff: 3600, closedProjects: 1 });
    const company = (await call("GET", "/api/finance/company/overview")).body;
    expect(company.bankMinimum).toBe(0);

    // Closing changed no figure of the project itself.
    const after = (await call("GET", F(id))).body;
    expect(after.summary).toEqual(before.summary);
    expect(after.received).toBe(before.received);
    expect(after.entries.length).toBe(before.entries.length);
  });

  it("logs the note and the status change; reopening needs a reason and keeps the old note", async () => {
    const id = await finished();
    await call("POST", `/api/projects/${id}/close`, { note: "أُقفل بعد المراجعة" });
    expect((await call("POST", `/api/projects/${id}/close/reopen`, {})).status).toBe(400);
    expect(
      (await call("POST", `/api/projects/${id}/close/reopen`, { reason: "قيد متأخر" })).status,
    ).toBe(200);
    expect(row(await overview(), id)).toMatchObject({ closed: false, execOpen: 3600 });
    const log = (await call("GET", "/api/audit?entity=project")).body;
    const items: J[] = log.items ?? log;
    const text = JSON.stringify(items);
    expect(text).toContain("أُقفل بعد المراجعة");
    expect(text).toContain("حالة التنفيذ");
    expect(text).toContain("قيد متأخر");
    expect(text).toContain("ملاحظة الإغلاق السابقة");
  });

  it("locks every money record of a closed project, instalments included", async () => {
    const id = await project("مشروع بدفعات", clientA);
    await contract(id, 10000);
    await receipt(id, 5000);
    const line = (
      await call("POST", `/api/receivables/projects/${id}`, {
        label: "الدفعة الثانية",
        dueDate: "2026-06-01",
        amount: 6500,
      })
    ).body.id;
    const vatEntry = (await entry(id, { cat: "vat", amount: 300 })).body;
    const inv = await call("POST", "/api/finance/vat/invoices", {
      projectId: id,
      date: "2026-02-02",
      amount: 5000,
    });
    expect(inv.status).toBe(201);
    const other = await project("مشروع مفتوح", clientA);
    await contract(other, 10000);

    await call("POST", `/api/projects/${id}/close`, { note: "" });
    expect(
      (
        await call("POST", `/api/receivables/projects/${id}`, {
          label: "دفعة جديدة",
          dueDate: "2026-07-01",
          amount: 100,
        })
      ).status,
    ).toBe(409);
    expect(
      (await call("PATCH", `/api/receivables/${line}`, { dueDate: "2026-09-01" })).status,
    ).toBe(409);
    expect((await call("DELETE", `/api/receivables/${line}`)).status).toBe(409);
    // An invoice of the closed project cannot be edited by naming an open project.
    expect(
      (
        await call("PATCH", `/api/finance/vat/invoices/${inv.body.id}`, {
          projectId: other,
          date: "2026-02-02",
          amount: 1,
        })
      ).status,
    ).toBe(409);
    // Nor can one of its entries be cancelled through the VAT page.
    const entryId = vatEntry.id ?? vatEntry.entry?.id;
    expect(
      (
        await call("POST", "/api/finance/vat/convert-entry", {
          projectId: id,
          entryId,
          periodKey: "2026-Q1",
        })
      ).status,
    ).toBe(409);
    // Reopened (with a reason), the instalment can be edited again.
    await call("POST", `/api/projects/${id}/close/reopen`, { reason: "تعديل موعد الدفعة" });
    expect(
      (await call("PATCH", `/api/receivables/${line}`, { dueDate: "2026-09-01" })).status,
    ).toBe(200);
  });
});

describe("ما يدخل التقرير الداخلي", () => {
  it("leaves external projects out of every balance, and names archived ones that hold money", async () => {
    const id = await threeApart();
    const before = await overview();
    const ext = await project("مشروع خارجي", clientB, { external: true });
    await contract(ext, 80000);
    await receipt(ext, 30000);
    await entry(ext, { cat: "salary", amount: 9000 });
    const after = await overview();
    expect(after.totals).toEqual(before.totals);
    expect(after.projects.map((p: J) => p.id)).toEqual([id]);
    expect(after.clients).toEqual(before.clients);

    // Archiving takes a project out of the totals: it is then listed for a person to look at.
    const old = await project("مشروع مؤرشف", clientB);
    await contract(old, 10000);
    await receipt(old, 4000);
    expect((await overview()).totals.gross).toBe(r2(before.totals.gross + 11500));
    expect((await call("POST", `/api/projects/${old}/archive`)).status).toBe(200);
    expect((await overview()).totals).toEqual(before.totals);
    const checks = (await call("GET", "/api/finance/checks")).body.checks;
    const archived = checks.find((c: J) => c.key === "archived_with_money");
    expect(archived.rows).toHaveLength(1);
    expect(archived.rows[0].label).toContain("مشروع مؤرشف");
    // An archived project with no money is not noise on that list.
    const empty = await project("مشروع مؤرشف فارغ", clientB);
    await call("POST", `/api/projects/${empty}/archive`);
    const again = (await call("GET", "/api/finance/checks")).body.checks;
    expect(again.find((c: J) => c.key === "archived_with_money").rows).toHaveLength(1);
  });
});

describe("حالات الأطراف", () => {
  it("a refund lowers what was received and gives the amount back to the client's balance", async () => {
    const id = await project("مشروع باسترداد", clientA);
    await contract(id, 10000); // 11,500 with VAT
    await receipt(id, 5000);
    await receipt(id, -1000, "2026-02-20");
    const p = row(await overview(), id);
    expect(p).toMatchObject({ received: 4000, owed: 7500 });
    const st = (await call("GET", `/api/clients/${clientA}/statement`)).body;
    expect(st.items[0]).toMatchObject({ received: 4000, owed: 7500 });
  });

  it("partial payments add up; an overspend stays negative and is never clamped", async () => {
    const id = await project("مشروع متجاوز", clientA);
    await contract(id, 10000);
    await receipt(id, 3000);
    await receipt(id, 2500, "2026-03-01");
    await entry(id, { cat: "salary", amount: 12000 });
    const p = row(await overview(), id);
    expect(p).toMatchObject({ received: 5500, owed: 6000, exec: -1650, execOpen: -1650 });
    expect(p.unclassified).toBe(-500);
  });

  it("a zero or missing contract gives zeros, not NaN", async () => {
    const id = await project("مشروع بلا عقد", clientA);
    const o = await overview();
    const p = row(o, id);
    expect(p).toMatchObject({ gross: 0, owed: 0, exec: 0, unclassified: 0, margin: 0 });
    expect(JSON.stringify(o)).not.toContain('null,"margin"');
    for (const v of Object.values(o.totals)) expect(Number.isFinite(v)).toBe(true);
  });

  it("a cancelled project is not owed and needs nothing for execution", async () => {
    const id = await project("مشروع ملغى", clientA);
    await contract(id, 10000);
    await receipt(id, 5000);
    await call("POST", `/api/projects/${id}/close/cancel`, { reason: "أوقف العميل العمل" });
    const p = row(await overview(), id);
    expect(p).toMatchObject({ status: "cancelled", owed: 0, execOpen: 0, received: 5000 });
    expect(p.budgetDiff).toBe(p.exec);
  });

  it("obligations count money going out only, and a cancelled agreement entry is not registered", async () => {
    const id = await project("مشروع بالتزامات", clientA);
    await contract(id, 10000);
    await entry(id, { cat: "materials", amount: 700, status: "pending" });
    await entry(id, { type: "income", cat: "other", amount: 400, status: "pending" });
    const fee = (await entry(id, { type: "income", cat: "exec", amount: 1000 })).body;
    let o = await overview();
    expect(o.totals.pending).toBe(700);
    expect(o.totals.pendingIncome).toBe(400);
    // The list adds up to its total; income expected in is listed apart.
    expect(o.obligations.pending.map((x: J) => x.amount)).toEqual([700]);
    expect(o.obligations.pendingIncome.map((x: J) => x.amount)).toEqual([400]);
    expect(o.obligations.unregistered.map((u: J) => u.item)).not.toContain("أتعاب التنفيذ");
    // Cancel the fee entry: the agreement item is unregistered again, as on the project page.
    const feeId = fee.id ?? fee.entry?.id;
    expect((await call("PATCH", `${F(id)}/entries/${feeId}`, { status: "cancelled" })).status).toBe(
      200,
    );
    o = await overview();
    expect(o.obligations.unregistered.map((u: J) => u.item)).toContain("أتعاب التنفيذ");
    const s = (await call("GET", F(id))).body.summary;
    expect(s.missingItems).toContain("أتعاب التنفيذ");
  });

  it("the names of the three balances are the shared ones", () => {
    expect(BALANCE_DEFS.owed.label).toBe("المتبقي على العميل");
    expect(BALANCE_DEFS.exec.label).toBe("المتبقي للتنفيذ");
    expect(BALANCE_DEFS.unclassified.label).toBe("لم يُسجَّل له قيد بعد");
  });
});
