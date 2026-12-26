import { projectBalances } from "@buad/domain";
import { clients, projects } from "@buad/schema/db";
import { CATEGORY_LABELS } from "@buad/schema/finance";
import { zValidator } from "@hono/zod-validator";
import { and, asc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { requireAuth, requireRW, type Vars } from "../auth/middleware";
import type { Db } from "../auth/service";
import { inFinance } from "./common";
import { loadFinanceMany } from "./finance";
import { financeChecks } from "./finance-checks";
import { loadOrgProfile } from "./org";

/* ─────────────────────────────────────────────────────────────────────────────
 * «المالية»: the organisation's finance in one place (owner / admins).
 * Every number comes from each project's own finance (the same finCalc the project page
 * shows), so the dashboard and the project pages always agree.
 *  - a project belongs to the period by its date (`projectDate`: first receipt, else the
 *    contract, else the start), or because money came in from it during the period; its row
 *    then carries its figures for its whole life, not only what happened in the period
 *  - entries (monthly movement, categories, pending) and receipts belong to it by their own date
 *  - the three balances (`owed`, `execOpen`, `unclassified`) are separate columns with separate
 *    totals: see `projectBalances`. Each total is the sum of the rows listed, nothing else.
 * Amounts are riyals, rounded to the halala.
 * ──────────────────────────────────────────────────────────────────────────── */

type Env = { Bindings: { JWT_SECRET: string }; Variables: Vars };

const r2 = (n: number) => Math.round(n * 100) / 100;
const iso = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();
const periodQuery = z.object({
  from: iso,
  to: iso,
  client: z.string().max(64).optional(),
  status: z.string().max(20).optional(),
});
/** With no period everything counts; with one, an undated item cannot be placed in it. */
const inRange = (d: string, from?: string, to?: string) =>
  (!from && !to) || (!!d && (!from || d >= from) && (!to || d <= to));

/** Agreement items that the contract defines but finance has not registered yet. */
const AGREEMENT = [
  { cat: "exec", label: "أتعاب التنفيذ", key: "execAmt" },
  { cat: "mkt", label: "التسويق", key: "mkt" },
  { cat: "cashback", label: "كاش باك", key: "cb" },
  { cat: "cf", label: "رسوم إضافية", key: "cfAmt" },
] as const;

/**
 * A project's date in time: its first receipt from the client, else v1's received date, else
 * the contract, else the start, else its first entry. Never the date it was created or imported.
 */
export function projectDate(
  p: { payDate: string; startDate: string },
  fin: {
    ctrl: { contractDate: string };
    entries: { date: string }[];
    receipts?: { date: string }[];
  },
) {
  const first = (xs: { date: string }[] = []) =>
    xs
      .map((e) => e.date)
      .filter(Boolean)
      .sort()[0];
  return (
    first(fin.receipts) ||
    p.payDate ||
    fin.ctrl.contractDate ||
    p.startDate ||
    first(fin.entries) ||
    ""
  );
}

type ProjectRow = {
  id: string;
  number: string;
  name: string;
  clientId: string;
  clientName: string;
  status: string;
  date: string;
  hasFinance: boolean;
  gross: number;
  net: number;
  vat: number;
  profit: number;
  margin: number;
  spent: number;
  income: number;
  /** «غير المصنّف من العقد» (contract − every entry). Kept under its old name for older clients. */
  remaining: number;
  /** The same figure under its real name. */
  unclassified: number;
  /** Financially closed («إغلاق المشروع»): a state of its own, apart from `status`. */
  closed: boolean;
  /** Approved receipts: all so far, and those dated in the period. */
  received: number;
  receivedInPeriod: number;
  /** «المتبقي على العميل». */
  owed: number;
  /** «المتبقي للتنفيذ» as finCalc gives it; then either still open or a closed project's difference. */
  exec: number;
  execOpen: number;
  budgetDiff: number;
  pendingExpenses: number;
};

export async function financeOverview(
  db: Db,
  orgId: string,
  from?: string,
  to?: string,
  filter: { clientId?: string; status?: string } = {},
) {
  const rows = await db
    .select({ p: projects, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(and(eq(projects.orgId, orgId), inFinance()))
    .orderBy(asc(projects.number));

  const list: ProjectRow[] = [];
  const quality: {
    projectId: string;
    number: string;
    name: string;
    /** A contract value but nothing received yet: its period cannot be known. */
    missingReceipts: boolean;
    gross: number;
    entriesWithoutStatus: number;
  }[] = [];
  let received = 0;
  const months = new Map<string, { expense: number; income: number }>();
  const cats = new Map<string, number>();
  const pending: {
    projectId: string;
    projectName: string;
    date: string;
    description: string;
    type: string;
    amount: number;
  }[] = [];
  const unregistered: { projectId: string; projectName: string; item: string; amount: number }[] =
    [];

  const finOf = await loadFinanceMany(
    db,
    orgId,
    rows.map((r) => r.p),
  );
  for (const { p, clientName } of rows) {
    if (filter.clientId && p.clientId !== filter.clientId) continue;
    if (filter.status && p.status !== filter.status) continue;
    const fin = finOf.get(p.id);
    if (!fin) continue;
    const s = fin.summary;
    const hasFinance = fin.ctrl.version > 0 || fin.entries.length > 0;
    const date = projectDate(p, fin);
    const noStatus = fin.entries.filter((e) => e.status === "").length;
    const missingReceipts = s.grossTotal > 0 && !fin.receipts.length && p.status !== "cancelled";
    if (missingReceipts || noStatus)
      quality.push({
        projectId: p.id,
        number: p.number,
        name: p.name,
        missingReceipts,
        gross: r2(s.grossTotal),
        entriesWithoutStatus: noStatus,
      });
    // Money received from clients in the period, by the day it reached the bank.
    const receivedInPeriod = fin.receipts
      .filter((r) => r.approvedAt && inRange(r.date, from, to))
      .reduce((a, r) => a + r.amount / 100, 0);
    received += receivedInPeriod;

    // Entries by their own date (cancelled ones never count).
    for (const e of fin.entries) {
      if (e.status === "cancelled" || !inRange(e.date, from, to)) continue;
      const amount = e.amount / 100;
      const m = e.date.slice(0, 7);
      const cur = months.get(m) ?? { expense: 0, income: 0 };
      if (e.type === "expense") cur.expense += amount;
      else cur.income += amount;
      months.set(m, cur);
      if (e.type === "expense") {
        const label =
          CATEGORY_LABELS[e.cat] ??
          (e.cat.startsWith("bdg_")
            ? fin.budget.find((b) => `bdg_${b.id}` === e.cat)?.name || "بند ميزانية"
            : (fin.categories.find((c) => c.id === e.cat)?.label ?? "أخرى"));
        cats.set(label, (cats.get(label) ?? 0) + amount);
      }
      if (e.status === "pending")
        pending.push({
          projectId: p.id,
          projectName: p.name,
          date: e.date,
          description: e.description,
          type: e.type,
          amount: r2(amount),
        });
    }

    // In the period by its date, or because money came in from it during the period.
    const paidInPeriod = (from || to) && fin.receipts.some((r) => inRange(r.date, from, to));
    if (!inRange(date, from, to) && !paidInPeriod) continue;
    // Registered = a live entry: a cancelled one counts nowhere (as on the project's own page).
    const registered = new Set(
      fin.entries.filter((e) => e.status !== "cancelled").map((e) => e.cat),
    );
    const bal = projectBalances({
      status: p.status,
      closed: !!p.closedAt,
      received: fin.received,
      summary: s,
    });
    if (hasFinance)
      for (const a of AGREEMENT) {
        const amount = s[a.key];
        if (amount > 0 && !registered.has(a.cat))
          unregistered.push({
            projectId: p.id,
            projectName: p.name,
            item: a.label,
            amount: r2(amount),
          });
      }
    list.push({
      id: p.id,
      number: p.number,
      name: p.name,
      clientId: p.clientId,
      clientName,
      status: p.status,
      date,
      hasFinance,
      gross: r2(s.grossTotal),
      net: r2(s.contractNet),
      vat: r2(s.vatAmt),
      profit: r2(s.profit),
      margin: s.grossTotal ? r2((s.profit / s.grossTotal) * 100) : 0,
      spent: r2(s.totalSpent),
      income: r2(s.totalIncome),
      remaining: r2(s.remainingFromGross),
      unclassified: bal.unclassified,
      closed: !!p.closedAt,
      received: r2(fin.received),
      receivedInPeriod: r2(receivedInPeriod),
      owed: bal.owed,
      exec: bal.exec,
      execOpen: bal.execOpen,
      budgetDiff: bal.budgetDiff,
      pendingExpenses: bal.pendingExpenses,
    });
  }

  const sum = (
    k:
      | "gross"
      | "net"
      | "vat"
      | "profit"
      | "spent"
      | "income"
      | "remaining"
      | "owed"
      | "execOpen"
      | "budgetDiff",
  ) => r2(list.reduce((a, x) => a + x[k], 0));
  const monthly = [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({ month, expense: r2(v.expense), income: r2(v.income) }));
  // An obligation is money going out: a pending income entry is money expected in.
  const pendingOut = pending.filter((x) => x.type === "expense");
  const totals = {
    gross: sum("gross"),
    net: sum("net"),
    vat: sum("vat"),
    profit: sum("profit"),
    spent: sum("spent"),
    income: sum("income"),
    remaining: sum("remaining"),
    /** The three balances, each the sum of its own column in `projects`. Never added together. */
    owed: sum("owed"),
    execOpen: sum("execOpen"),
    unclassified: sum("remaining"),
    /** What closed and cancelled projects left of their execution budgets (a difference, not a need). */
    budgetDiff: sum("budgetDiff"),
    margin: 0,
    projects: list.length,
    closedProjects: list.filter((x) => x.closed).length,
    withoutFinance: list.filter((x) => !x.hasFinance).length,
    pending: r2(pendingOut.reduce((a, x) => a + x.amount, 0)),
    /** Pending income entries: expected in, so not an obligation. */
    pendingIncome: r2(
      pending.filter((x) => x.type !== "expense").reduce((a, x) => a + x.amount, 0),
    ),
    unregistered: r2(unregistered.reduce((a, x) => a + x.amount, 0)),
    received: r2(received),
    /** Entries dated in the period (what the monthly and category breakdowns add up to). */
    periodExpense: r2(monthly.reduce((a, m) => a + m.expense, 0)),
    periodIncome: r2(monthly.reduce((a, m) => a + m.income, 0)),
  };
  totals.margin = totals.gross ? r2((totals.profit / totals.gross) * 100) : 0;

  const byClient = new Map<
    string,
    { id: string; name: string; projects: number; gross: number; profit: number }
  >();
  for (const x of list) {
    const c = byClient.get(x.clientId) ?? {
      id: x.clientId,
      name: x.clientName,
      projects: 0,
      gross: 0,
      profit: 0,
    };
    c.projects += 1;
    c.gross = r2(c.gross + x.gross);
    c.profit = r2(c.profit + x.profit);
    byClient.set(x.clientId, c);
  }

  return {
    period: { from: from ?? "", to: to ?? "" },
    totals,
    projects: list,
    clients: [...byClient.values()].sort((a, b) => b.gross - a.gross),
    monthly,
    categories: [...cats.entries()]
      .map(([label, amount]) => ({ label, amount: r2(amount) }))
      .sort((a, b) => b.amount - a.amount),
    obligations: {
      // The list is what its total adds up: money going out. Income expected in is listed apart.
      pending: pendingOut.sort((a, b) => a.date.localeCompare(b.date)),
      pendingIncome: pending
        .filter((x) => x.type !== "expense")
        .sort((a, b) => a.date.localeCompare(b.date)),
      unregistered,
    },
    /** Data to complete so periods and statuses are right. */
    quality,
  };
}

export const financeOverviewApp = new Hono<Env>()
  .use(requireAuth)
  .use(requireRW("treasury.view", "treasury.edit"))
  .get("/checks", async (c) =>
    c.json({ ok: true, checks: await financeChecks(c.get("db"), c.get("user").orgId) }),
  )
  .get("/overview", zValidator("query", periodQuery), async (c) => {
    const { from, to, client, status } = c.req.valid("query");
    return c.json({
      ok: true,
      ...(await financeOverview(c.get("db"), c.get("user").orgId, from, to, {
        clientId: client,
        status,
      })),
    });
  })
  .get("/report", zValidator("query", periodQuery), async (c) => {
    const { from, to, client, status } = c.req.valid("query");
    const db = c.get("db");
    const orgId = c.get("user").orgId;
    const org = await loadOrgProfile(db, orgId);
    // Named here, so the report can say whose it is even when the client has no projects in it.
    const [named] = client
      ? await db
          .select({ name: clients.name })
          .from(clients)
          .where(and(eq(clients.orgId, orgId), eq(clients.id, client)))
      : [];
    return c.json({
      ok: true,
      ...(await financeOverview(db, orgId, from, to, { clientId: client, status })),
      filter: { clientName: client ? (named?.name ?? "—") : "", status: status ?? "" },
      org: { name: org.name, reg: org.reg, tax: org.tax, urls: org.urls },
      generatedAt: Math.floor(Date.now() / 1000),
    });
  });
