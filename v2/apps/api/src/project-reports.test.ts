import { orgs, productRequests, users } from "@buad/schema/db";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp, type Env } from "./app";
import { hashPassword } from "./auth/password";
import type { FileStore } from "./modules/assets";
import { testDb } from "./test-db";

function memoryStore() {
  const m = new Map<string, Uint8Array>();
  const store: FileStore & { size: () => number } = {
    put: async (k, v) => {
      m.set(k, new Uint8Array(v instanceof Uint8Array ? v : new Uint8Array(v)));
    },
    get: async (k) => {
      const v = m.get(k);
      return v
        ? {
            arrayBuffer: async () =>
              v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer,
          }
        : null;
    },
    delete: async (k) => {
      m.delete(k);
    },
    size: () => m.size,
  };
  return store;
}

const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
const ZIP = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

let ctx: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>;
let files: ReturnType<typeof memoryStore>;
let env: Env;
const cookie: Record<string, string> = {};
// biome-ignore lint/suspicious/noExplicitAny: test helper
type J = any;

const call = async (
  who: string,
  method: string,
  path: string,
  body?: unknown,
  raw?: Uint8Array,
) => {
  const r = await app.request(
    path,
    {
      method,
      headers: {
        "content-type": raw ? "application/octet-stream" : "application/json",
        cookie: cookie[who] ?? "",
      },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    },
    env,
  );
  const text = await r.text();
  let json: J = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: r.status, headers: r.headers, body: json };
};

const upload = (who: string, pid: string, q: Record<string, string>, bytes: Uint8Array) =>
  call(who, "POST", `/api/projects/${pid}/reports?${new URLSearchParams(q)}`, undefined, bytes);

