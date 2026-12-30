"use client";

import Link from "next/link";
import { useState } from "react";
import PreferenceButtons from "@/components/PreferenceButtons";
import { authClient } from "@/lib/auth/client";
import { useLanguage } from "@/lib/preferences";

const texts = {
  id: {
    label: "Akun",
    login: "Masuk",
    register: "Daftar",
    logout: "Keluar",
    employee: "Pegawai BPJPH",
    logoutFailed: "Gagal keluar. Silakan coba lagi.",
  },
  en: {
    label: "Account",
    login: "Log in",
    register: "Sign up",
    logout: "Log out",
    employee: "BPJPH employee",
    logoutFailed: "Could not log out. Please try again.",
  },
};

const button =
  "rounded-lg px-3 py-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const outlined = `${button} border border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900`;

type Props = {
  user: { name: string; email: string } | null;
  isPending: boolean;
  isEmployee: boolean;
};

/** The bar at the top right: log in and register or who is logged in, then language and theme. */
export default function AccountNav({ user, isPending, isEmployee }: Props) {
  const t = texts[useLanguage()];
  const [leaving, setLeaving] = useState(false);

  async function logout() {
    setLeaving(true);
    try {
      const { error } = await authClient.signOut();
      if (error) throw error;
    } catch {
      setLeaving(false);
      window.alert(t.logoutFailed);
      return;
    }
    // A full reload, so nothing of this account stays on the page.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/");
  }

  return (
    <header className="sticky top-(--notice-height) z-10 bg-background">
      <nav
        aria-label={t.label}
        className="flex h-14 items-center justify-end gap-2 pr-4 pl-16 text-sm font-medium"
      >
        {!isPending && !user && (
          <>
            <Link href="/masuk" className={outlined}>
              {t.login}
            </Link>
            <Link href="/daftar" className={`${button} bg-brand-600 text-white hover:bg-brand-700`}>
              {t.register}
            </Link>
          </>
        )}
        {user && (
          <>
            {isEmployee && (
              <span className="hidden shrink-0 rounded-full bg-brand-50 px-2.5 py-1 text-xs text-brand-600 dark:bg-brand-950 sm:inline dark:text-brand-300">
                {t.employee}
              </span>
            )}
            <span title={user.email} className="min-w-0 truncate">
              {user.name || user.email}
            </span>
            <button type="button" onClick={logout} disabled={leaving} className={`${outlined} shrink-0 disabled:opacity-50`}>
              {t.logout}
            </button>
          </>
        )}
        <PreferenceButtons />
      </nav>
    </header>
  );
}
