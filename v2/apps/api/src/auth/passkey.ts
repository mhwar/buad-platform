import { passkeys, users } from "@buad/schema/db";
import { zValidator } from "@hono/zod-validator";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
  AuthenticatorTransport as Transport,
} from "@simplewebauthn/server";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import { and, eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { sign, verify } from "hono/jwt";
import { z } from "zod";
import { audit } from "../modules/audit";
import { nowSec } from "../modules/common";
import { requireAuth, type Vars } from "./middleware";
import { getUser } from "./service";
import { DEVICE_TTL, SESSION_COOKIE, SESSION_TTL, signSession } from "./session";

/**
 * «مفاتيح المرور» for the browser: WebAuthn on top of the existing session. A person who is already
 * signed in adds a key from «حسابي»; afterwards «الدخول بمفتاح المرور» signs them in with the device's
 * Face ID / fingerprint / PIN. No account is ever created here, and a stopped account cannot sign in.
 *
 * The relying-party id and origin are the host the request came to, so the day the platform moves to
 * its own domain it just works; keys made on the old domain stop matching and are added again (the
 * password and recovery key stay as they are).
 */

const CHALLENGE_COOKIE = "buad_pk";
const CHALLENGE_TTL = 300;
const RP_NAME = "منصة بُعد";

type Bindings = {
  JWT_SECRET: string;
  LOGIN_LIMITER?: { limit: (o: { key: string }) => Promise<{ success: boolean }> };
};

const rp = (url: string) => {
  const u = new URL(url);
  return { rpID: u.hostname, origin: u.origin };
};

const now = () => Math.floor(Date.now() / 1000);

async function holdChallenge(
  c: Context<any>,
  purpose: "reg" | "auth",
  challenge: string,
  sub = "",
) {
  const token = await sign(
    { purpose, challenge, sub, exp: now() + CHALLENGE_TTL },
    c.env.JWT_SECRET,
    "HS256",
  );
  setCookie(c, CHALLENGE_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/api/auth/passkey",
    maxAge: CHALLENGE_TTL,
  });
}

async function takeChallenge(
  c: Context<any>,
  purpose: "reg" | "auth",
): Promise<{ challenge: string; sub: string } | null> {
  const token = getCookie(c, CHALLENGE_COOKIE);
  // Cleared at once on the browser, whether or not the answer turns out right (it also expires in minutes).
  deleteCookie(c, CHALLENGE_COOKIE, { path: "/api/auth/passkey" });
  if (!token) return null;
  try {
    const claims = (await verify(token, c.env.JWT_SECRET, "HS256")) as unknown as {
      purpose: string;
      challenge: string;
      sub: string;
    };
    return claims.purpose === purpose ? { challenge: claims.challenge, sub: claims.sub } : null;
  } catch {
    return null;
  }
}

const parseTransports = (text: string): Transport[] => {
  try {
    const v = JSON.parse(text);
    return Array.isArray(v) ? (v as Transport[]) : [];
  } catch {
    return [];
  }
};

const registerInput = z.object({
  response: z.custom<RegistrationResponseJSON>((v) => typeof v === "object" && v !== null),
  name: z.string().trim().max(60).default(""),
});

const loginInput = z.object({
  response: z.custom<AuthenticationResponseJSON>((v) => typeof v === "object" && v !== null),
  /** The phone app: also answer with its long-lived token. */
  device: z.boolean().optional(),
});

const sessionCookie = {
  httpOnly: true,
  secure: true,
  sameSite: "Strict" as const,
  path: "/",
  maxAge: SESSION_TTL,
};

