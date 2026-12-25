import type { Metadata } from "next";
import AuthForm from "@/components/AuthForm";

export const metadata: Metadata = { title: "Lupa kata sandi - Halal Regulation Assistant" };

export default function Page() {
  return <AuthForm mode="forgot" />;
}
