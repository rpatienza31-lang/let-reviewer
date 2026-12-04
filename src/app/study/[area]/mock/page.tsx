import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { ScoreTrend } from "@/components/charts/score-trend";
import { AreaHeading, LockedNotice } from "@/components/study/area-heading";
import { ResumeBanner } from "@/components/study/mock-client";
import { mockStorageKey } from "@/lib/mock-keys";
import { getOptionalProfile } from "@/lib/auth";
import { FULL_LENGTH, MOCK_SIZES, PASSING_PCT, countPool, getAttempts, getSecondsPerItem, pct, shortDate } from "@/lib/mock";
import { getArea, hasAreaAccess } from "@/lib/study";

export const metadata = { title: "Mock exam" };

export default function MockPage({ params }: PageProps<"/study/[area]/mock">) {
  return (
    <Suspense fallback={<Skeleton lines={4} />}>
      <Mock params={params} />
    </Suspense>
  );
}

async function Mock({ params }: { params: PageProps<"/study/[area]/mock">["params"] }) {
  const { area: areaId } = await params;
  const [profile, area] = await Promise.all([getOptionalProfile(), getArea(areaId)]);
  if (!profile) {
    return (
      <>
        <AreaHeading area={area} mode="Mock exam" hasAccess={false} />
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-6 text-center">
          <p className="font-semibold">Take a timed mock exam and track your scores.</p>
          <p className="text-muted">Create a free account to save your results.</p>
          <Link href="/signup" className="mx-auto min-h-11 rounded-xl bg-brand px-5 py-2.5 font-semibold text-brand-ink">Create free account</Link>
        </div>
      </>
    );
  }
  const [hasAccess, pool, secondsPerItem, attempts] = await Promise.all([
    hasAreaAccess(areaId),
    countPool(areaId),
    getSecondsPerItem(),
    getAttempts(areaId),
  ]);
  const minutes = (n: number) => Math.round((n * secondsPerItem) / 60);
  const full = Math.min(pool, FULL_LENGTH);
  const sizes = MOCK_SIZES.filter((n) => n < full);

  return (
    <>
      <AreaHeading area={area} mode="Mock exam" hasAccess={hasAccess} />
      {pool === 0 ? (
        <LockedNotice what="Mock exams" />
      ) : (
        <>
          <ResumeBanner storageKey={mockStorageKey(profile.id, areaId)} areaId={areaId} />
          <section aria-labelledby="start-h" className="flex flex-col gap-3">
            <h2 id="start-h" className="font-semibold">Start a mock exam</h2>
            <p className="text-sm text-muted">
              Timed like the real LET: about {secondsPerItem === 60 ? "1 minute" : `${secondsPerItem} seconds`} per item. No feedback until you submit.
              Passing is {PASSING_PCT}%.
            </p>
            <ul className="grid grid-cols-2 gap-3">
              {sizes.map((n) => (
                <li key={n}>
                  <Link href={`/study/${areaId}/mock/take?n=${n}`} className="flex min-h-16 flex-col justify-center rounded-2xl border border-border bg-surface px-4 py-3 hover:border-brand">
                    <span className="text-lg font-bold">{n} items</span>
                    <span className="text-sm text-muted">{minutes(n)} minutes</span>
                  </Link>
                </li>
              ))}
              <li className={sizes.length % 2 === 0 ? "col-span-2" : ""}>
                <Link href={`/study/${areaId}/mock/take?n=${full}`} className="flex min-h-16 flex-col justify-center rounded-2xl bg-brand px-4 py-3 text-brand-ink hover:brightness-110">
                  <span className="text-lg font-bold">{full >= FULL_LENGTH ? "Full-length simulation" : `All ${full} items`}</span>
                  <span className="text-sm opacity-90">{full} items · {minutes(full)} minutes</span>
                </Link>
              </li>
            </ul>
            {!hasAccess && <p className="text-sm text-muted">Free sample: mock exams use the {pool} free items. <Link href="/unlock" className="font-medium text-brand underline">Unlock full access</Link></p>}
          </section>

          {attempts.length > 0 && (
            <section aria-labelledby="hist-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
              <h2 id="hist-h" className="font-semibold">Your mock scores</h2>
              <ScoreTrend
                caption={`Mock exam scores in ${area.name}, oldest to newest`}
                points={attempts.map((a, i) => ({
                  id: a.id,
                  pct: pct(a.score, a.total),
                  label: `#${i + 1} · ${shortDate(a.submitted_at)}`,
                  detail: `${a.score}/${a.total}`,
                }))}
              />
              <ol className="flex flex-col divide-y divide-border" reversed>
                {[...attempts].reverse().map((a) => {
                  const p = pct(a.score, a.total);
                  return (
                    <li key={a.id}>
                      <Link href={`/study/${areaId}/mock/${a.id}`} className="flex min-h-12 items-center justify-between gap-3 py-2">
                        <span className="text-sm">{shortDate(a.submitted_at)} · {a.total} items</span>
                        <span className="flex items-center gap-2">
                          <strong className="tabular-nums">{p}%</strong>
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${p >= PASSING_PCT ? "bg-right/15 text-right" : "bg-sun/30 text-text"}`}>
                            {p >= PASSING_PCT ? "Passed" : "Below 75"}
                          </span>
                          <span aria-hidden="true" className="text-muted">›</span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
        </>
      )}
    </>
  );
}
