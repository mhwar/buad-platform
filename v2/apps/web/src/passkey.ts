import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";

/** «مفاتيح المرور» in the browser: the Face ID / fingerprint / PIN of this device instead of the password. */
export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

export type PasskeyResult = "ok" | "cancelled" | "limited" | "failed";

const json = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** The person closed the system sheet or it timed out: not an error to shout about. */
const cancelled = (e: unknown) =>
  e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");

export async function signInWithPasskey(): Promise<PasskeyResult> {
  try {
    const opt = await fetch("/api/auth/passkey/login/options", json({}));
    if (opt.status === 429) return "limited";
    if (!opt.ok) return "failed";
    const { options } = (await opt.json()) as {
      options: Parameters<typeof startAuthentication>[0]["optionsJSON"];
    };
    const response = await startAuthentication({ optionsJSON: options });
    const res = await fetch("/api/auth/passkey/login/verify", json({ response }));
    if (res.status === 429) return "limited";
    return res.ok ? "ok" : "failed";
  } catch (e) {
    return cancelled(e) ? "cancelled" : "failed";
  }
}

/** Adds a key for the signed-in person. `already` = this device already has one. */
export async function addPasskey(name: string): Promise<PasskeyResult | "already"> {
  try {
    const opt = await fetch("/api/auth/passkey/register/options", json({}));
    if (!opt.ok) return "failed";
    const { options } = (await opt.json()) as {
      options: Parameters<typeof startRegistration>[0]["optionsJSON"];
    };
    const response = await startRegistration({ optionsJSON: options });
    const res = await fetch("/api/auth/passkey/register/verify", json({ response, name }));
    if (res.status === 409) return "already";
    return res.ok ? "ok" : "failed";
  } catch (e) {
    if (e instanceof Error && e.name === "InvalidStateError") return "already";
    return cancelled(e) ? "cancelled" : "failed";
  }
}

/** A label for the key from the device it is made on, e.g. «آيفون». */
export function deviceLabel(
  ua = typeof navigator === "undefined" ? "" : navigator.userAgent,
): string {
  if (/iPhone/.test(ua)) return "آيفون";
  if (/iPad/.test(ua)) return "آيباد";
  if (/Android/.test(ua)) return "جهاز أندرويد";
  if (/Macintosh|Mac OS X/.test(ua)) return "ماك";
  if (/Windows/.test(ua)) return "ويندوز";
  return "هذا الجهاز";
}
