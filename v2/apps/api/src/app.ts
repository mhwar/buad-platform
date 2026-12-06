import {
  changePasswordInput,
  healthResponse,
  loginInput,
  ownerSetupInput,
  recoverInput,
  setPasswordInput,
} from "@buad/schema";
import { users } from "@buad/schema/db";
import { zValidator } from "@hono/zod-validator";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import { requireAuth, requirePerm, type Vars } from "./auth/middleware";
import { passkeyApp } from "./auth/passkey";
import {
  type Db,
  getUser,
  login,
  newRecoveryKey,
  recoverWithKey,
  setPassword,
} from "./auth/service";
import {
  DEVICE_TTL,
  SESSION_COOKIE,
  SESSION_TTL,
  signSession,
  signSetup,
  verifySetup,
} from "./auth/session";
import { claimOwner, ownerExists, setupEnabled, tokenMatches } from "./auth/setup";
import { assetsApp, type FileStore } from "./modules/assets";
import { attentionApp } from "./modules/attention";
import { audit, auditApp, auditTrail } from "./modules/audit";
import { clientsApp } from "./modules/clients";
import { companyFinanceApp } from "./modules/company-finance";
import { crmApp } from "./modules/crm";
import { documentsApp, projectDocumentsApp } from "./modules/documents";
import { financeApp } from "./modules/finance";
import { financeOverviewApp } from "./modules/finance-overview";
import { importApp } from "./modules/importer";
import { notificationsApp } from "./modules/notifications";
import { orgApp } from "./modules/org";
import { exportApp } from "./modules/org-export";
import { type BrowserBinding, pdfApp } from "./modules/pdf";
import { plansApp } from "./modules/plans";
import { productsApp } from "./modules/products";
import { projectCloseApp } from "./modules/project-close";
import { projectReportsApp } from "./modules/project-reports";
import { projectsApp } from "./modules/projects";
import { quotesApp } from "./modules/quotes";
import { receivablesApp } from "./modules/receivables";
import { reportsApp } from "./modules/reports";
import { requestsApp } from "./modules/requests";
import { salesApp } from "./modules/sales";
import { prefsApp, settingsApp } from "./modules/settings";
import { documentSharesApp, publicShareApp } from "./modules/share";
import { siteApp } from "./modules/site";
import { siteMeta } from "./modules/site-meta";
import { publicSiteApp } from "./modules/site-public";
import { tasksApp } from "./modules/tasks";
import { teamApp } from "./modules/team";
import { vatApp } from "./modules/vat";
import { decisionsApp, meetingsApp } from "./modules/workspace";
import { yearReviewApp } from "./modules/year-review";

export type Env = {
  APP_VERSION: string;
  JWT_SECRET: string;
  /** Optional. Enables the one-time /setup flow that creates the first owner. */
  OWNER_SETUP_TOKEN?: string;
  /** R2 bucket for uploaded files (logos, stamps, letterheads). */
  FILES?: FileStore;
  /** Static assets (the web app); used to serve /site pages with link-preview meta tags. */
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
  /** Cloudflare Browser Run, for vector PDFs. */
  BROWSER?: BrowserBinding;
  /** Cloudflare rate limiter for sign-in attempts (absent in tests). */
  LOGIN_LIMITER?: { limit: (o: { key: string }) => Promise<{ success: boolean }> };
  DB: Parameters<typeof drizzle>[0];
};

export type AppDeps = { getDb?: (env: Env) => Db };

const sessionCookie = {
  httpOnly: true,
  secure: true,
  sameSite: "Strict" as const,
  path: "/",
  maxAge: SESSION_TTL,
};

