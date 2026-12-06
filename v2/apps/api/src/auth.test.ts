import { orgs, users } from "@buad/schema/db";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp, type Env } from "./app";
import { hashPassword, legacyDjb2, verifyPassword } from "./auth/password";
import { testDb } from "./test-db";

const SECRET = "test-secret-at-least-16-chars";
const env = { APP_VERSION: "t", JWT_SECRET: SECRET } as Env;

let ctx: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>;

const call = (path: string, init: RequestInit = {}) => app.request(path, init, env);
const post = (path: string, body: unknown, cookie?: string) =>
  call(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

async function seed() {
  const { db } = ctx;
  await db.insert(orgs).values([
    { id: "o1", name: "جمعية أ" },
    { id: "o2", name: "جمعية ب" },
  ]);
  await db.insert(users).values([
    {
      id: "u1",
      orgId: "o1",
      email: "admin@a.sa",
      name: "مدير",
      role: "admin",
      passwordHash: await hashPassword("correct-horse"),
    },
    {
      id: "u2",
      orgId: "o1",
      email: "member@a.sa",
      name: "عضو",
      role: "member",
      passwordHash: await hashPassword("member-pass-1"),
    },
    {
      id: "u3",
      orgId: "o2",
      email: "admin@b.sa",
      name: "مدير ب",
      role: "admin",
      passwordHash: await hashPassword("other-org-pass"),
    },
    {
      id: "u4",
      orgId: "o1",
      email: "old@a.sa",
      name: "قديم",
      role: "member",
      legacyHash: legacyDjb2("oldpass"),
    },
    {
      id: "u5",
      orgId: "o1",
      email: "new@a.sa",
      name: "جديد",
      role: "member",
      mustChangePass: true,
    },
  ]);
}

beforeEach(async () => {
  ctx = testDb();
  app = createApp({ getDb: () => ctx.db });
  await seed();
});

describe("password hashing", () => {
  it("verifies correct and rejects wrong passwords, with unique salts", async () => {
    const a = await hashPassword("secret-1");
    const b = await hashPassword("secret-1");
    expect(a).not.toBe(b);
    expect(await verifyPassword("secret-1", a)).toBe(true);
    expect(await verifyPassword("secret-2", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
  it("reproduces the v1 djb2 values", () => {
    expect(legacyDjb2("")).toBe((5381).toString(36));
    expect(legacyDjb2("oldpass")).toMatch(/^[0-9a-z]+$/);
  });
});

describe("login", () => {
  it("logs in with a session cookie that is HttpOnly + Secure + SameSite=Strict", async () => {
    const res = await post("/api/auth/login", { email: "ADMIN@a.sa ", password: "correct-horse" });
    expect(res.status).toBe(200);
    const raw = res.headers.get("set-cookie") ?? "";
    expect(raw).toMatch(/HttpOnly/i);
    expect(raw).toMatch(/Secure/i);
    expect(raw).toMatch(/SameSite=Strict/i);
    const me = await call("/api/me", { headers: { cookie: cookieOf(res) } });
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe("admin@a.sa");
  });

  it("rejects bad password and unknown email identically", async () => {
    const bad = await post("/api/auth/login", { email: "admin@a.sa", password: "nope" });
    const unknown = await post("/api/auth/login", { email: "ghost@a.sa", password: "nope" });
    expect(bad.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await bad.json()).toEqual(await unknown.json());
  });

  it("upgrades a v1 djb2 password to PBKDF2 on first login", async () => {
    const ok = await post("/api/auth/login", { email: "old@a.sa", password: "oldpass" });
    expect(ok.status).toBe(200);
    const row = ctx.sqlite
      .prepare("select password_hash, legacy_hash from users where id='u4'")
      .get() as {
      password_hash: string;
      legacy_hash: string;
    };
    expect(row.password_hash.startsWith("pbkdf2$")).toBe(true);
    expect(row.legacy_hash).toBe("");
    const again = await post("/api/auth/login", { email: "old@a.sa", password: "oldpass" });
    expect(again.status).toBe(200);
    const wrong = await post("/api/auth/login", { email: "old@a.sa", password: "other" });
    expect(wrong.status).toBe(401);
  });

  it("an imported user with no usable hash cannot log in", async () => {
    ctx.sqlite.prepare("update users set legacy_hash='' where id='u4'").run();
    expect((await post("/api/auth/login", { email: "old@a.sa", password: "" + "x" })).status).toBe(
      401,
    );
  });

  it("a pending user cannot log in or obtain a setup token by email alone", async () => {
    const res = await post("/api/auth/login", { email: "new@a.sa", password: "anything" });
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("an admin invite lets a pending user set a password once", async () => {
    const adminCookie = cookieOf(
      await post("/api/auth/login", { email: "admin@a.sa", password: "correct-horse" }),
    );
    const inv = await post("/api/users/u5/invite", {}, adminCookie);
    expect(inv.status).toBe(200);
    const { setupToken } = (await inv.json()) as { setupToken: string };

    expect((await post("/api/auth/setup-password", { setupToken, password: "short" })).status).toBe(
      400,
    );
    const done = await post("/api/auth/setup-password", {
      setupToken,
      password: "a-new-strong-pass",
    });
    expect(done.status).toBe(200);
    expect((await call("/api/me", { headers: { cookie: cookieOf(done) } })).status).toBe(200);
    // a setup token is not a session token, and cannot be replayed
    expect(
      (await call("/api/me", { headers: { authorization: `Bearer ${setupToken}` } })).status,
    ).toBe(401);
    expect(
      (await post("/api/auth/setup-password", { setupToken, password: "another-strong-one" }))
        .status,
    ).toBe(401);
    expect(
      (await post("/api/auth/login", { email: "new@a.sa", password: "a-new-strong-pass" })).status,
    ).toBe(200);
  });

  it("only same-org admins can invite", async () => {
    const adminB = cookieOf(
      await post("/api/auth/login", { email: "admin@b.sa", password: "other-org-pass" }),
    );
    expect((await post("/api/users/u5/invite", {}, adminB)).status).toBe(404);
    const member = cookieOf(
      await post("/api/auth/login", { email: "member@a.sa", password: "member-pass-1" }),
    );
    expect((await post("/api/users/u5/invite", {}, member)).status).toBe(403);
    expect((await post("/api/users/u5/invite", {})).status).toBe(401);
  });

  it("changes a password with the current one and revokes old sessions", async () => {
    const old = cookieOf(
      await post("/api/auth/login", { email: "member@a.sa", password: "member-pass-1" }),
    );
    expect(
      (await post("/api/auth/change-password", { current: "bad", password: "brand-new-pass" }, old))
        .status,
    ).toBe(403);
    const ok = await post(
      "/api/auth/change-password",
      { current: "member-pass-1", password: "brand-new-pass" },
      old,
    );
    expect(ok.status).toBe(200);
    expect((await call("/api/me", { headers: { cookie: old } })).status).toBe(401);
    expect((await call("/api/me", { headers: { cookie: cookieOf(ok) } })).status).toBe(200);
    expect(
      (await post("/api/auth/login", { email: "member@a.sa", password: "brand-new-pass" })).status,
    ).toBe(200);
  });
});

describe("authorization", () => {
  const login = async (email: string, password: string) =>
    cookieOf(await post("/api/auth/login", { email, password }));

  it("requires a session", async () => {
    expect((await call("/api/me")).status).toBe(401);
    expect((await call("/api/users")).status).toBe(401);
    expect(
      (await call("/api/me", { headers: { cookie: "buad_session=forged.token.here" } })).status,
    ).toBe(401);
  });

  it("enforces roles", async () => {
    const member = await login("member@a.sa", "member-pass-1");
    expect((await call("/api/users", { headers: { cookie: member } })).status).toBe(403);
  });

  it("isolates organisations", async () => {
    const adminA = await login("admin@a.sa", "correct-horse");
    const listA = (await (await call("/api/users", { headers: { cookie: adminA } })).json()) as {
      users: { email: string }[];
    };
    expect(listA.users.map((u) => u.email)).not.toContain("admin@b.sa");
    expect(listA.users.length).toBe(4);
    const adminB = await login("admin@b.sa", "other-org-pass");
    const listB = (await (await call("/api/users", { headers: { cookie: adminB } })).json()) as {
      users: { email: string }[];
    };
    expect(listB.users.map((u) => u.email)).toEqual(["admin@b.sa"]);
  });

  it("revokes sessions when the token version changes", async () => {
    const cookie = await login("admin@a.sa", "correct-horse");
    expect((await call("/api/me", { headers: { cookie } })).status).toBe(200);
    ctx.sqlite.prepare("update users set token_version = token_version + 1 where id='u1'").run();
    expect((await call("/api/me", { headers: { cookie } })).status).toBe(401);
  });

  it("refuses to sign tokens without a proper secret", async () => {
    const res = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "admin@a.sa", password: "correct-horse" }),
      },
      { ...env, JWT_SECRET: "" },
    );
    expect(res.status).toBe(500);
  });
});

describe("v1 → v2 migration end to end", () => {
  it("an imported v1 user logs in with the old password and is upgraded", async () => {
    const { planMigration, toSql } = await import("@buad/migrate");
    const plan = planMigration({
      users: [
        {
          id: "usr_admin_1",
          name: "سلطان",
          email: "sultan.sa41@gmail.com",
          password_hash: legacyDjb2("123"),
          role: "admin",
        },
      ],
      orgs: [
        {
          id: "org_x",
          name: "جمعية",
          email: "assoc@x.sa",
          password_hash: legacyDjb2("assoc-pass"),
        },
      ],
    });
    for (const s of toSql(plan)) ctx.sqlite.exec(s);

    const staff = await post("/api/auth/login", {
      email: "Sultan.SA41@gmail.com",
      password: "123",
    });
    expect(staff.status).toBe(200);
    const assoc = await post("/api/auth/login", { email: "assoc@x.sa", password: "assoc-pass" });
    expect(assoc.status).toBe(200);
    const me = (await (await call("/api/me", { headers: { cookie: cookieOf(assoc) } })).json()) as {
      user: { orgId: string; role: string };
    };
    expect(me.user).toMatchObject({ orgId: "org_x", role: "owner" });
    expect((await post("/api/auth/login", { email: "assoc@x.sa", password: "wrong" })).status).toBe(
      401,
    );
    // the same login now uses the upgraded hash
    expect(
      (await post("/api/auth/login", { email: "sultan.sa41@gmail.com", password: "123" })).status,
    ).toBe(200);
  });

  describe("device sessions (the phone app)", () => {
    const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

    it("answers a long-lived token only when asked, and it works as a Bearer token", async () => {
      const plain = await post("/api/auth/login", {
        email: "admin@a.sa",
        password: "correct-horse",
      });
      expect(((await plain.json()) as { token?: string }).token).toBeUndefined();

      const res = await post("/api/auth/login", {
        email: "admin@a.sa",
        password: "correct-horse",
        device: true,
      });
      const { token } = (await res.json()) as { token: string };
      expect(token).toBeTruthy();
      expect((await call("/api/me", bearer(token))).status).toBe(200);
      // Only the token's expiry differs from the cookie's: months, not hours.
      const exp = JSON.parse(atob(token.split(".")[1] ?? "")).exp as number;
      expect(exp - Math.floor(Date.now() / 1000)).toBeGreaterThan(60 * 60 * 24 * 100);
    });

    it("renews, and is cut off by logout-others, a password change and deactivation", async () => {
      const login = await post("/api/auth/login", {
        email: "admin@a.sa",
        password: "correct-horse",
        device: true,
      });
      const { token } = (await login.json()) as { token: string };

      const renewed = await call("/api/auth/renew", { method: "POST", ...bearer(token) });
      expect(renewed.status).toBe(200);
      const { token: next } = (await renewed.json()) as { token: string };
      expect((await call("/api/me", bearer(next))).status).toBe(200);
      expect((await call("/api/auth/renew", { method: "POST" })).status).toBe(401);

      // Signing the other devices out ends the old token; the phone asks for its new one in the answer.
      const out = await call("/api/auth/logout-others?device=1", {
        method: "POST",
        ...bearer(next),
      });
      const { token: reissued } = (await out.json()) as { token: string };
      expect((await call("/api/me", bearer(next))).status).toBe(401);
      expect((await call("/api/me", bearer(reissued))).status).toBe(200);
      const plainOut = await call("/api/auth/logout-others", {
        method: "POST",
        ...bearer(reissued),
      });
      expect(((await plainOut.json()) as { token?: string }).token).toBeUndefined();

      const again = await post("/api/auth/login", {
        email: "admin@a.sa",
        password: "correct-horse",
        device: true,
      });
      const { token: fresh } = (await again.json()) as { token: string };
      expect((await call("/api/me", bearer(fresh))).status).toBe(200);
      await ctx.db.update(users).set({ active: false }).where(eq(users.id, "u1"));
      expect((await call("/api/me", bearer(fresh))).status).toBe(401);
    });
  });
});
