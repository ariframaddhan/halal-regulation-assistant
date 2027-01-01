import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import UnofficialNotice from "@/components/UnofficialNotice";
import { PREFERENCES_SCRIPT } from "@/lib/preferences-script";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Halal Regulation Assistant",
  description: "Assistant for navigating halal regulations",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      suppressHydrationWarning // the script below changes its attributes
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: PREFERENCES_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <UnofficialNotice position="top" />
        {children}
      </body>
    </html>
  );
}