beforeEach(async () => {
  ctx = testDb();
  files = memoryStore();
  env = {
    APP_VERSION: "t",
    JWT_SECRET: "test-secret-at-least-16-chars",
    FILES: files,
  } as unknown as Env;
  app = createApp({ getDb: () => ctx.db });
  await ctx.db.insert(orgs).values([
    { id: "o1", name: "بُعد" },
    { id: "o2", name: "أخرى" },
  ]);
  const pw = await hashPassword("password-123");
  await ctx.db.insert(users).values([
    { id: "second", orgId: "o1", email: "second@a.sa", role: "admin", passwordHash: pw },
    { id: "adm", orgId: "o1", email: "adm@a.sa", role: "admin", passwordHash: pw },
    { id: "m1", orgId: "o1", email: "m1@a.sa", role: "member", passwordHash: pw },
    { id: "x", orgId: "o2", email: "x@b.sa", role: "owner", passwordHash: pw },
    {
      id: "v1",
      orgId: "o1",
      email: "v1@a.sa",
      role: "member",
      roleKey: "viewer",
      passwordHash: pw,
    },
  ]);
  for (const [w, e] of [
    ["second", "second@a.sa"],
    ["adm", "adm@a.sa"],
    ["m1", "m1@a.sa"],
    ["x", "x@b.sa"],
    ["v1", "v1@a.sa"],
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

const newProject = async (name = "جمعية") => {
  const cl = (await call("adm", "POST", "/api/clients", { name })).body.id;
  return (
    await call("adm", "POST", "/api/projects", { clientId: cl, name: "م", expectedValue: 1000 })
  ).body.id as string;
};

describe("project reports", () => {
  it("locks signed originals, pins a project approval and requires independent review", async () => {
    const p = await newProject();
    const doc = (
      await call("adm", "POST", `/api/projects/${p}/documents`, {
        kind: "contract",
        template: "blank",
      })
    ).body.id;
    const q = {
      title: "عقد",
      kind: "signed",
      documentId: doc,
      documentVersion: "2",
      date: "2026-01-02",
      fileName: "signed.pdf",
    };
    const bytes = new TextEncoder().encode("%PDF-1.7\n%%EOF");
    expect((await upload("adm", p, q, bytes)).status).toBe(409);
    await call("adm", "POST", `/api/documents/${doc}/status`, { to: "approved", version: 1 });
    expect((await upload("adm", await newProject("شركة المستقبل"), q, bytes)).status).toBe(409);
    expect((await upload("adm", p, q, HTML)).status).toBe(415);
    const up = await upload("adm", p, q, bytes);
    expect(up.status).toBe(201);
    const base = `/api/projects/${p}/reports`;
    const file = base + "/" + up.body.id;
    const row = (await call("adm", "GET", base)).body.items[0];
    expect(row).toMatchObject({
      review: "pending",
      documentId: doc,
      approvalId: expect.any(String),
      digest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect((await call("adm", "DELETE", file)).status).toBe(409);
    expect((await call("x", "GET", file + "/file")).status).toBe(404);
    const verify = (who: string) => call(who, "POST", file + "/review", { decision: "verified" });
    expect((await verify("adm")).status).toBe(403);
    expect((await verify("second")).status).toBe(200);
    expect((await verify("second")).status).toBe(409);
    expect((await call("adm", "GET", base)).body.items[0]).toMatchObject({
      review: "verified",
      reviewedBy: "second",
    });
    expect((await call("adm", "GET", file + "/file")).status).toBe(200);
    expect(files.size()).toBe(1);
  });
  it("accepts external contract references and keeps rejected annexes immutable", async () => {
    const p = await newProject();
    const q = { kind: "annex", title: "ملحق", date: "2026-01-03", fileName: "a.pdf" };
    const bytes = new TextEncoder().encode("%PDF-1.7\n%%EOF");
    expect((await upload("adm", p, q, bytes)).status).toBe(400);
    const up = await upload("adm", p, { ...q, reference: "EXT-42" }, bytes);
    const path = `/api/projects/${p}/reports/${up.body.id}`;
    expect((await call("second", "POST", path + "/review", { decision: "rejected" })).status).toBe(
      200,
    );
    expect((await call("adm", "DELETE", path)).status).toBe(409);
    expect(files.size()).toBe(1);
  });
  it("uploads a PDF, lists it without storage details, and serves it as a download", async () => {
    const pid = await newProject();
    const up = await upload(
      "adm",
      pid,
      { title: "تقرير الشهر الأول", kind: "progress", date: "2026-03-01", fileName: "تقرير.pdf" },
      PDF,
    );
    expect(up.status).toBe(201);
    const list = await call("adm", "GET", `/api/projects/${pid}/reports`);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({
      title: "تقرير الشهر الأول",
      kind: "progress",
      reportDate: "2026-03-01",
      mime: "application/pdf",
      size: PDF.byteLength,
    });
    expect(list.body.items[0].r2Key).toBeUndefined();
    const got = await app.request(
      `/api/projects/${pid}/reports/${up.body.id}/file`,
      { headers: { cookie: cookie.adm ?? "" } },
      env,
    );
    expect(got.headers.get("content-type")).toBe("application/pdf");
    expect(got.headers.get("content-disposition")).toContain("attachment");
    expect(got.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PDF);
  });

  it("checks the bytes: Word/Excel need a ZIP and the right extension; web pages are refused", async () => {
    const pid = await newProject();
    expect((await upload("adm", pid, { title: "ت", fileName: "a.docx" }, ZIP)).status).toBe(201);
    expect((await upload("adm", pid, { title: "ت", fileName: "a.xlsx" }, ZIP)).status).toBe(201);
    expect((await upload("adm", pid, { title: "ت", fileName: "a.zip" }, ZIP)).status).toBe(415);
    expect((await upload("adm", pid, { title: "ت", fileName: "a.pdf" }, HTML)).status).toBe(415);
    expect(
      (await upload("adm", pid, { title: "ت", fileName: "a.pdf" }, new Uint8Array())).status,
    ).toBe(400);
    expect((await upload("adm", pid, { title: "", fileName: "a.pdf" }, PDF)).status).toBe(400);
  });

  it("refuses files over the limit", async () => {
    const pid = await newProject();
    const big = new Uint8Array(15 * 1024 * 1024 + 1);
    big.set(PDF);
    expect((await upload("adm", pid, { title: "كبير", fileName: "a.pdf" }, big)).status).toBe(413);
  });

  it("deletes the row and the stored file, and records both in the audit log", async () => {
    const pid = await newProject();
    const up = await upload("adm", pid, { title: "ت", fileName: "a.pdf" }, PDF);
    expect(files.size()).toBe(1);
    expect((await call("adm", "DELETE", `/api/projects/${pid}/reports/${up.body.id}`)).status).toBe(
      200,
    );
    expect(files.size()).toBe(0);
    expect((await call("adm", "GET", `/api/projects/${pid}/reports`)).body.items).toHaveLength(0);
    const log = await call("adm", "GET", "/api/audit");
    const actions = (log.body.items as { action: string }[]).map((i) => i.action);
    expect(actions).toEqual(expect.arrayContaining(["report_add", "report_remove"]));
    expect((await call("adm", "DELETE", `/api/projects/${pid}/reports/${up.body.id}`)).status).toBe(
      404,
    );
  });

  it("keeps other organisations out, and only people who may edit projects can upload", async () => {
    const pid = await newProject();
    const up = await upload("adm", pid, { title: "ت", fileName: "a.pdf" }, PDF);
    expect((await call("x", "GET", `/api/projects/${pid}/reports`)).status).toBe(404);
    expect((await upload("x", pid, { title: "ت", fileName: "a.pdf" }, PDF)).status).toBe(404);
    expect((await call("x", "GET", `/api/projects/${pid}/reports/${up.body.id}/file`)).status).toBe(
      404,
    );
    expect((await call("v1", "GET", `/api/projects/${pid}/reports`)).status).toBe(200);
    expect((await upload("v1", pid, { title: "ت", fileName: "a.pdf" }, PDF)).status).toBe(403);
  });

  it("shows where a project started from when the person may see sales", async () => {
    const pid = await newProject();
    expect((await call("adm", "GET", `/api/projects/${pid}`)).body.origin).toBeNull();
    await ctx.db.insert(productRequests).values({
      id: "req1",
      orgId: "o1",
      name: "جمعية البر",
      projectId: pid,
    });
    const r = await call("adm", "GET", `/api/projects/${pid}`);
    expect(r.body.origin.opportunity).toMatchObject({ id: "req1", name: "جمعية البر" });
  });
});
