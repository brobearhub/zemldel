import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  robots: { index: false, follow: true },
  title: "Способ входа недоступен — Земледел",
};

export default function SignInUnavailableLayout({ children }: { children: ReactNode }) {
  return children;
}