export const passkeyApp = new Hono<{ Bindings: Bindings; Variables: Vars }>()
  // The signed-in person's own keys.
  .get("/", requireAuth, async (c) => {
    const rows = await c
      .get("db")
      .select()
      .from(passkeys)
      .where(eq(passkeys.userId, c.get("user").id));
    return c.json({
      ok: true,
      items: rows
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((r) => ({
          id: r.id,
          name: r.name,
          backedUp: r.backedUp,
          createdAt: r.createdAt,
          lastUsedAt: r.lastUsedAt,
        })),
    });
  })

  .delete("/:id", requireAuth, async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const id = c.req.param("id");
    const [row] = await db
      .select({ id: passkeys.id, name: passkeys.name })
      .from(passkeys)
      .where(and(eq(passkeys.id, id), eq(passkeys.userId, me.id)))
      .limit(1);
    if (!row) return c.json({ ok: false, error: "not_found" }, 404);
    await db.delete(passkeys).where(eq(passkeys.id, id));
    await audit(db, me, {
      entity: "user",
      entityId: me.id,
      action: "passkey_remove",
      summary: `حذف مفتاح مرور${row.name ? ` «${row.name}»` : ""}`,
    });
    return c.json({ ok: true });
  })

  .post("/register/options", requireAuth, async (c) => {
    const me = c.get("user");
    const existing = await c.get("db").select().from(passkeys).where(eq(passkeys.userId, me.id));
    const { rpID } = rp(c.req.url);
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID,
      userName: me.email,
      userDisplayName: me.name || me.email,
      userID: new TextEncoder().encode(me.id) as Uint8Array<ArrayBuffer>,
      attestationType: "none",
      excludeCredentials: existing.map((p) => ({
        id: p.id,
        transports: parseTransports(p.transports),
      })),
      // A key that lives on the device and asks for Face ID / fingerprint / PIN, so no username is typed.
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    await holdChallenge(c, "reg", options.challenge, me.id);
    return c.json({ ok: true, options });
  })

  .post("/register/verify", requireAuth, zValidator("json", registerInput), async (c) => {
    const me = c.get("user");
    const db = c.get("db");
    const { response, name } = c.req.valid("json");
    const held = await takeChallenge(c, "reg");
    if (!held || held.sub !== me.id) return c.json({ ok: false, error: "challenge_expired" }, 400);
    const { rpID, origin } = rp(c.req.url);
    let info: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
    try {
      info = await verifyRegistrationResponse({
        response,
        expectedChallenge: held.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch {
      return c.json({ ok: false, error: "verification_failed" }, 400);
    }
    if (!info.verified || !info.registrationInfo)
      return c.json({ ok: false, error: "verification_failed" }, 400);
    const { credential, credentialBackedUp } = info.registrationInfo;
    const [taken] = await db
      .select({ id: passkeys.id })
      .from(passkeys)
      .where(eq(passkeys.id, credential.id))
      .limit(1);
    if (taken) return c.json({ ok: false, error: "already_added" }, 409);
    const label = name || "هذا الجهاز";
    await db.insert(passkeys).values({
      id: credential.id,
      userId: me.id,
      publicKey: isoBase64URL.fromBuffer(
        credential.publicKey as unknown as Uint8Array<ArrayBuffer>,
      ),
      counter: credential.counter,
      transports: JSON.stringify(credential.transports ?? []),
      name: label,
      backedUp: credentialBackedUp,
      createdAt: nowSec(),
    });
    await audit(db, me, {
      entity: "user",
      entityId: me.id,
      action: "passkey_add",
      summary: `أضاف مفتاح مرور «${label}»`,
    });
    return c.json({ ok: true, id: credential.id });
  })

  // Signing in: public, slowed like the password sign-in.
  .post("/login/options", async (c) => {
    const limiter = c.env.LOGIN_LIMITER;
    if (limiter) {
      const key = c.req.header("cf-connecting-ip") ?? "unknown";
      if (!(await limiter.limit({ key })).success)
        return c.json({ ok: false, error: "too_many_attempts" }, 429);
    }
    const { rpID } = rp(c.req.url);
    // No list of allowed keys: the device offers the ones it holds for this site.
    const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
    await holdChallenge(c, "auth", options.challenge);
    return c.json({ ok: true, options });
  })

  .post("/login/verify", zValidator("json", loginInput), async (c) => {
    const limiter = c.env.LOGIN_LIMITER;
    if (limiter) {
      const key = c.req.header("cf-connecting-ip") ?? "unknown";
      if (!(await limiter.limit({ key })).success)
        return c.json({ ok: false, error: "too_many_attempts" }, 429);
    }
    const db = c.get("db");
    const { response, device } = c.req.valid("json");
    const held = await takeChallenge(c, "auth");
    const invalid = () => c.json({ ok: false, error: "invalid_passkey" }, 401);
    if (!held) return c.json({ ok: false, error: "challenge_expired" }, 400);
    const [key] = await db.select().from(passkeys).where(eq(passkeys.id, response.id)).limit(1);
    if (!key) return invalid();
    const { rpID, origin } = rp(c.req.url);
    let result: Awaited<ReturnType<typeof verifyAuthenticationResponse>>;
    try {
      result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: held.challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: {
          id: key.id,
          publicKey: isoBase64URL.toBuffer(key.publicKey),
          counter: key.counter,
          transports: parseTransports(key.transports),
        },
        requireUserVerification: true,
      });
    } catch {
      return invalid();
    }
    if (!result.verified) return invalid();
    const [row] = await db.select().from(users).where(eq(users.id, key.userId)).limit(1);
    // A stopped account, or one still waiting for its first password, cannot sign in.
    if (!row?.active || row.mustChangePass) return invalid();
    const user = await getUser(db, key.userId);
    if (!user) return invalid();
    await db
      .update(passkeys)
      .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: nowSec() })
      .where(eq(passkeys.id, key.id));
    await db.update(users).set({ lastLoginAt: nowSec() }).where(eq(users.id, user.id));
    setCookie(c, SESSION_COOKIE, await signSession(c.env.JWT_SECRET, user), sessionCookie);
    const token = device ? await signSession(c.env.JWT_SECRET, user, DEVICE_TTL) : undefined;
    return c.json({ ok: true, ...(token ? { token } : {}) });
  });
