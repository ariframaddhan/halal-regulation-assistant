"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type FormEvent, type InputHTMLAttributes } from "react";
import PreferenceButtons from "@/components/PreferenceButtons";
import SiteLogo from "@/components/SiteLogo";
import { authClient } from "@/lib/auth/client";
import { useLanguage } from "@/lib/preferences";

type Mode = "login" | "register" | "forgot";
type Step = "form" | "verify" | "reset"; // the last two ask for the code sent by email

const id = {
  titles: { login: "Masuk", register: "Daftar akun", forgot: "Lupa kata sandi" },
  intros: {
    login: "Masuk untuk bertanya lebih banyak dan membuka riwayat Anda di perangkat lain.",
    register: "Buat akun untuk bertanya lebih banyak dan menyimpan riwayat pertanyaan Anda.",
    forgot: "Kami akan mengirim kode ke email Anda untuk membuat kata sandi baru.",
  },
  submit: { login: "Masuk", register: "Daftar", forgot: "Kirim kode" },
  errors: {
    INVALID_EMAIL_OR_PASSWORD: "Email atau kata sandi salah.",
    INVALID_EMAIL: "Alamat email tidak valid.",
    PASSWORD_TOO_SHORT: "Kata sandi minimal 8 karakter.",
    PASSWORD_TOO_LONG: "Kata sandi terlalu panjang.",
    USER_ALREADY_EXISTS: "Email ini sudah terdaftar. Silakan masuk.",
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Email ini sudah terdaftar. Silakan masuk.",
    INVALID_OTP: "Kode salah. Periksa kembali email Anda.",
    OTP_EXPIRED: "Kode sudah kedaluwarsa. Minta kode baru.",
    TOO_MANY_ATTEMPTS: "Terlalu banyak percobaan. Minta kode baru.",
  } as Record<string, string>,
  // Google sign-in reports a failure in the address of the page it returns to: /masuk?error=...
  googleErrors: {
    access_denied: "Masuk dengan Google dibatalkan.",
    account_not_linked:
      "Email ini sudah terdaftar dengan kata sandi. Silakan masuk dengan email dan kata sandi.",
  } as Record<string, string>,
  googleFailed: "Gagal masuk dengan Google. Silakan coba lagi.",
  tooMany: "Terlalu banyak percobaan. Coba lagi beberapa saat lagi.",
  failed: "Terjadi kesalahan. Silakan coba lagi.",
  offline: "Tidak dapat terhubung ke server.",
  verifyTitle: "Verifikasi email",
  codeSent: (email: string) => `Masukkan kode yang dikirim ke ${email}. Periksa juga folder spam.`,
  noCode: "Jika tidak ada kode, email ini mungkin sudah terdaftar.",
  codeResent: "Kode baru sudah dikirim.",
  google: "Lanjutkan dengan Google",
  or: "atau",
  name: "Nama",
  code: "Kode",
  password: "Kata sandi",
  newPassword: "Kata sandi baru",
  passwordHint: "Minimal 8 karakter.",
  verify: "Verifikasi",
  savePassword: "Simpan kata sandi",
  busy: "Memproses...",
  resend: "Kirim ulang kode",
  forgotLink: "Lupa kata sandi?",
  noAccount: "Belum punya akun?",
  haveAccount: "Sudah punya akun?",
};

