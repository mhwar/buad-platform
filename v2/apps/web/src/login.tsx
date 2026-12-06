import { loginInput, recoverInput, setPasswordInput } from "@buad/schema";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { api } from "./api";
import { AuthLayout, ErrorNote } from "./brand";
import { passkeysSupported, signInWithPasskey } from "./passkey";
import { meQuery, setupStatusQuery } from "./session";
import { button, field } from "./ui";

type LoginForm = z.input<typeof loginInput>;
type SetupForm = { password: string; confirm: string };

export function LoginPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  // An admin-issued invite link looks like /login?token=…
  const [setupToken] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("token"),
  );

  const needsSetup = useQuery(setupStatusQuery).data === true;
  const login = useForm<LoginForm>({ resolver: zodResolver(loginInput) });
  const setup = useForm<SetupForm>();

  const done = async () => {
    // Always ask the server who is signed in now (never trust a cached "signed out").
    await qc.fetchQuery({ ...meQuery, staleTime: 0 });
    await navigate({ to: "/" });
  };

  const onLogin = login.handleSubmit(async (values) => {
    setError(null);
    const res = await api.api.auth.login.$post({ json: values });
    const body = await res.json();
    if (res.status === 429) return setError("محاولات دخول كثيرة. انتظر دقيقة ثم حاول مجدداً.");
    if (!res.ok || !("ok" in body) || !body.ok)
      return setError("البريد الإلكتروني أو كلمة المرور غير صحيحة");
    await done();
  });

  const onPasskey = async () => {
    setError(null);
    const r = await signInWithPasskey();
    if (r === "ok") return done();
    if (r === "limited") return setError("محاولات دخول كثيرة. انتظر دقيقة ثم حاول مجدداً.");
    if (r === "failed")
      setError(
        "لم يُقبل مفتاح المرور. جرّب البريد وكلمة المرور، أو أضف المفتاح من «حسابي» بعد الدخول.",
      );
  };

  const onSetup = setup.handleSubmit(async ({ password, confirm }) => {
    setError(null);
    if (password !== confirm) return setError("كلمتا المرور غير متطابقتين");
    const parsed = setPasswordInput.safeParse({ setupToken, password });
    if (!parsed.success) return setError("كلمة المرور يجب ألا تقل عن 8 أحرف");
    const res = await api.api.auth["setup-password"].$post({ json: parsed.data });
    if (!res.ok) return setError("انتهت صلاحية الرابط، حاول تسجيل الدخول من جديد");
    await done();
  });

  return (
    <AuthLayout title={setupToken ? "تعيين كلمة المرور" : "تسجيل الدخول"}>
      {error && <ErrorNote>{error}</ErrorNote>}
      {setupToken ? (
        <form onSubmit={onSetup} className="space-y-4" noValidate>
          <label className="block text-sm">
            كلمة المرور الجديدة
            <input
              type="password"
              autoComplete="new-password"
              className={field}
              {...setup.register("password")}
            />
          </label>
          <label className="block text-sm">
            تأكيد كلمة المرور
            <input
              type="password"
              autoComplete="new-password"
              className={field}
              {...setup.register("confirm")}
            />
          </label>
          <button type="submit" className={button} disabled={setup.formState.isSubmitting}>
            حفظ ودخول
          </button>
        </form>
      ) : (
        <form onSubmit={onLogin} className="space-y-4" noValidate>
          <label className="block text-sm">
            البريد الإلكتروني
            <input
              type="email"
              autoComplete="username"
              dir="ltr"
              className={field}
              {...login.register("email")}
            />
            {login.formState.errors.email && (
              <span className="text-xs text-danger-ink">أدخل بريداً إلكترونياً صحيحاً</span>
            )}
          </label>
          <label className="block text-sm">
            كلمة المرور
            <input
              type="password"
              autoComplete="current-password"
              dir="ltr"
              className={field}
              {...login.register("password")}
            />
          </label>
          <button type="submit" className={button} disabled={login.formState.isSubmitting}>
            دخول
          </button>
          {passkeysSupported() && (
            <button
              type="button"
              className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 font-semibold text-ink transition hover:bg-canvas"
              onClick={onPasskey}
            >
              الدخول بمفتاح المرور
            </button>
          )}
          <p className="text-center text-sm">
            <Link to="/recover" className="text-muted underline hover:text-ink">
              نسيت كلمة المرور؟
            </Link>
          </p>
        </form>
      )}
      {needsSetup && !setupToken && (
        <p className="mt-6 text-center text-sm">
          <Link to="/setup" className="text-brand underline">
            إعداد أول مرة: إنشاء حساب المالك
          </Link>
        </p>
      )}
    </AuthLayout>
  );
}

type RecoverForm = { email: string; key: string; password: string; confirm: string };

/**
 * «نسيت كلمة المرور»: the email, the recovery key made in «حسابي» and kept offline, and a new
 * password. A key works once; afterwards a new one is made from the account page.
 */
export function RecoverPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<RecoverForm>();

  const onSubmit = form.handleSubmit(async ({ email, key, password, confirm }) => {
    setError(null);
    if (password !== confirm) return setError("كلمتا المرور غير متطابقتين");
    const parsed = recoverInput.safeParse({ email, key, password });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      return setError(
        field === "email"
          ? "أدخل بريداً إلكترونياً صحيحاً"
          : field === "key"
            ? "المفتاح 20 حرفاً ورقماً، كما حفظتموه"
            : "كلمة المرور يجب ألا تقل عن 8 أحرف",
      );
    }
    const res = await fetch("/api/auth/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, key, password }),
    });
    if (res.status === 429) return setError("محاولات كثيرة. انتظر دقيقة ثم حاول مجدداً.");
    if (!res.ok) return setError("البريد أو المفتاح غير صحيح، أو استُخدم المفتاح من قبل.");
    await qc.fetchQuery({ ...meQuery, staleTime: 0 });
    await navigate({ to: "/settings/account" });
  });

  return (
    <AuthLayout title="استعادة الدخول">
      {error && <ErrorNote>{error}</ErrorNote>}
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <label className="block text-sm">
          البريد الإلكتروني
          <input
            type="email"
            autoComplete="username"
            dir="ltr"
            className={field}
            {...form.register("email")}
          />
        </label>
        <label className="block text-sm">
          مفتاح الاستعادة
          <input
            autoComplete="off"
            dir="ltr"
            placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
            className={`${field} font-mono uppercase`}
            {...form.register("key")}
          />
        </label>
        <label className="block text-sm">
          كلمة المرور الجديدة
          <input
            type="password"
            autoComplete="new-password"
            dir="ltr"
            className={field}
            {...form.register("password")}
          />
        </label>
        <label className="block text-sm">
          تأكيد كلمة المرور
          <input
            type="password"
            autoComplete="new-password"
            dir="ltr"
            className={field}
            {...form.register("confirm")}
          />
        </label>
        <button type="submit" className={button} disabled={form.formState.isSubmitting}>
          حفظ ودخول
        </button>
      </form>
      <p className="mt-6 text-sm text-muted">
        المفتاح يُنشأ من «الإعدادات ← حسابي» ويعمل مرة واحدة. لا تملكون مفتاحاً؟ يستطيع مسؤول المنصة
        إرسال رابط تعيين كلمة مرور لكم من «الفريق والصلاحيات».
      </p>
      <p className="mt-3 text-center text-sm">
        <Link to="/login" className="text-brand underline">
          العودة إلى الدخول
        </Link>
      </p>
    </AuthLayout>
  );
}
