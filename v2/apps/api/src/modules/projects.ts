import { fromRiyals, realizedProfit } from "@buad/domain";
import { listQuery, projectInput, projectPatch } from "@buad/schema/clients";
import {
  clients,
  distributionProjects,
  distributions,
  financeEntries,
  legacyMap,
  productRequests,
  products,
  projectFinance,
  projects,
  quotes,
} from "@buad/schema/db";
import { DEFAULT_CTRL } from "@buad/schema/finance";
import { zValidator } from "@hono/zod-validator";
import { and, asc, count, desc, eq, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { z } from "zod";
import { requireAuth, requirePerm, requireRW, type Vars } from "../auth/middleware";
import type { AuthUser, Db } from "../auth/service";
import { atomic, contractTotalSql, likeTerm, logoUrlSql, newId, nowSec } from "./common";
import { loadFinanceMany } from "./finance";
import { resolveServiceLink } from "./service-link";
import { nextCode, savedProjectDefaults } from "./settings";

type Env = { Bindings: { JWT_SECRET: string }; Variables: Vars };

/**
 * Which projects a person sees, by the scope of their role:
 * «all» everything; «team» (v1's rule) their own, team-visible and ownerless projects;
 * «mine» only their own. Being added to a project's members always shows it.
 */
export function visibleProjects(me: Pick<AuthUser, "id" | "scopes">): {
  where: SQL | undefined;
  sqlFor: (alias: string) => SQL;
} {
  const scope = me.scopes.projects ?? "team";
  if (scope === "all") return { where: undefined, sqlFor: () => sql`1 = 1` };
  const member = (id: SQL) =>
    sql`EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = ${id} AND pm.user_id = ${me.id})`;
  if (scope === "mine")
    return {
      where: or(eq(projects.ownerId, me.id), member(sql`${projects.id}`)),
      sqlFor: (a) => sql`(${sql.raw(a)}.owner_id = ${me.id} OR ${member(sql.raw(`${a}.id`))})`,
    };
  return {
    where: or(
      eq(projects.ownerId, me.id),
      eq(projects.visibility, "team"),
      eq(projects.ownerId, ""),
      member(sql`${projects.id}`),
    ),
    sqlFor: (a) =>
      sql`(${sql.raw(a)}.owner_id = ${me.id} OR ${sql.raw(a)}.visibility = 'team' OR ${sql.raw(a)}.owner_id = '' OR ${member(sql.raw(`${a}.id`))})`,
  };
}

export async function loadVisible(db: Db, me: AuthUser, id: string) {
  const [row] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.orgId, me.orgId), visibleProjects(me).where))
    .limit(1);
  return row ?? null;
}

