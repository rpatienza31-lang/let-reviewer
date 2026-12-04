import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { AreaHeading, LockedNotice } from "@/components/study/area-heading";
import { getOptionalProfile } from "@/lib/auth";
import { getArea, getContentCounts, getLessons, getTopics, hasAreaAccess } from "@/lib/study";
import type { Lesson } from "@/lib/study-types";

export const metadata = { title: "Learn" };

export default function LearnPage({ params }: PageProps<"/study/[area]/learn">) {
  return (
    <Suspense fallback={<Skeleton lines={4} />}>
      <Learn params={params} />
    </Suspense>
  );
}

async function Learn({ params }: { params: PageProps<"/study/[area]/learn">["params"] }) {
  const { area: areaId } = await params;
  const [profile, area, topics, lessons, counts] = await Promise.all([
    getOptionalProfile(),
    getArea(areaId),
    getTopics(areaId),
    getLessons(areaId),
    getContentCounts(),
  ]);
  const hasAccess = profile ? await hasAreaAccess(areaId) : false;
  const locked = Math.max(0, (counts.get(areaId)?.lessons ?? 0) - lessons.length);

  // Group by topic, in topic order; lessons without a topic come last.
  const groups: { name: string; lessons: Lesson[] }[] = [];
  for (const t of topics) {
    const ls = lessons.filter((l) => l.topic_id === t.id);
    if (ls.length) groups.push({ name: t.name, lessons: ls });
  }
  const loose = lessons.filter((l) => !l.topic_id || !topics.some((t) => t.id === l.topic_id));
  if (loose.length) groups.push({ name: groups.length ? "More lessons" : "Lessons", lessons: loose });

  return (
    <>
      <AreaHeading area={area} mode="Learn" hasAccess={hasAccess} />
      {lessons.length === 0 ? (
        <LockedNotice what="Lessons" />
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map((g) => (
            <section key={g.name} aria-labelledby={`g-${g.name}`} className="flex flex-col gap-2">
              <h2 id={`g-${g.name}`} className="text-sm font-semibold uppercase tracking-wide text-muted">{g.name}</h2>
              <ul className="flex flex-col gap-2">
                {g.lessons.map((l) => (
                  <li key={l.id}>
                    <Link
                      href={`/study/${areaId}/learn/${l.id}`}
                      className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 hover:border-brand"
                    >
                      <span lang={l.lang === "fil" ? "fil" : "en"} className="font-semibold">{l.title}</span>
                      <span className="shrink-0 text-sm text-muted">{l.points.length} points</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {locked > 0 && (
            <p className="rounded-xl bg-sun/25 px-4 py-3 text-sm">
              <strong>{locked} more lesson{locked === 1 ? "" : "s"}</strong> come with full access.{" "}
              <Link href="/unlock" className="font-semibold text-brand underline">See plans</Link>
            </p>
          )}
        </div>
      )}
    </>
  );
}
