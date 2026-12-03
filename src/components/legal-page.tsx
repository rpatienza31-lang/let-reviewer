import type { ReactNode } from "react";
import Link from "next/link";
import { APP } from "@/config/app";
import { SiteFooter } from "./site-footer";

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-5 py-10">
        <Link href="/" className="text-lg font-bold text-brand">{APP.name}</Link>
        <h1 className="text-2xl font-bold">{title}</h1>
        <p className="rounded-xl bg-sun/30 px-4 py-3 text-sm">
          Draft placeholder — the final text will be supplied by {APP.owner} before launch.
        </p>
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