export async function liveClient(db: Db, orgId: string, clientId: string) {
  const [row] = await db
    .select({ id: clients.id, archivedAt: clients.archivedAt })
    .from(clients)
    .where(and(eq(clients.id, clientId), eq(clients.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

/** Which kinds of money records a project holds (entries, receipts, invoices, instalments). */
async function financeRecords(db: Db, projectId: string) {
  const n = async (table: string) =>
    Number(
      (
        (await db.get(
          sql`SELECT COUNT(*) AS n FROM ${sql.raw(table)} WHERE project_id = ${projectId}`,
        )) as { n: number } | undefined
      )?.n ?? 0,
    );
  const kinds = [
    ["entries", "finance_entries"],
    ["receipts", "project_receipts"],
    ["invoices", "sales_invoices"],
    ["instalments", "payment_schedule"],
  ] as const;
  const held: string[] = [];
  for (const [k, t] of kinds) if (await n(t)) held.push(k);
  return held;
}

/**
 * A draft project that was moved back to sales, brought back when its opportunity is converted:
 * unarchived, with the agreed client, name, value and service. Returns null when it is gone, no
 * longer a draft, or already restored, and the caller then creates a project as usual.
 */
export async function restoreDraftProject(
  db: Db,
  me: { id: string; orgId: string },
  draftId: string,
  set: {
    clientId: string;
    name: string;
    expectedValue: number;
    /** The agreed price in halalas, before and after VAT: the contract value follows it (unless locked). */
    agreedNet?: number;
    agreedTotal?: number;
    productId?: string;
    packageId?: string;
    packageName?: string;
  },
) {
  if (!draftId) return null;
  const [p] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, draftId), eq(projects.orgId, me.orgId)))
    .limit(1);
  if (!p || p.status !== "draft" || !p.archivedAt) return null;
  if (set.agreedNet !== undefined && set.agreedTotal !== undefined) {
    const [fin] = await db
      .select()
      .from(projectFinance)
      .where(eq(projectFinance.projectId, p.id))
      .limit(1);
    if (fin && !fin.cvLocked) {
      const value = fin.vatIncluded ? set.agreedTotal : set.agreedNet;
      if (value !== fin.contractValue)
        await db
          .update(projectFinance)
          .set({
            contractValue: value,
            version: fin.version + 1,
            updatedBy: me.id,
            updatedAt: nowSec(),
          })
          .where(eq(projectFinance.projectId, p.id));
    }
  }
  await db
    .update(projects)
    .set({
      archivedAt: null,
      archivedWith: "",
      clientId: set.clientId,
      name: set.name || p.name,
      expectedValue: fromRiyals(set.expectedValue),
      ...(set.productId
        ? {
            productId: set.productId,
            packageId: set.packageId ?? "",
            packageName: set.packageName ?? "",
          }
        : {}),
      updatedBy: me.id,
      updatedAt: nowSec(),
    })
    .where(eq(projects.id, p.id));
  return { id: p.id, number: p.number };
}

/** Inserts a project for a client the caller has already checked. */
export async function insertProject(
  db: Db,
  me: { id: string; orgId: string },
  v: z.output<typeof projectInput>,
  link: { productId: string; packageId: string; packageName: string } = {
    productId: "",
    packageId: "",
    packageName: "",
  },
) {
  const number = await nextCode(db, me.orgId, "project");
  const id = newId("prj");
  const t = nowSec();
  const defaults = await savedProjectDefaults(db, me.orgId);
  const insert = db.insert(projects).values({
    id,
    orgId: me.orgId,
    clientId: v.clientId,
    number,
    name: v.name,
    type: v.type,
    status: v.status,
    ownerId: me.id,
    visibility: v.visibility,
    location: v.location,
    startDate: v.startDate,
    endDate: v.endDate,
    payDate: v.payDate,
    expectedValue: fromRiyals(v.expectedValue),
    notes: v.notes,
    productId: link.productId,
    packageId: link.packageId,
    packageName: link.packageName,
    external: v.external,
    createdBy: me.id,
    createdAt: t,
    updatedBy: me.id,
    updatedAt: t,
  });
  // The organisation's contract defaults («الإعدادات ← المالية») apply from the project's start.
  // Without them nothing is written: the project reads the built-in defaults as before.
  if (!defaults) await insert;
  else
    await atomic(db, [
      insert,
      db.insert(projectFinance).values({
        ...DEFAULT_CTRL,
        ...defaults,
        opCats: "[]",
        contractValue: fromRiyals(v.expectedValue),
        projectId: id,
        orgId: me.orgId,
        version: 1,
        createdBy: me.id,
        createdAt: t,
        updatedBy: me.id,
        updatedAt: t,
      }),
    ]);
  return { id, number };
}

export const projectsApp = new Hono<Env>()
  .use(requireAuth)
  .use(requireRW("projects.view", "projects.edit"))

  .get("/", zValidator("query", listQuery), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const q = c.req.valid("query");
    const live = q.archived === "1" ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt);
    const search = q.q
      ? or(
          sql`${projects.name} LIKE ${likeTerm(q.q)} ESCAPE '\\'`,
          sql`${projects.number} LIKE ${likeTerm(q.q)} ESCAPE '\\'`,
          sql`${clients.name} LIKE ${likeTerm(q.q)} ESCAPE '\\'`,
        )
      : undefined;
    const base = and(
      eq(projects.orgId, me.orgId),
      live,
      visibleProjects(me).where,
      q.clientId ? eq(projects.clientId, q.clientId) : undefined,
      q.product ? eq(projects.productId, q.product === "none" ? "" : q.product) : undefined,
      q.type ? eq(projects.type, q.type as never) : undefined,
      q.external ? eq(projects.external, q.external === "1") : undefined,
      search,
    );
    const contractTotal = sql<number>`${contractTotalSql("projects")}`;
    const today = new Date().toISOString().slice(0, 10);
    // Health at a glance, worked out per row: money in, work done, what is due next, and lateness.
    const received = sql<number>`COALESCE((SELECT SUM(r.amount_halalas) FROM project_receipts r
      WHERE r.project_id = ${projects.id} AND r.approved_at IS NOT NULL), 0)`;
    const nextDue = sql<string>`COALESCE((SELECT MIN(s.due_date) FROM payment_schedule s
      WHERE s.project_id = ${projects.id} AND s.status = 'pending'), '')`;
    const late = sql`(${projects.status} = 'active' AND ${projects.endDate} <> '' AND ${projects.endDate} < ${today})`;
    const order =
      q.sort === "name"
        ? [asc(projects.name)]
        : q.sort === "value"
          ? [desc(contractTotal), asc(projects.name)]
          : q.sort === "deadline"
            ? [
                asc(
                  sql`CASE WHEN ${projects.status} = 'active' AND ${projects.endDate} <> '' THEN 0 ELSE 1 END`,
                ),
                asc(projects.endDate),
                asc(projects.name),
              ]
            : [desc(projects.createdAt), desc(projects.number)];
    const flag =
      q.flag === "late"
        ? late
        : q.flag === "due"
          ? sql`${nextDue} <> '' AND ${nextDue} < ${today}`
          : undefined;
    const items = await db
      .select({
        id: projects.id,
        number: projects.number,
        name: projects.name,
        type: projects.type,
        status: projects.status,
        visibility: projects.visibility,
        location: projects.location,
        startDate: projects.startDate,
        endDate: projects.endDate,
        expectedValue: projects.expectedValue,
        /** Contract total incl. VAT (halalas): finance settings if present, else expected value + 15%. */
        contractTotal,
        archivedAt: projects.archivedAt,
        closedAt: projects.closedAt,
        external: projects.external,
        clientId: projects.clientId,
        clientName: clients.name,
        clientLogoUrl: sql<string>`${logoUrlSql("clients")}`,
        clientCode: clients.code,
        productId: projects.productId,
        packageId: projects.packageId,
        packageName: projects.packageName,
        productName: sql<string>`COALESCE(${products.name}, '')`,
        /** True when the value is the expected value + 15% (no contract recorded yet). */
        estimated: sql<boolean>`NOT EXISTS (SELECT 1 FROM project_finance f WHERE f.project_id = ${projects.id})`,
        received,
        stagesTotal: sql<number>`(SELECT COUNT(*) FROM project_stages g WHERE g.project_id = ${projects.id})`,
        stagesDone: sql<number>`(SELECT COUNT(*) FROM project_stages g WHERE g.project_id = ${projects.id} AND g.status = 'done')`,
        tasksOpen: sql<number>`(SELECT COUNT(*) FROM tasks t WHERE t.project_id = ${projects.id} AND t.status <> 'done')`,
        tasksDone: sql<number>`(SELECT COUNT(*) FROM tasks t WHERE t.project_id = ${projects.id} AND t.status = 'done')`,
        tasksOverdue: sql<number>`(SELECT COUNT(*) FROM tasks t WHERE t.project_id = ${projects.id} AND t.status <> 'done' AND t.due_date <> '' AND t.due_date < ${today})`,
        nextDueDate: nextDue,
        nextDueAmount: sql<number>`COALESCE((SELECT s.amount_halalas FROM payment_schedule s
          WHERE s.project_id = ${projects.id} AND s.status = 'pending' ORDER BY s.due_date LIMIT 1), 0)`,
        late: sql<boolean>`${late}`,
      })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .leftJoin(products, eq(products.id, projects.productId))
      .where(and(base, q.status ? eq(projects.status, q.status as never) : undefined, flag))
      .orderBy(...order)
      .limit(1000);
    const byStatus = await db
      .select({ status: projects.status, n: count() })
      .from(projects)
      .innerJoin(clients, eq(clients.id, projects.clientId))
      .where(base)
      .groupBy(projects.status);
    // Money in and money due are finance figures: only for those who may see project finance.
    const money = me.perms.includes("finance.view");
    // «موزّع بالكامل»: closed, and all it realized has gone out in approved distributions.
    const closed = items.filter((p) => p.closedAt);
    const done = new Set<string>();
    if (money && closed.length) {
      const fins = await loadFinanceMany(db, me.orgId, closed);
      const paid = await db
        .select({ projectId: distributionProjects.projectId, amount: distributionProjects.amount })
        .from(distributionProjects)
        .innerJoin(distributions, eq(distributions.id, distributionProjects.distributionId))
        .where(and(eq(distributions.orgId, me.orgId), eq(distributions.status, "completed")));
      for (const p of closed) {
        const fin = fins.get(p.id);
        if (!fin) continue;
        const realized = realizedProfit(fin.summary.profit, fin.summary.grossTotal, fin.received);
        const out =
          paid.filter((x) => x.projectId === p.id).reduce((a, x) => a + x.amount, 0) / 100;
        if (realized > 0 && realized - out <= 0.5) done.add(p.id);
      }
    }
    return c.json({
      ok: true,
      items: items.map((p) => ({
        ...p,
        fullyDistributed: done.has(p.id),
        estimated: !!p.estimated,
        late: !!p.late,
        received: money ? Number(p.received) : null,
        nextDueAmount: money ? Number(p.nextDueAmount) : null,
        nextDueDate: money ? p.nextDueDate : "",
      })),
      counts: Object.fromEntries(byStatus.map((r) => [r.status, r.n])) as Record<string, number>,
    });
  })

  .post("/", zValidator("json", projectInput), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const v = c.req.valid("json");
    const client = await liveClient(db, me.orgId, v.clientId);
    if (!client) return c.json({ ok: false, error: "client_not_found" }, 404);
    if (client.archivedAt) return c.json({ ok: false, error: "client_archived" }, 409);
    const link = await resolveServiceLink(db, me.orgId, v.productId, v.packageId);
    if (!link.ok)
      return c.json(
        { ok: false, error: link.error },
        link.error === "package_without_product" ? 400 : 404,
      );
    const { id, number } = await insertProject(db, me, v, link);
    return c.json({ ok: true, id, number }, 201);
  })

  .get("/:id", async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const project = await loadVisible(db, me, c.req.param("id"));
    if (!project) return c.json({ ok: false, error: "not_found" }, 404);
    const [client] = await db
      .select({
        id: clients.id,
        code: clients.code,
        name: clients.name,
        type: clients.type,
        archivedAt: clients.archivedAt,
        logoUrl: sql<string>`${logoUrlSql("clients")}`,
      })
      .from(clients)
      .where(eq(clients.id, project.clientId))
      .limit(1);
    const [fin] = await db
      .select({ v: projectFinance.version })
      .from(projectFinance)
      .where(eq(projectFinance.projectId, project.id))
      .limit(1);
    const [imported] = await db
      .select({ id: legacyMap.newId })
      .from(legacyMap)
      .where(and(eq(legacyMap.kind, "finance"), eq(legacyMap.legacyId, project.id)))
      .limit(1);
    const [svc] = project.productId
      ? await db
          .select({ name: products.name })
          .from(products)
          .where(and(eq(products.id, project.productId), eq(products.orgId, me.orgId)))
          .limit(1)
      : [];
    // «بدأ كفرصة»: the opportunity this project came from, for people who may see sales.
    const [from] = me.perms.includes("sales.view")
      ? await db
          .select({
            id: productRequests.id,
            name: productRequests.name,
            createdAt: productRequests.createdAt,
          })
          .from(productRequests)
          .where(
            and(eq(productRequests.projectId, project.id), eq(productRequests.orgId, me.orgId)),
          )
          .limit(1)
      : [];
    const [quote] = from
      ? await db
          .select({ id: quotes.id, number: quotes.number })
          .from(quotes)
          .where(
            and(
              eq(quotes.orgId, me.orgId),
              or(eq(quotes.projectId, project.id), eq(quotes.requestId, from.id)),
            ),
          )
          .orderBy(desc(quotes.createdAt))
          .limit(1)
      : [];
    return c.json({
      ok: true,
      origin: from ? { opportunity: from, quote: quote ?? null } : null,
      project,
      service: project.productId
        ? {
            productId: project.productId,
            productName: svc?.name ?? "",
            packageId: project.packageId,
            packageName: project.packageName,
          }
        : null,
      client: client ?? null,
      financeExists: !!fin,
      financeImported: !!imported,
    });
  })

  .patch("/:id", zValidator("json", projectPatch), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const current = await loadVisible(db, me, c.req.param("id"));
    if (!current) return c.json({ ok: false, error: "not_found" }, 404);
    const v = c.req.valid("json");
    if (
      v.visibility !== undefined &&
      v.visibility !== current.visibility &&
      current.ownerId !== me.id &&
      me.scopes.projects !== "all"
    ) {
      return c.json({ ok: false, error: "forbidden" }, 403);
    }
    if (v.clientId !== undefined && v.clientId !== current.clientId) {
      const client = await liveClient(db, me.orgId, v.clientId);
      if (!client) return c.json({ ok: false, error: "client_not_found" }, 404);
      if (client.archivedAt) return c.json({ ok: false, error: "client_archived" }, 409);
    }
    const start = v.startDate ?? current.startDate;
    const end = v.endDate ?? current.endDate;
    if (start && end && end < start) return c.json({ ok: false, error: "end_before_start" }, 400);
    // Between internal and external only with no money records: an external project's books
    // are its own, so moving them would silently add to or take from the company's figures.
    if (v.external !== undefined && v.external !== current.external) {
      const held = await financeRecords(db, current.id);
      if (held.length) return c.json({ ok: false, error: "has_finance_records", held }, 409);
    }
    const { expectedValue, productId, packageId, ...rest } = v;
    // Changing the service without naming a package clears the old package.
    let link: { productId: string; packageId: string; packageName: string } | undefined;
    if (productId !== undefined || packageId !== undefined) {
      const nextProduct = productId ?? current.productId;
      const nextPackage =
        packageId ??
        (productId !== undefined && productId !== current.productId ? "" : current.packageId);
      const r = await resolveServiceLink(db, me.orgId, nextProduct, nextPackage);
      if (!r.ok)
        return c.json(
          { ok: false, error: r.error },
          r.error === "package_without_product" ? 400 : 404,
        );
      link = r;
    }
    await db
      .update(projects)
      .set({
        ...rest,
        ...(link
          ? { productId: link.productId, packageId: link.packageId, packageName: link.packageName }
          : {}),
        ...(expectedValue !== undefined ? { expectedValue: fromRiyals(expectedValue) } : {}),
        updatedBy: me.id,
        updatedAt: nowSec(),
      })
      .where(eq(projects.id, current.id));
    return c.json({ ok: true });
  })

  // «نقل إلى المبيعات»: a draft project whose deal is not agreed yet goes back to the pipeline as an
  // opportunity for its client, at its expected value and service. The project is archived with its
  // documents and tasks and comes back (the same number) when the opportunity's offer is converted.
  // Only a draft with no money recorded, by someone who may sell.
  .post("/:id/to-sales", requirePerm("sales.edit"), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const p = await loadVisible(db, me, c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    if (p.status !== "draft" || p.external || p.archivedAt || p.closedAt)
      return c.json({ ok: false, error: "not_draft" }, 409);
    // Settled money keeps a project where it is. Pending entries and the contract terms are still a
    // proposal, so they travel as the terms under negotiation (and stay on the project).
    const held = (await financeRecords(db, p.id)).filter((k) => k !== "entries");
    const entries = await db
      .select()
      .from(financeEntries)
      .where(eq(financeEntries.projectId, p.id))
      .orderBy(asc(financeEntries.date));
    if (held.length || entries.some((e) => e.status === "paid"))
      return c.json({ ok: false, error: "has_finance_records" }, 409);
    const [fin] = await db
      .select()
      .from(projectFinance)
      .where(eq(projectFinance.projectId, p.id))
      .limit(1);
    const [client] = await db
      .select()
      .from(clients)
      .where(and(eq(clients.id, p.clientId), eq(clients.orgId, me.orgId)))
      .limit(1);
    if (!client) return c.json({ ok: false, error: "client_not_found" }, 404);
    if (client.archivedAt) return c.json({ ok: false, error: "client_archived" }, 409);
    const [prod] = p.productId
      ? await db
          .select({ name: products.name })
          .from(products)
          .where(and(eq(products.id, p.productId), eq(products.orgId, me.orgId)))
          .limit(1)
      : [];
    const t = nowSec();
    const id = newId("req");
    // The negotiated price is before VAT, as an offer is: the contract value when it was set (taken
    // back out of the VAT when it included it), otherwise the project's expected value.
    const vatPct = fin?.vatPct ?? 15;
    const gross = fin?.contractValue || p.expectedValue;
    const net =
      fin?.vatIncluded && fin.contractValue ? Math.round(gross / (1 + vatPct / 100)) : gross;
    const sar = (h: number) => `${(h / 100).toLocaleString("en")} ر.س`;
    const terms = [
      fin?.contractValue
        ? `قيمة العقد ${sar(fin.contractValue)} ${fin.vatIncluded ? `شاملة الضريبة ${vatPct}%` : "قبل الضريبة"}`
        : "",
      fin && fin.execV
        ? `أتعاب التنفيذ ${fin.execType === "pct" ? `${fin.execV}%` : sar(fin.execV * 100)}`
        : "",
      ...entries.map(
        (e) =>
          `${e.type === "income" ? "دخل" : "مصروف"}: ${e.description} ${sar(e.amount)}${e.status === "pending" ? " (معلّق)" : ""}`,
      ),
    ].filter(Boolean);
    const quoteId = newId("qte");
    const quoteNumber = net > 0 ? await nextCode(db, me.orgId, "quote") : "";
    await atomic(db, [
      ...(net > 0
        ? [
            db.insert(quotes).values({
              id: quoteId,
              orgId: me.orgId,
              number: quoteNumber,
              requestId: id,
              clientId: client.id,
              productId: p.productId,
              packageId: p.packageId,
              recipient: "",
              entity: client.name,
              title: p.name,
              items: JSON.stringify([{ label: p.name, qty: 1, unitHalalas: net }]),
              discountHalalas: 0,
              vatPct,
              validUntil: "",
              terms: "",
              createdBy: me.id,
            }),
          ]
        : []),
      db.insert(productRequests).values({
        id,
        orgId: me.orgId,
        productId: p.productId,
        productName: prod?.name ?? "",
        packageId: p.packageId,
        source: "manual",
        status: "contacted",
        name: client.name,
        entity: client.name,
        phone: client.phone,
        email: client.email,
        message: p.name,
        notes: [
          `نُقل من المشروع ${p.number}${quoteNumber ? `، وعرض السعر ${quoteNumber} مسودة بقيمته` : ""}`,
          terms.length
            ? `ما كان مسجلاً في المشروع (للتفاوض):\n${terms.map((x) => `• ${x}`).join("\n")}`
            : "",
          p.notes,
        ]
          .filter(Boolean)
          .join("\n"),
        clientId: client.id,
        ownerId: me.id,
        followUpAt: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
        valueHalalas: net,
        stageChangedAt: t,
        draftProjectId: p.id,
        updatedBy: me.id,
      }),
      db
        .update(projects)
        .set({ archivedAt: t, archivedWith: "", updatedBy: me.id, updatedAt: t })
        .where(eq(projects.id, p.id)),
    ]);
    c.set("auditChanges", [
      { field: "archived", label: "الأرشفة", before: "ظاهر", after: "نُقل إلى المبيعات" },
    ]);
    return c.json({ ok: true, id, quoteId: net > 0 ? quoteId : "" }, 201);
  })

  .post("/:id/archive", requirePerm("projects.archive"), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const p = await loadVisible(db, me, c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    if (!p.archivedAt) {
      const t = nowSec();
      await db
        .update(projects)
        .set({ archivedAt: t, archivedWith: "", updatedBy: me.id, updatedAt: t })
        .where(eq(projects.id, p.id));
    }
    return c.json({ ok: true });
  })

  .post("/:id/restore", requirePerm("projects.archive"), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const p = await loadVisible(db, me, c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    const client = await liveClient(db, me.orgId, p.clientId);
    if (client?.archivedAt) return c.json({ ok: false, error: "client_archived" }, 409);
    await db
      .update(projects)
      .set({ archivedAt: null, archivedWith: "", updatedBy: me.id, updatedAt: nowSec() })
      .where(eq(projects.id, p.id));
    return c.json({ ok: true });
  })

  .delete("/:id", requirePerm("projects.delete"), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const p = await loadVisible(db, me, c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    try {
      await db.delete(projects).where(eq(projects.id, p.id));
    } catch (err) {
      // Finance, documents or tasks still point at it: archive it instead (keeps the history).
      if (
        /FOREIGN KEY/i.test(
          String((err as Error)?.message ?? err) +
            String((err as { cause?: unknown })?.cause ?? ""),
        )
      )
        return c.json({ ok: false, error: "has_records" }, 409);
      throw err;
    }
    return c.json({ ok: true });
  });