const en: typeof id = {
  titles: { login: "Log in", register: "Create an account", forgot: "Forgot password" },
  intros: {
    login: "Log in to ask more questions and open your history on other devices.",
    register: "Create an account to ask more questions and save your question history.",
    forgot: "We will email you a code to set a new password.",
  },
  submit: { login: "Log in", register: "Sign up", forgot: "Send code" },
  errors: {
    INVALID_EMAIL_OR_PASSWORD: "Wrong email or password.",
    INVALID_EMAIL: "This email address is not valid.",
    PASSWORD_TOO_SHORT: "The password needs at least 8 characters.",
    PASSWORD_TOO_LONG: "The password is too long.",
    USER_ALREADY_EXISTS: "This email already has an account. Please log in.",
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "This email already has an account. Please log in.",
    INVALID_OTP: "Wrong code. Check your email again.",
    OTP_EXPIRED: "The code has expired. Request a new one.",
    TOO_MANY_ATTEMPTS: "Too many attempts. Request a new code.",
  },
  googleErrors: {
    access_denied: "Google sign-in was cancelled.",
    account_not_linked:
      "This email already has an account with a password. Please log in with your email and password.",
  },
  googleFailed: "Google sign-in failed. Please try again.",
  tooMany: "Too many attempts. Try again in a moment.",
  failed: "Something went wrong. Please try again.",
  offline: "Could not reach the server.",
  verifyTitle: "Verify your email",
  codeSent: (email) => `Enter the code sent to ${email}. Check your spam folder too.`,
  noCode: "If there is no code, this email may already have an account.",
  codeResent: "A new code has been sent.",
  google: "Continue with Google",
  or: "or",
  name: "Name",
  code: "Code",
  password: "Password",
  newPassword: "New password",
  passwordHint: "At least 8 characters.",
  verify: "Verify",
  savePassword: "Save password",
  busy: "Processing...",
  resend: "Send the code again",
  forgotLink: "Forgot your password?",
  noAccount: "No account yet?",
  haveAccount: "Already have an account?",
};

const texts = { id, en };

const noSubscription = () => () => {};

/** The code of a failed Google sign-in, or null when there is none. */
function useGoogleError() {
  const query = useSyncExternalStore(noSubscription, () => window.location.search, () => "");
  return new URLSearchParams(query).get("error");
}

type AuthError = { code?: string; status?: number } | null | undefined;

// The client throws when the server refuses a request; return that error like any other.
// Without that field there was no response at all, which run() reports.
async function call(request: Promise<{ error: AuthError }>): Promise<AuthError> {
  try {
    return (await request).error;
  } catch (error) {
    // The thrown error renames the server's code; the original is in its "error" field.
    if (error instanceof Error && "error" in error) return error.error as AuthError;
    throw error;
  }
}

const link = "font-medium text-brand-600 hover:underline dark:text-brand-300";

function Field({ label, hint, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block text-sm font-medium">
      {label}
      <input
        required
        {...input}
        className="mt-1 block w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-base font-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-focus dark:border-zinc-700"
      />
      {hint && <span className="mt-1 block text-xs font-normal text-zinc-600 dark:text-zinc-400">{hint}</span>}
    </label>
  );
}

