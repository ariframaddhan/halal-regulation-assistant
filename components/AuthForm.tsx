"use client";

import Link from "next/link";
import { useState, type FormEvent, type InputHTMLAttributes } from "react";
import SiteLogo from "@/components/SiteLogo";
import { authClient } from "@/lib/auth/client";

type Mode = "login" | "register" | "forgot";
type Step = "form" | "verify" | "reset"; // the last two ask for the code sent by email

const titles: Record<Mode, string> = {
  login: "Masuk",
  register: "Daftar akun",
  forgot: "Lupa kata sandi",
};

const intros: Record<Mode, string> = {
  login: "Masuk untuk bertanya lebih banyak dan membuka riwayat Anda di perangkat lain.",
  register: "Buat akun untuk bertanya lebih banyak dan menyimpan riwayat pertanyaan Anda.",
  forgot: "Kami akan mengirim kode ke email Anda untuk membuat kata sandi baru.",
};

const messages: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Email atau kata sandi salah.",
  INVALID_EMAIL: "Alamat email tidak valid.",
  PASSWORD_TOO_SHORT: "Kata sandi minimal 8 karakter.",
  PASSWORD_TOO_LONG: "Kata sandi terlalu panjang.",
  USER_ALREADY_EXISTS: "Email ini sudah terdaftar. Silakan masuk.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Email ini sudah terdaftar. Silakan masuk.",
  INVALID_OTP: "Kode salah. Periksa kembali email Anda.",
  OTP_EXPIRED: "Kode sudah kedaluwarsa. Minta kode baru.",
  TOO_MANY_ATTEMPTS: "Terlalu banyak percobaan. Minta kode baru.",
};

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

function explain(error: NonNullable<AuthError>) {
  if (error.status === 429) return "Terlalu banyak percobaan. Coba lagi beberapa saat lagi.";
  return messages[error.code ?? ""] ?? "Terjadi kesalahan. Silakan coba lagi.";
}

const link = "font-medium text-blue-700 hover:underline dark:text-blue-300";

function Field({ label, hint, ...input }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block text-sm font-medium">
      {label}
      <input
        required
        {...input}
        className="mt-1 block w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-base font-normal focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:border-zinc-700"
      />
      {hint && <span className="mt-1 block text-xs font-normal text-zinc-600 dark:text-zinc-400">{hint}</span>}
    </label>
  );
}

export default function AuthForm({ mode }: { mode: Mode }) {
  const [step, setStep] = useState<Step>("form");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
      setError("Tidak dapat terhubung ke server.");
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
    else setNotice("Kode baru sudah dikirim.");
  }

  const waiting = step !== "form";
  const label = waiting
    ? step === "verify" ? "Verifikasi" : "Simpan kata sandi"
    : { login: "Masuk", register: "Daftar", forgot: "Kirim kode" }[mode];

  return (
    <>
      <header className="px-4 pt-4">
        <div className="w-fit">
          <SiteLogo />
        </div>
      </header>
      <main className="m-auto w-full max-w-sm px-4 py-10">
        <h1 className="text-2xl font-bold">
          {step === "verify" ? "Verifikasi email" : step === "reset" ? "Kata sandi baru" : titles[mode]}
        </h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">
          {waiting
            ? `Masukkan kode yang dikirim ke ${email}. Periksa juga folder spam.${
                mode === "register" ? " Jika tidak ada kode, email ini mungkin sudah terdaftar." : ""
              }`
            : intros[mode]}
        </p>

        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            run(submit);
          }}
          className="mt-6 space-y-4"
        >
          {!waiting && mode === "register" && (
            <Field label="Nama" name="name" autoComplete="name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          )}
          {!waiting && (
            <Field label="Email" name="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          )}
          {waiting && (
            <Field label="Kode" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
          )}
          {(step === "reset" || (!waiting && mode !== "forgot")) && (
            <Field
              label={step === "reset" ? "Kata sandi baru" : "Kata sandi"}
              name="password"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={mode === "login" ? undefined : 8}
              maxLength={128}
              hint={mode === "login" ? undefined : "Minimal 8 karakter."}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}

          <div aria-live="polite" className="text-sm">
            {error && <p className="text-red-600 dark:text-red-400">{error}</p>}
            {notice && <p>{notice}</p>}
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:opacity-50"
          >
            {busy ? "Memproses..." : label}
          </button>
        </form>

        <div className="mt-6 space-y-2 text-sm">
          {waiting && (
            <button type="button" disabled={busy} onClick={() => run(resend)} className={link}>
              Kirim ulang kode
            </button>
          )}
          {!waiting && mode === "login" && (
            <>
              <p><Link href="/lupa-sandi" className={link}>Lupa kata sandi?</Link></p>
              <p>Belum punya akun? <Link href="/daftar" className={link}>Daftar</Link></p>
            </>
          )}
          {mode !== "login" && (
            <p>Sudah punya akun? <Link href="/masuk" className={link}>Masuk</Link></p>
          )}
        </div>
      </main>
    </>
  );
}
