import { orgs, users } from "@buad/schema/db";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp, type Env } from "./app";
import { hashPassword } from "./auth/password";
import { testDb } from "./test-db";

const env = { APP_VERSION: "t", JWT_SECRET: "test-secret-at-least-16-chars" } as Env;
let ctx: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>;
const cookie: Record<string, string> = {};
type J = any;
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const r = await app.request(
    path,
    {
      method,
      headers: { "content-type": "application/json", cookie: cookie[who] ?? "" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );
  return { status: r.status, body: (await r.json()) as J };
};

beforeEach(async () => {
  ctx = testDb();
  app = createApp({ getDb: () => ctx.db });
  await ctx.db.insert(orgs).values([
    { id: "o1", name: "بُعد" },
    { id: "o2", name: "أخرى" },
  ]);
  const pw = await hashPassword("password-123");
  await ctx.db.insert(users).values([
    { id: "adm", orgId: "o1", email: "adm@a.sa", role: "admin", passwordHash: pw },
    { id: "m1", orgId: "o1", email: "m1@a.sa", role: "member", passwordHash: pw },
    { id: "x", orgId: "o2", email: "x@b.sa", role: "owner", passwordHash: pw },
  ]);
  for (const [w, e] of [
    ["adm", "adm@a.sa"],
    ["m1", "m1@a.sa"],
    ["x", "x@b.sa"],
  ]) {
    const r = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: e, password: "password-123" }),
      },
      env,
    );
    cookie[w as string] = (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  }
});

const P = "/api/products";
const REQ = "/api/product-requests";
const mkClient = async (name: string) =>
  (await call("adm", "POST", "/api/clients", { name })).body.id as string;

describe("«تجهيز العقد» on an opportunity", () => {
  it("starts from the organisation's defaults, saves what was typed, and keeps other organisations out", async () => {
    const cl = await mkClient("جمعية النور");
    const id = (await call("adm", "POST", REQ, { clientId: cl })).body.id;
    const g = (await call("adm", "GET", `${REQ}/${id}/contract`)).body;
    expect(g).toMatchObject({ converted: false, saved: false, canFees: true });
    expect(g.values).toMatchObject({ vatPct: 15, vatIncluded: false, execV: 10, type: "other" });
    expect(
      (await call("adm", "PUT", `${REQ}/${id}/contract`, { contractNo: "C-9", execV: 12 })).status,
    ).toBe(200);
    const after = (await call("adm", "GET", `${REQ}/${id}/contract`)).body;
    expect(after.saved).toBe(true);
    expect(after.values).toMatchObject({ contractNo: "C-9", execV: 12, vatPct: 15 });
    expect(
      (await call("adm", "PUT", `${REQ}/${id}/contract`, { execType: "pct", execV: 150 })).status,
    ).toBe(400);
    expect((await call("x", "GET", `${REQ}/${id}/contract`)).status).toBe(404);
    expect((await call("x", "PUT", `${REQ}/${id}/contract`, { contractNo: "z" })).status).toBe(404);
  });

  it("goes to the project when the accepted offer is converted: value, VAT, fees, place and dates", async () => {
    const cl = await mkClient("جمعية النور");
    const id = (await call("adm", "POST", REQ, { clientId: cl })).body.id;
    await call("adm", "PUT", `${REQ}/${id}/contract`, {
      contractNo: "C-1",
      contractDate: "2026-02-01",
      vatIncluded: true,
      vatPct: 15,
      execV: 12,
      execType: "pct",
      execBase: "net",
      mktV: 500,
      mktType: "fixed",
      mktInternal: true,
      type: "training",
      location: "الرياض",
      startDate: "2026-03-01",
      endDate: "2026-04-01",
    });
    const q = (
      await call("adm", "POST", "/api/quotes", {
        requestId: id,
        title: "عرض",
        items: [{ label: "بند", qty: 1, unit: 1000 }],
      })
    ).body;
    await call("adm", "POST", `/api/quotes/${q.id}/status`, { to: "sent" });
    await call("adm", "POST", `/api/quotes/${q.id}/status`, { to: "accepted" });
    const conv = (await call("adm", "POST", `/api/quotes/${q.id}/convert`, { schedule: "none" }))
      .body;
    const p = (await call("adm", "GET", `/api/projects/${conv.projectId}`)).body.project;
    expect(p).toMatchObject({
      type: "training",
      location: "الرياض",
      startDate: "2026-03-01",
      endDate: "2026-04-01",
    });
    const f = (await call("adm", "GET", `/api/projects/${conv.projectId}/finance`)).body;
    expect(f.ctrl).toMatchObject({
      contractNo: "C-1",
      contractDate: "2026-02-01",
      vatIncluded: true,
      execV: 12,
      execBase: "net",
      mktV: 500,
      mktType: "fixed",
      mktInternal: true,
      contractValue: 115000,
    });
    // once converted, the preparation is closed
    expect(
      (await call("adm", "PUT", `${REQ}/${id}/contract`, { contractNo: "C-2" })).body.error,
    ).toBe("already_converted");
  });

  it("changes nothing for an opportunity without preparation, and copies the service's steps as stages", async () => {
    const prod = (await call("adm", "POST", `${P}/from-blueprint/patient-transport`)).body
      .id as string;
    const cl = await mkClient("جمعية البر");
    const id = (await call("adm", "POST", REQ, { clientId: cl, productId: prod })).body.id;
    const q = (
      await call("adm", "POST", "/api/quotes", {
        requestId: id,
        productId: prod,
        title: "عرض",
        items: [{ label: "بند", qty: 1, unit: 1000 }],
      })
    ).body;
    await call("adm", "POST", `/api/quotes/${q.id}/status`, { to: "sent" });
    await call("adm", "POST", `/api/quotes/${q.id}/status`, { to: "accepted" });
    const conv = (await call("adm", "POST", `/api/quotes/${q.id}/convert`, { schedule: "none" }))
      .body;
    const p = (await call("adm", "GET", `/api/projects/${conv.projectId}`)).body.project;
    expect(p).toMatchObject({ type: "other", location: "" });
    const ex = (await call("adm", "GET", `/api/tasks/projects/${conv.projectId}`)).body;
    expect(ex.stages.length).toBeGreaterThan(0);
    expect(ex.stages[0].source).toBe("product");
  });
});
