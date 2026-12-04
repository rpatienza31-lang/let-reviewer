import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { OfflineBadge } from "@/components/offline-badge";
import { ContinueButton } from "@/components/last-visit";
import { requireOnboardedProfile } from "@/lib/auth";
import { areaIdsFor, getAreas, getContentCounts, getMyAreaProgress, hasAreaAccess, shortAreaName } from "@/lib/study";
import { APP } from "@/config/app";

export const metadata = { title: "Home" };

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-6">
      <header className="flex items-center justify-between gap-3">
        <p className="text-lg font-bold text-brand">{APP.name}</p>
        <div className="flex items-center gap-1">
          <OfflineBadge />
          <Link href="/stats" className="flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-brand">Stats</Link>
          <form action="/auth/signout" method="post">
            <button className="min-h-11 rounded-xl px-3 text-sm font-medium text-muted hover:text-text">Sign out</button>
          </form>
        </div>
      </header>
      <Suspense fallback={<Skeleton lines={4} />}>
        <HomeContent />
      </Suspense>
    </main>
  );
}

async function HomeContent() {
  const profile = await requireOnboardedProfile();
  const areaIds = areaIdsFor(profile);
  const [areas, counts, progress, access] = await Promise.all([
    getAreas(areaIds),
    getContentCounts(),
    getMyAreaProgress(),
    Promise.all(areaIds.map(async (id) => [id, await hasAreaAccess(id)] as const)).then((e) => new Map(e)),
  ]);
  const weakTotal = areaIds.reduce((n, id) => n + (progress.get(id)?.weak ?? 0), 0);
  const anyAccess = [...access.values()].some(Boolean);
  const major = areas.find((a) => a.kind === "major");

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold">
          {profile.exam_id === "beed" ? "BEEd" : "BSEd"}
          {major ? ` · ${shortAreaName(major)}` : ""}
        </h1>
        <Link href="/onboarding" className="min-h-11 py-2 text-sm font-semibold text-brand underline">Change exam or major</Link>
      </div>

      <ContinueButton allowedPrefixes={[...areaIds.map((id) => `/study/${id}/`), "/study/weak"]} />

      {!anyAccess && (
        <Link href="/unlock" className="flex items-center justify-between gap-3 rounded-2xl border-2 border-sun bg-sun/15 px-5 py-4">
          <span>
            <span className="block font-semibold">You’re on the free sample</span>
            <span className="block text-sm text-muted">20 Prof Ed questions and 2 lessons. Unlock everything for your exam.</span>
          </span>
          <span aria-hidden="true" className="text-2xl">→</span>
        </Link>
      )}

      <ul className="flex flex-col gap-3" aria-label="Your subjects">
        {areas.map((a) => {
          const c = counts.get(a.id);
          const full = access.get(a.id);
          const total = (full ? c?.items : c?.free_items) ?? 0;
          const p = progress.get(a.id);
          const answered = Math.min(p?.answered ?? 0, total);
          const pctDone = total ? Math.round((answered / total) * 100) : 0;
          const pctRight = p?.answered ? Math.round((p.correct / p.answered) * 100) : null;
          return (
            <li key={a.id} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-lg font-semibold">{a.name}</h2>
                {!full && <span className="shrink-0 rounded-full bg-sun px-2 py-0.5 text-xs font-semibold text-[#121a33]">{total ? "Free sample" : "Locked"}</span>}
              </div>
              <div
                className="mt-3 h-3 overflow-hidden rounded-full bg-brand-soft"
                role="progressbar"
                aria-label={`${a.name} progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pctDone}
              >
                <div className="h-full rounded-full bg-brand" style={{ width: `${pctDone}%` }} />
              </div>
              <p className="mt-2 text-sm text-muted">
                {total === 0 ? (
                  <>{c?.items ?? 0} items with <Link href="/unlock" className="font-semibold text-brand underline">full access</Link></>
                ) : (
                  <>
                    {answered} of {total} items answered
                    {pctRight !== null && <> · <strong className="text-text">{pctRight}% correct</strong></>}
                  </>
                )}
              </p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <AreaLink href={`/study/${a.id}/learn`}>Learn</AreaLink>
                <AreaLink href={`/study/${a.id}/practice`} primary>Practice</AreaLink>
                <AreaLink href={`/study/${a.id}/flashcards`}>Cards</AreaLink>
              </div>
            </li>
          );
        })}
      </ul>

      <section className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm" aria-labelledby="weak-h">
        <div>
          <h2 id="weak-h" className="text-lg font-semibold">My weak items</h2>
          <p className="text-sm text-muted">
            {weakTotal === 0 ? "Nothing to retake. Items you miss will show up here." : `${weakTotal} item${weakTotal === 1 ? "" : "s"} to retake`}
          </p>
        </div>
        {weakTotal > 0 && (
          <Link href="/study/weak" className="flex min-h-11 shrink-0 items-center rounded-xl bg-wrong px-4 font-semibold text-white">
            Retake my mistakes
          </Link>
        )}
      </section>
    </>
  );
}

function AreaLink({ href, primary, children }: { href: string; primary?: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={`flex min-h-11 items-center justify-center rounded-xl text-sm font-semibold ${
        primary ? "bg-brand text-brand-ink" : "border border-border hover:bg-brand-soft"
      }`}
    >
      {children}
    </Link>
  );
}
