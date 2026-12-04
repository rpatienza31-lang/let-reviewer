import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { AccuracyBars } from "@/components/charts/accuracy-bars";
import { ScoreTrend } from "@/components/charts/score-trend";
import { OfflineBadge } from "@/components/offline-badge";
import { requireOnboardedProfile } from "@/lib/auth";
import { getAttempts, pct, shortDate } from "@/lib/mock";
import { createClient } from "@/lib/supabase/server";
import { areaIdsFor, getAreas, getMyAreaProgress, shortAreaName } from "@/lib/study";

export const metadata = { title: "Stats" };

export default function StatsPage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 pb-10 pt-4">
      <header className="flex min-h-11 items-center justify-between gap-3">
        <Link href="/home" className="flex min-h-11 items-center gap-1 font-semibold text-brand"><span aria-hidden="true">←</span> Home</Link>
        <OfflineBadge />
      </header>
      <h1 className="text-2xl font-bold">My stats</h1>
      <Suspense fallback={<Skeleton lines={5} />}>
        <Stats />
      </Suspense>
    </main>
  );
}

type Summary = { streak: number; active_days: number; total_seconds: number; today_seconds: number; total_answers: number };

function hoursMinutes(sec: number) {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

async function Stats() {
  const profile = await requireOnboardedProfile();
  const areaIds = areaIdsFor(profile);
  const supabase = await createClient();
  const [areas, areaProgress, attempts, summaryRes, topicRes, topicsRes] = await Promise.all([
    getAreas(areaIds),
    getMyAreaProgress(),
    getAttempts(),
    supabase.rpc("my_study_summary").single<Summary>(),
    supabase.rpc("my_topic_progress"),
    supabase.from("topics").select("id, name").in("area_id", areaIds),
  ]);
  const summary: Summary = summaryRes.data ?? { streak: 0, active_days: 0, total_seconds: 0, today_seconds: 0, total_answers: 0 };
  const topicProgress = (topicRes.data ?? []) as { area_id: string; topic_id: string | null; answered: number; correct: number }[];
  const topicName = new Map((topicsRes.data ?? []).map((t) => [t.id as string, t.name as string]));
  const itemsAnswered = areaIds.reduce((n, id) => n + (areaProgress.get(id)?.answered ?? 0), 0);
  const myAttempts = attempts.filter((a) => areaIds.includes(a.area_id));

  const tiles = [
    { label: "Day streak", value: `${summary.streak}`, note: summary.streak ? "days in a row 🔥" : "Study today to start one" },
    { label: "Study time", value: hoursMinutes(summary.total_seconds), note: `${hoursMinutes(summary.today_seconds)} today` },
    { label: "Items practiced", value: `${itemsAnswered}`, note: `${summary.total_answers} answers in all` },
    { label: "Mock exams", value: `${myAttempts.length}`, note: myAttempts.length ? `last: ${pct(myAttempts.at(-1)!.score, myAttempts.at(-1)!.total)}%` : "none yet" },
  ];

  return (
    <>
      <ul className="grid grid-cols-2 gap-3" aria-label="Summary">
        {tiles.map((t) => (
          <li key={t.label} className="rounded-2xl border border-border bg-surface p-4">
            <p className="text-sm text-muted">{t.label}</p>
            <p className="text-3xl font-bold tabular-nums">{t.value}</p>
            <p className="text-xs text-muted">{t.note}</p>
          </li>
        ))}
      </ul>

      <section aria-labelledby="area-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <h2 id="area-h" className="font-semibold">Practice accuracy by subject</h2>
        {itemsAnswered === 0 ? (
          <p className="text-sm text-muted">Answer some Practice items to see your accuracy here.</p>
        ) : (
          <AccuracyBars
            label="Accuracy by subject"
            rows={areas.map((a) => ({ id: a.id, label: a.name, correct: areaProgress.get(a.id)?.correct ?? 0, answered: areaProgress.get(a.id)?.answered ?? 0 }))}
          />
        )}
      </section>

      {areas.map((a) => {
        const rows = topicProgress
          .filter((t) => t.area_id === a.id)
          .map((t) => ({ id: t.topic_id ?? "none", label: topicName.get(t.topic_id ?? "") ?? "Other", correct: t.correct, answered: t.answered }));
        const areaAttempts = myAttempts.filter((m) => m.area_id === a.id);
        if (!rows.length && !areaAttempts.length) return null;
        return (
          <section key={a.id} aria-labelledby={`s-${a.id}`} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5">
            <h2 id={`s-${a.id}`} className="text-lg font-semibold">{a.name}</h2>
            {rows.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-muted">Topics, weakest first</h3>
                <AccuracyBars label={`${shortAreaName(a)} topic accuracy`} rows={rows} limit={6} />
              </div>
            )}
            {areaAttempts.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-muted">Mock exam scores</h3>
                <ScoreTrend
                  caption={`Mock exam scores in ${a.name}, oldest to newest`}
                  points={areaAttempts.map((m, i) => ({ id: m.id, pct: pct(m.score, m.total), label: `#${i + 1} · ${shortDate(m.submitted_at)}`, detail: `${m.score}/${m.total}` }))}
                />
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
