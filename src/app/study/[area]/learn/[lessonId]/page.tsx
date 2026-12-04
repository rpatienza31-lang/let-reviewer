import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { TrackLastVisit } from "@/components/last-visit";
import { getArea, getLessons, shortAreaName } from "@/lib/study";

export const metadata = { title: "Lesson" };

export default function LessonPage({ params }: PageProps<"/study/[area]/learn/[lessonId]">) {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <LessonView params={params} />
    </Suspense>
  );
}

async function LessonView({ params }: { params: PageProps<"/study/[area]/learn/[lessonId]">["params"] }) {
  const { area: areaId, lessonId } = await params;
  const [area, lessons] = await Promise.all([getArea(areaId), getLessons(areaId)]);
  const n = lessons.findIndex((l) => l.id === lessonId);
  if (n < 0) notFound(); // not published, not in this area, or not in the user's plan
  const lesson = lessons[n];
  const prev = lessons[n - 1];
  const next = lessons[n + 1];
  const lang = lesson.lang === "fil" ? "fil" : "en";

  return (
    <article className="flex select-none flex-col gap-4" lang={lang}>
      <TrackLastVisit label={`${shortAreaName(area)} · ${lesson.title}`} />
      <Link href={`/study/${areaId}/learn`} className="min-h-11 self-start py-2 text-sm font-medium text-brand underline">
        All lessons
      </Link>
      <h1 className="text-2xl font-bold leading-tight">{lesson.title}</h1>
      <ol className="flex flex-col gap-3">
        {lesson.points.map((p, i) => (
          <li key={i} className="flex gap-3 rounded-2xl border border-border bg-surface p-4 leading-relaxed">
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">
              {i + 1}
            </span>
            <p>{p}</p>
          </li>
        ))}
      </ol>
      {lesson.exam_tip && (
        <aside aria-label="Exam tip" className="rounded-2xl border-2 border-sun bg-sun/15 p-4">
          <p className="font-bold">Exam tip</p>
          <p className="mt-1 leading-relaxed">{lesson.exam_tip}</p>
        </aside>
      )}
      <nav aria-label="Lessons" className="mt-2 grid grid-cols-2 gap-3">
        {prev ? (
          <Link href={`/study/${areaId}/learn/${prev.id}`} className="flex min-h-14 flex-col justify-center rounded-xl border border-border bg-surface px-3 py-2 text-sm">
            <span className="text-muted">← Previous</span>
            <span className="line-clamp-1 font-semibold">{prev.title}</span>
          </Link>
        ) : <span />}
        {next ? (
          <Link href={`/study/${areaId}/learn/${next.id}`} className="flex min-h-14 flex-col justify-center rounded-xl bg-brand px-3 py-2 text-right text-sm text-brand-ink">
            <span className="opacity-90">Next →</span>
            <span className="line-clamp-1 font-semibold">{next.title}</span>
          </Link>
        ) : (
          <Link href={`/study/${areaId}/practice`} className="flex min-h-14 items-center justify-end rounded-xl bg-brand px-3 py-2 text-sm font-semibold text-brand-ink">
            Practice this area →
          </Link>
        )}
      </nav>
    </article>
  );
}
