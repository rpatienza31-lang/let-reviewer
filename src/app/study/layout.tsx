import Link from "next/link";
import { Suspense } from "react";
import { OfflineBadge } from "@/components/offline-badge";
import { AreaTabs } from "@/components/study/area-tabs";
import { StudyTimer } from "@/components/study-timer";

export default function StudyLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-5 pb-10 pt-4">
      <StudyTimer />
      <header className="flex min-h-11 items-center justify-between gap-3">
        <Link href="/home" className="flex min-h-11 items-center gap-1 font-semibold text-brand">
          <span aria-hidden="true">←</span> Home
        </Link>
        <OfflineBadge />
      </header>
      <Suspense fallback={<div className="h-12" />}>
        <AreaTabs />
      </Suspense>
      {children}
    </main>
  );
}
