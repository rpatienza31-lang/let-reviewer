import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { OfflineBadge } from "@/components/offline-badge";
import { requireOnboardedProfile } from "@/lib/auth";
import { areaIdsFor, getAreas, shortAreaName } from "@/lib/study";
import { DeviceSettings } from "./device-settings";

export const metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 pb-10 pt-4">
      <header className="flex min-h-11 items-center justify-between gap-3">
        <Link href="/home" className="flex min-h-11 items-center gap-1 font-semibold text-brand"><span aria-hidden="true">←</span> Home</Link>
        <OfflineBadge />
      </header>
      <h1 className="text-2xl font-bold">Settings</h1>
      <Suspense fallback={<Skeleton lines={3} />}>
        <Account />
      </Suspense>
      <DeviceSettings />
      <form action="/auth/signout" method="post">
        <button className="min-h-12 w-full rounded-xl border border-border bg-surface px-4 font-semibold">Sign out</button>
      </form>
    </main>
  );
}

async function Account() {
  const profile = await requireOnboardedProfile();
  const areas = await getAreas(areaIdsFor(profile));
  const major = areas.find((a) => a.kind === "major");
  return (
    <section aria-labelledby="exam-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
      <h2 id="exam-h" className="text-lg font-semibold">Exam</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Exam</dt>
        <dd className="font-medium">{profile.exam_id === "beed" ? "BEEd (Elementary)" : "BSEd (Secondary)"}</dd>
        {major && (
          <>
            <dt className="text-muted">Major</dt>
            <dd className="font-medium">{shortAreaName(major)}</dd>
          </>
        )}
        <dt className="text-muted">Email</dt>
        <dd className="break-all font-medium">{profile.email}</dd>
      </dl>
      <Link href="/onboarding" className="min-h-11 self-start py-2 text-sm font-semibold text-brand underline">Change exam or major</Link>
    </section>
  );
}