function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="size-5">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function AuthForm({ mode }: { mode: Mode }) {
  const t = texts[useLanguage()];
  const [step, setStep] = useState<Step>("form");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const googleCode = useGoogleError();
  const googleError = googleCode && (t.googleErrors[googleCode] ?? t.googleFailed);

  // The page's own metadata is in Indonesian.
  useEffect(() => {
    document.title = `${t.titles[mode]} - Halal Regulation Assistant`;
  }, [t, mode]);

  function explain(error: NonNullable<AuthError>) {
    if (error.status === 429) return t.tooMany;
    return t.errors[error.code ?? ""] ?? t.failed;
  }

  // A full reload, so the page starts with the new session.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  const finish = () => window.location.assign("/");

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch {
      setError(t.offline);
    } finally {
      setBusy(false);
    }
  }

  const sendCode = (type: "email-verification" | "forget-password") =>
    call(authClient.emailOtp.sendVerificationOtp({ email, type }));

  async function login() {
    const failure = await call(authClient.signIn.email({ email, password }));
    if (failure?.code === "EMAIL_NOT_VERIFIED") setStep("verify"); // the server has sent a new code
    else if (failure) setError(explain(failure));
    else finish();
  }

  // Logs in, or creates the account the first time. On success the browser leaves for Google, which
  // returns to the main page; the auth client there turns the verifier in the address into a session.
  async function google() {
    const { origin } = window.location;
    const failure = await call(
      authClient.signIn.social({
        provider: "google",
        callbackURL: `${origin}/`,
        errorCallbackURL: `${origin}/masuk`,
      }),
    );
    if (failure) setError(explain(failure));
  }

  async function submit() {
    if (step === "verify") {
      const failure = await call(authClient.emailOtp.verifyEmail({ email, otp: code.trim() }));
      if (failure) setError(explain(failure));
      else await login();
      return;
    }
    if (step === "reset") {
      const failure = await call(
        authClient.emailOtp.resetPassword({ email, otp: code.trim(), password }),
      );
      if (failure) setError(explain(failure));
      else await login();
      return;
    }
    if (mode === "login") return login();
    if (mode === "register") {
      const failure = await call(authClient.signUp.email({ name: name.trim(), email, password }));
      if (failure) setError(explain(failure));
      else setStep("verify");
      return;
    }
    const failure = await sendCode("forget-password");
    if (failure) setError(explain(failure));
    else setStep("reset");
  }

  async function resend() {
    const failure = await sendCode(step === "reset" ? "forget-password" : "email-verification");
    if (failure) setError(explain(failure));
    else setNotice(t.codeResent);
  }

  const waiting = step !== "form";
  const label = waiting
    ? step === "verify" ? t.verify : t.savePassword
    : t.submit[mode];

  return (
    <>
      <header className="flex items-start justify-between px-4 pt-4">
        <SiteLogo />
        <PreferenceButtons />
      </header>
      <main className="m-auto w-full max-w-sm px-4 py-10">
        <h1 className="text-2xl font-bold">
          {step === "verify" ? t.verifyTitle : step === "reset" ? t.newPassword : t.titles[mode]}
        </h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          {waiting
            ? `${t.codeSent(email)}${mode === "register" ? ` ${t.noCode}` : ""}`
            : t.intros[mode]}
        </p>

        {!waiting && mode !== "forgot" && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(google)}
              className="mt-6 flex w-full items-center justify-center gap-3 rounded-lg border border-zinc-300 px-4 py-2 font-medium hover:bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <GoogleLogo />
              {t.google}
            </button>
            <div className="mt-6 flex items-center gap-3 text-sm text-zinc-600 before:h-px before:flex-1 before:bg-zinc-300 after:h-px after:flex-1 after:bg-zinc-300 dark:text-zinc-400 dark:before:bg-zinc-700 dark:after:bg-zinc-700">
              {t.or}
            </div>
          </>
        )}

        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            run(submit);
          }}
          className="mt-6 space-y-4"
        >
          {!waiting && mode === "register" && (
            <Field label={t.name} name="name" autoComplete="name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          )}
          {!waiting && (
            <Field label="Email" name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          )}
          {waiting && (
            <Field label={t.code} name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
          )}
          {(step === "reset" || (!waiting && mode !== "forgot")) && (
            <Field
              label={step === "reset" ? t.newPassword : t.password}
              name="password"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={mode === "login" ? undefined : 8}
              maxLength={128}
              hint={mode === "login" ? undefined : t.passwordHint}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}

          <div aria-live="polite" className="text-sm">
            {(error || (googleError && !waiting && !busy)) && (
              <p className="text-red-600 dark:text-red-400">{error || googleError}</p>
            )}
            {notice && <p>{notice}</p>}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 disabled:opacity-50"
          >
            {busy ? t.busy : label}
          </button>
        </form>

        <div className="mt-6 space-y-2 text-sm">
          {waiting && (
            <button type="button" disabled={busy} onClick={() => run(resend)} className={link}>
              {t.resend}
            </button>
          )}
          {!waiting && mode === "login" && (
            <>
              <p><Link href="/lupa-sandi" className={link}>{t.forgotLink}</Link></p>
              <p>{t.noAccount} <Link href="/daftar" className={link}>{t.submit.register}</Link></p>
            </>
          )}
          {mode !== "login" && (
            <p>{t.haveAccount} <Link href="/masuk" className={link}>{t.submit.login}</Link></p>
          )}
        </div>
      </main>
    </>
  );
}
