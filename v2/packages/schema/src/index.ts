import { z } from "zod";

export const roleSchema = z.enum(["owner", "admin", "member"]);
export type Role = z.infer<typeof roleSchema>;

const emailField = z.string().trim().toLowerCase().pipe(z.email());

export const loginInput = z.object({
  email: emailField,
  password: z.string().min(1).max(200),
  /** The phone app: also answer with a long-lived token to keep in the Keychain. */
  device: z.boolean().optional(),
});
export type LoginInput = z.infer<typeof loginInput>;

export const healthResponse = z.object({
  ok: z.literal(true),
  service: z.string(),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponse>;

export const setPasswordInput = z.object({
  setupToken: z.string().min(1),
  password: z.string().min(8).max(200),
});
export type SetPasswordInput = z.infer<typeof setPasswordInput>;

export const changePasswordInput = z.object({
  current: z.string().min(1).max(200),
  password: z.string().min(8).max(200),
});
export type ChangePasswordInput = z.infer<typeof changePasswordInput>;

/** «نسيت كلمة المرور»: the email, the recovery key kept offline, and the new password. */
export const recoverInput = z.object({
  email: emailField,
  key: z
    .string()
    .trim()
    .toUpperCase()
    .transform((k) => k.replace(/[^A-Z0-9]/g, ""))
    .pipe(z.string().length(20)),
  password: z.string().min(8).max(200),
});
export type RecoverInput = z.input<typeof recoverInput>;

export const ownerSetupInput = z.object({
  token: z.string().min(1).max(500),
  name: z.string().trim().min(1).max(100),
  email: emailField,
  password: z.string().min(12).max(200),
});
export type OwnerSetupInput = z.infer<typeof ownerSetupInput>;
