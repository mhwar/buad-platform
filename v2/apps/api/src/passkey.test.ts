import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { orgs, passkeys, users } from "@buad/schema/db";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp, type Env } from "./app";
import { hashPassword } from "./auth/password";
import { testDb } from "./test-db";

const env = { APP_VERSION: "t", JWT_SECRET: "test-secret-at-least-16-chars" } as Env;
const ORIGIN = "http://localhost"; // what app.request() uses as the host in tests

let ctx: ReturnType<typeof testDb>;
let app: ReturnType<typeof createApp>;

const call = (path: string, init: RequestInit = {}) => app.request(path, init, env);
const post = (path: string, body: unknown, cookie = "") =>
  call(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const cookieOf = (res: Response, name: string) =>
  (res.headers.get("set-cookie") ?? "")
    .split(/,(?=\s*\w+=)/)
    .map((c) => c.trim().split(";")[0] ?? "")
    .find((c) => c.startsWith(`${name}=`)) ?? "";

// ---- a pretend authenticator (a phone's Face ID): WebAuthn "none" attestation, ES256 ----
const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
const sha = (b: Uint8Array | Buffer | string) => createHash("sha256").update(b).digest();

type Cbor = number | string | Uint8Array | [Cbor, Cbor][];
function cbor(v: Cbor): Buffer {
  const head = (major: number, n: number) =>
    n < 24
      ? Buffer.from([(major << 5) | n])
      : n < 256
        ? Buffer.from([(major << 5) | 24, n])
        : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  return Buffer.concat([head(5, v.length), ...v.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credId = Buffer.from(crypto.getRandomValues(new Uint8Array(32)));
  const cose = cbor([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, Buffer.from(jwk.x as string, "base64url")],
    [-3, Buffer.from(jwk.y as string, "base64url")],
  ]);
  const clientData = (type: string, challenge: string, origin = ORIGIN) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const counter = (n: number) => Buffer.from([0, 0, 0, n]);
  return {
    id: b64u(credId),
    create(challenge: string, origin = ORIGIN) {
      const authData = Buffer.concat([
        sha("localhost"),
        Buffer.from([0x45]), // user present + verified + attested credential data
        counter(0),
        Buffer.alloc(16),
        Buffer.from([0, credId.length]),
        credId,
        cose,
      ]);
      return {
        id: b64u(credId),
        rawId: b64u(credId),
        type: "public-key",
        response: {
          clientDataJSON: b64u(clientData("webauthn.create", challenge, origin)),
          attestationObject: b64u(
            cbor([
              ["fmt", "none"],
              ["attStmt", []],
              ["authData", authData],
            ]),
          ),
          transports: ["internal"],
        },
        clientExtensionResults: {},
      };
    },
    get(challenge: string, signCounter = 1, origin = ORIGIN) {
      const authData = Buffer.concat([sha("localhost"), Buffer.from([0x05]), counter(signCounter)]);
      const cd = clientData("webauthn.get", challenge, origin);
      const signature = sign("sha256", Buffer.concat([authData, sha(cd)]), {
        key: privateKey,
        dsaEncoding: "der",
      });
      return {
        id: b64u(credId),
        rawId: b64u(credId),
        type: "public-key",
        response: {
          clientDataJSON: b64u(cd),
          authenticatorData: b64u(authData),
          signature: b64u(signature),
          userHandle: b64u(Buffer.from("u1")),
        },
        clientExtensionResults: {},
      };
    },
  };
}

async function signedIn(email = "admin@a.sa", password = "correct-horse") {
  const res = await post("/api/auth/login", { email, password });
  return cookieOf(res, "buad_session");
}

/** Adds a key to the account the cookie belongs to, as «حسابي» does. */
async function addKey(session: string, device = authenticator(), name = "آيفون") {
  const opt = await post("/api/auth/passkey/register/options", {}, session);
  const { options } = (await opt.json()) as { options: { challenge: string } };
  const held = cookieOf(opt, "buad_pk");
  const res = await post(
    "/api/auth/passkey/register/verify",
    { response: device.create(options.challenge), name },
    `${session}; ${held}`,
  );
  return { res, device };
}

async function assertion(
  device: ReturnType<typeof authenticator>,
  n = 1,
  origin = ORIGIN,
  extra: object = {},
) {
  const opt = await post("/api/auth/passkey/login/options", {});
  const { options } = (await opt.json()) as {
    options: { challenge: string; userVerification: string };
  };
  expect(options.userVerification).toBe("required");
  return post(
    "/api/auth/passkey/login/verify",
    { response: device.get(options.challenge, n, origin), ...extra },
    cookieOf(opt, "buad_pk"),
  );
}

beforeEach(async () => {
  ctx = testDb();
  app = createApp({ getDb: () => ctx.db });
  await ctx.db.insert(orgs).values({ id: "o1", name: "جمعية أ" });
  await ctx.db.insert(users).values([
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
  ]);
});

describe("passkeys (browser sign-in)", () => {
  it("adds a key while signed in, then signs in with it and keeps counting", async () => {
    const session = await signedIn();
    const { res, device } = await addKey(session);
    expect(res.status).toBe(200);

    const list = (await (
      await call("/api/auth/passkey", { headers: { cookie: session } })
    ).json()) as {
      items: { id: string; name: string }[];
    };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.name).toBe("آيفون");

    const login = await assertion(device, 1);
    expect(login.status).toBe(200);
    const cookie = cookieOf(login, "buad_session");
    expect(cookie).toBeTruthy();
    const me = (await (await call("/api/me", { headers: { cookie } })).json()) as {
      user: { email: string };
    };
    expect(me.user.email).toBe("admin@a.sa");
    const [row] = await ctx.db.select().from(passkeys);
    expect(row?.counter).toBe(1);
    expect(row?.lastUsedAt).toBeGreaterThan(0);

    // The phone app can ask for its long-lived token the same way.
    const again = (await (await assertion(device, 2, ORIGIN, { device: true })).json()) as {
      token?: string;
    };
    expect(again.token).toBeTruthy();
  });

  it("does not create accounts or let anyone add a key without being signed in", async () => {
    expect((await post("/api/auth/passkey/register/options", {})).status).toBe(401);
    expect((await call("/api/auth/passkey")).status).toBe(401);
    // A key the server has never seen signs nobody in.
    const stranger = authenticator();
    expect((await assertion(stranger)).status).toBe(401);
  });

  it("refuses an answer from another site, a missing challenge and a stopped account", async () => {
    const session = await signedIn();
    const { device } = await addKey(session);

    expect((await assertion(device, 1, "https://evil.example")).status).toBe(401);

    const noChallenge = await post("/api/auth/passkey/login/verify", {
      response: device.get("AAAA", 1),
    });
    expect(noChallenge.status).toBe(400);

    await ctx.db.update(users).set({ active: false }).where(eq(users.id, "u1"));
    expect((await assertion(device, 1)).status).toBe(401);
  });

  it("lets a person remove only their own keys, and a removed key stops working", async () => {
    const mine = await signedIn();
    const { device } = await addKey(mine);
    const other = await signedIn("member@a.sa", "member-pass-1");

    expect(
      (
        await call(`/api/auth/passkey/${device.id}`, {
          method: "DELETE",
          headers: { cookie: other },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(`/api/auth/passkey/${device.id}`, {
          method: "DELETE",
          headers: { cookie: mine },
        })
      ).status,
    ).toBe(200);
    expect((await assertion(device, 1)).status).toBe(401);
  });

  it("refuses the same key twice", async () => {
    const session = await signedIn();
    const device = authenticator();
    expect((await addKey(session, device)).res.status).toBe(200);
    expect((await addKey(session, device)).res.status).not.toBe(200);
  });
});