export function createApp(deps: AppDeps = {}) {
  const getDb = deps.getDb ?? ((env: Env) => drizzle(env.DB) as unknown as Db);

  return (
    new Hono<{ Bindings: Env; Variables: Vars }>()
      .use(secureHeaders())
      .use(async (c, next) => {
        c.set("db", getDb(c.env));
        await next();
      })
      .use("/api/*", auditTrail)
      // Public website pages: the SPA shell with link-preview tags from the published site.
      .get("/site", siteMeta)
      .get("/site/*", siteMeta)
      .get("/api/health", (c) =>
        c.json(
          healthResponse.parse({ ok: true, service: "buad-v2-api", version: c.env.APP_VERSION }),
        ),
      )

      // One-time first-owner setup. Invisible (404) unless OWNER_SETUP_TOKEN is configured.
      .get("/api/setup/status", async (c) => {
        const needsSetup =
          setupEnabled(c.env.OWNER_SETUP_TOKEN) && !(await ownerExists(c.get("db")));
        return c.json({ ok: true, needsSetup });
      })

      .post("/api/setup/owner", zValidator("json", ownerSetupInput), async (c) => {
        const expected = c.env.OWNER_SETUP_TOKEN;
        if (!setupEnabled(expected)) return c.json({ ok: false, error: "not_found" }, 404);
        const input = c.req.valid("json");
        if (!(await tokenMatches(input.token, expected))) {
          return c.json({ ok: false, error: "invalid_token" }, 403);
        }
        const db = c.get("db");
        if (await ownerExists(db)) return c.json({ ok: false, error: "already_set_up" }, 409);
        const claim = await claimOwner(db, input);
        if (!claim.ok) return c.json({ ok: false, error: "already_set_up" }, 409);
        const user = await getUser(db, claim.userId);
        if (!user) return c.json({ ok: false, error: "internal_error" }, 500);
        setCookie(c, SESSION_COOKIE, await signSession(c.env.JWT_SECRET, user), sessionCookie);
        return c.json({ ok: true, user: publicUser(user) });
      })

      .post("/api/auth/login", zValidator("json", loginInput), async (c) => {
        const { email, password, device } = c.req.valid("json");
        // Guessing passwords is slowed per address: every attempt also costs the Worker a hash.
        const limiter = c.env.LOGIN_LIMITER;
        if (limiter) {
          const key = c.req.header("cf-connecting-ip") ?? "unknown";
          if (!(await limiter.limit({ key })).success)
            return c.json({ ok: false, error: "too_many_attempts" }, 429);
        }
        const res = await login(c.get("db"), email, password);
        if (res.status === "invalid")
          return c.json({ ok: false, error: "invalid_credentials" }, 401);
        setCookie(c, SESSION_COOKIE, await signSession(c.env.JWT_SECRET, res.user), sessionCookie);
        const token = device
          ? await signSession(c.env.JWT_SECRET, res.user, DEVICE_TTL)
          : undefined;
        return c.json({ ok: true, user: publicUser(res.user), ...(token ? { token } : {}) });
      })

      // The phone app opens: a fresh long-lived token, so a phone in use never has to sign in again.
      // Changing the password, «خروج من كل الأجهزة الأخرى» or deactivating the account still ends it.
      .post("/api/auth/renew", requireAuth, async (c) => {
        const token = await signSession(c.env.JWT_SECRET, c.get("user"), DEVICE_TTL);
        return c.json({ ok: true, token });
      })

      .post("/api/auth/setup-password", zValidator("json", setPasswordInput), async (c) => {
        const { setupToken, password } = c.req.valid("json");
        const claims = await verifySetup(c.env.JWT_SECRET, setupToken);
        if (!claims) return c.json({ ok: false, error: "invalid_token" }, 401);
        const db = c.get("db");
        const current = await getUser(db, claims.sub);
        if (!current || current.tokenVersion !== claims.v)
          return c.json({ ok: false, error: "invalid_token" }, 401);
        await setPassword(db, claims.sub, password);
        const fresh = await getUser(db, claims.sub);
        if (!fresh) return c.json({ ok: false, error: "invalid_token" }, 401);
        setCookie(c, SESSION_COOKIE, await signSession(c.env.JWT_SECRET, fresh), sessionCookie);
        return c.json({ ok: true, user: publicUser(fresh) });
      })

      .post("/api/auth/logout", (c) => {
        deleteCookie(c, SESSION_COOKIE, { path: "/" });
        return c.json({ ok: true });
      })

      .post(
        "/api/auth/change-password",
        requireAuth,
        zValidator("json", changePasswordInput),
        async (c) => {
          const { current, password } = c.req.valid("json");
          const db = c.get("db");
          const me = c.get("user");
          const check = await login(db, me.email, current);
          if (check.status !== "ok") return c.json({ ok: false, error: "wrong_password" }, 403);
          await setPassword(db, me.id, password);
          const fresh = await getUser(db, me.id);
          if (!fresh) return c.json({ ok: false, error: "unauthorized" }, 401);
          setCookie(c, SESSION_COOKIE, await signSession(c.env.JWT_SECRET, fresh), sessionCookie);
          // The phone app asks (?device=1) for the new long-lived token: the old one just ended.
          const token =
            c.req.query("device") === "1"
              ? await signSession(c.env.JWT_SECRET, fresh, DEVICE_TTL)
              : undefined;
          return c.json({ ok: true, ...(token ? { token } : {}) });
        },
      )

      // «مفتاح الاستعادة»: whether one exists, and making a new one (shown once, then hashed).
      .get("/api/auth/recovery-key", requireAuth, async (c) => {
        const [row] = await c
          .get("db")
          .select({ at: users.recoveryAt, hash: users.recoveryHash })
          .from(users)
          .where(eq(users.id, c.get("user").id))
          .limit(1);
        return c.json({ ok: true, exists: !!row?.hash, createdAt: row?.hash ? row.at : null });
      })
      .post("/api/auth/recovery-key", requireAuth, async (c) => {
        const db = c.get("db");
        const me = c.get("user");
        const key = await newRecoveryKey(db, me.id);
        await audit(db, me, {
          entity: "user",
          entityId: me.id,
          action: "recovery_key",
          summary: "أنشأ مفتاح استعادة جديداً",
        });
        return c.json({ ok: true, key });
      })
      // «نسيت كلمة المرور»: email + recovery key + new password. Slowed like sign-in.
      .post("/api/auth/recover", zValidator("json", recoverInput), async (c) => {
        const limiter = c.env.LOGIN_LIMITER;
        if (limiter) {
          const key = c.req.header("cf-connecting-ip") ?? "unknown";
          if (!(await limiter.limit({ key })).success)
            return c.json({ ok: false, error: "too_many_attempts" }, 429);
        }
        const { email, key, password } = c.req.valid("json");
        const db = c.get("db");
        const user = await recoverWithKey(db, email, key, password);
        if (!user) return c.json({ ok: false, error: "invalid_recovery" }, 401);
        await audit(db, user, {
          entity: "user",
          entityId: user.id,
          action: "recover",
          summary: "استعاد الدخول بمفتاح الاستعادة واختار كلمة مرور جديدة",
        });
        setCookie(c, SESSION_COOKIE, await signSession(c.env.JWT_SECRET, user), sessionCookie);
        return c.json({ ok: true, user: publicUser(user) });
      })

      // Signs out every other device: older tokens stop working, this one is re-issued.
      .post("/api/auth/logout-others", requireAuth, async (c) => {
        const db = c.get("db");
        const me = c.get("user");
        await db
          .update(users)
          .set({ tokenVersion: sql`${users.tokenVersion} + 1` })
          .where(eq(users.id, me.id));
        const fresh = await getUser(db, me.id);
        if (!fresh) return c.json({ ok: false, error: "unauthorized" }, 401);
        setCookie(c, SESSION_COOKIE, await signSession(c.env.JWT_SECRET, fresh), sessionCookie);
        const token =
          c.req.query("device") === "1"
            ? await signSession(c.env.JWT_SECRET, fresh, DEVICE_TTL)
            : undefined;
        return c.json({ ok: true, ...(token ? { token } : {}) });
      })

      // Every download (Excel, CSV, PDF, print) leaves a line in the audit log: who took what.
      .post(
        "/api/exports",
        requireAuth,
        zValidator(
          "json",
          z.object({
            what: z.string().trim().min(1).max(160),
            format: z.enum(["xlsx", "csv", "pdf", "print", "json"]),
          }),
        ),
        async (c) => {
          const { what, format } = c.req.valid("json");
          await audit(c.get("db"), c.get("user"), {
            entity: "export",
            action: "export",
            summary: `تصدير ${what} (${format.toUpperCase()})`,
            detail: { what, format },
          });
          return c.json({ ok: true });
        },
      )

      // Admin-issued invite: the only way a pending user gets to choose a first password.
      .post("/api/users/:id/invite", requireAuth, requirePerm("team.manage"), async (c) => {
        const target = await getUser(c.get("db"), c.req.param("id"));
        // Same 404 for "missing" and "other org" so ids in other orgs cannot be probed.
        if (!target || target.orgId !== c.get("user").orgId)
          return c.json({ ok: false, error: "not_found" }, 404);
        return c.json({ ok: true, setupToken: await signSetup(c.env.JWT_SECRET, target) });
      })

      .get("/api/me", requireAuth, (c) => c.json({ ok: true, user: publicUser(c.get("user")) }))

      // Every query below is scoped by the caller's org — the pattern all future routes follow.
      .get("/api/users", requireAuth, requirePerm("team.view"), async (c) => {
        const rows = await c
          .get("db")
          .select({ id: users.id, email: users.email, name: users.name, role: users.role })
          .from(users)
          .where(eq(users.orgId, c.get("user").orgId));
        return c.json({ ok: true, users: rows });
      })

      .route("/api/auth/passkey", passkeyApp)
      .route("/api/attention", attentionApp)
      .route("/api/notifications", notificationsApp)
      .route("/api/receivables", receivablesApp)
      .route("/api/crm", crmApp)
      .route("/api/sales", salesApp)
      .route("/api/quotes", quotesApp)
      .route("/api/tasks", tasksApp)
      .route("/api/reports", reportsApp)
      .route("/api/meetings", meetingsApp)
      .route("/api/decisions", decisionsApp)
      .route("/api/plans", plansApp)
      .route("/api/team", teamApp)
      .route("/api/audit", auditApp)
      .route("/api/clients", clientsApp)
      .route("/api/projects/:projectId/finance", financeApp)
      .route("/api/projects/:projectId/close", projectCloseApp)
      .route("/api/projects/:projectId/documents", projectDocumentsApp)
      .route("/api/documents/:docId/shares", documentSharesApp)
      .route("/api/documents", documentsApp)
      .route("/api/public/s", publicShareApp)
      .route("/api/public/site", publicSiteApp)
      .route("/api/pdf", pdfApp)
      .route("/api/finance/vat", vatApp)
      .route("/api/finance/company", companyFinanceApp)
      .route("/api/finance/year-review", yearReviewApp)
      .route("/api/finance", financeOverviewApp)
      .route("/api/products", productsApp)
      .route("/api/product-requests", requestsApp)
      .route("/api/site", siteApp)
      .route("/api/projects", projectReportsApp)
      .route("/api/projects", projectsApp)
      .route("/api/import", importApp)
      .route("/api/assets", assetsApp)
      .route("/api/org/settings", settingsApp)
      .route("/api/org/preferences", prefsApp)
      .route("/api/org/export", exportApp)
      .route("/api/org", orgApp)

      .onError((err, c) => {
        console.error(err);
        return c.json({ ok: false, error: "internal_error" }, 500);
      })
      .notFound((c) => c.json({ ok: false, error: "not_found" }, 404))
  );
}

const publicUser = (u: {
  id: string;
  orgId: string;
  email: string;
  name: string;
  role: string;
  roleKey?: string;
  perms?: string[];
  scopes?: Record<string, string>;
}) => ({
  id: u.id,
  orgId: u.orgId,
  email: u.email,
  name: u.name,
  role: u.role,
  roleKey: u.roleKey ?? "",
  perms: u.perms ?? [],
  scopes: u.scopes ?? {},
});

export const app = createApp();
export type AppType = ReturnType<typeof createApp>;
