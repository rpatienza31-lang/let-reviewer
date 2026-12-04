import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { AccuracyBars } from "@/components/charts/accuracy-bars";
import { Box, Choice } from "@/components/study/item-parts";
import { requireProfile } from "@/lib/auth";
import { PASSING_PCT, formatDuration, getAttempt, isPassing, pct, shortDate } from "@/lib/mock";
import { getArea, getTopics } from "@/lib/study";
import { LETTERS, type StudyItem } from "@/lib/study-types";

export const metadata = { title: "Mock exam results" };

const FILTERS = [
  { key: "all", label: "All" },
  { key: "wrong", label: "Wrong" },
  { key: "blank", label: "Blank" },
  { key: "flagged", label: "Flagged" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

export default function ResultsPage(props: PageProps<"/study/[area]/mock/[attemptId]">) {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <Results {...props} />
    </Suspense>
  );
}

async function Results({ params, searchParams }: PageProps<"/study/[area]/mock/[attemptId]">) {
  const [{ area: areaId, attemptId }, sp] = await Promise.all([params, searchParams]);
  await requireProfile();
  if (!/^[0-9a-f-]{36}$/i.test(attemptId)) notFound();
  const [attempt, area, topics] = await Promise.all([getAttempt(attemptId), getArea(areaId), getTopics(areaId)]);
  if (!attempt || attempt.area_id !== areaId) notFound();

  const score = pct(attempt.score, attempt.total);
  const passed = isPassing(attempt.score, attempt.total);
  const topicName = new Map(topics.map((t) => [t.id, t.name]));
  const filter: Filter = FILTERS.some((f) => f.key === sp.show) ? (sp.show as Filter) : "all";

  const rows = attempt.item_ids.map((id, n) => {
    const item = attempt.items.get(id);
    const answer = attempt.answers[n];
    return {
      n,
      item,
      answer,
      flagged: attempt.flagged?.[n] ?? false,
      status: !item ? "missing" : answer < 0 ? "blank" : answer === item.answer_index ? "right" : "wrong",
    } as const;
  });
  const counts = {
    wrong: rows.filter((r) => r.status === "wrong").length,
    blank: rows.filter((r) => r.status === "blank").length,
    flagged: rows.filter((r) => r.flagged).length,
  };

  // Score by topic (blank counts as not correct).
  const byTopic = new Map<string, { correct: number; answered: number }>();
  for (const r of rows) {
    if (!r.item) continue;
    const key = r.item.topic_id ?? "none";
    const t = byTopic.get(key) ?? { correct: 0, answered: 0 };
    t.answered += 1;
    if (r.status === "right") t.correct += 1;
    byTopic.set(key, t);
  }

  const shown = rows.filter((r) =>
    filter === "all" ? true : filter === "flagged" ? r.flagged : r.status === filter,
  );

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="text-sm text-muted">Mock exam · {shortDate(attempt.submitted_at)}</p>
        <h1 className="text-2xl font-bold">{area.name}</h1>
      </div>

      <section aria-label="Score" className={`flex flex-col items-center gap-1 rounded-2xl border-2 p-6 text-center ${passed ? "border-right bg-right/5" : "border-sun bg-sun/10"}`}>
        <p className="text-5xl font-bold tabular-nums">{score}%</p>
        <p className="text-lg">{attempt.score} of {attempt.total} correct</p>
        <p className={`mt-1 rounded-full px-3 py-1 text-sm font-semibold ${passed ? "bg-right text-white" : "bg-sun text-[#121a33]"}`}>
          {passed ? `Passed (${PASSING_PCT}% needed) 🎉` : `Below the ${PASSING_PCT}% passing mark — kaya mo ’yan!`}
        </p>
        {attempt.duration_sec != null && (
          <p className="mt-2 text-sm text-muted">
            Time used {formatDuration(attempt.duration_sec)}
            {attempt.time_limit_sec ? ` of ${formatDuration(attempt.time_limit_sec)}` : ""}
            {counts.blank ? ` · ${counts.blank} left blank` : ""}
          </p>
        )}
      </section>

      <div className="grid grid-cols-2 gap-3">
        <Link href={`/study/${areaId}/mock`} className="flex min-h-12 items-center justify-center rounded-xl bg-brand px-4 font-semibold text-brand-ink">Take another</Link>
        <Link href={`/study/${areaId}/practice`} className="flex min-h-12 items-center justify-center rounded-xl border border-border bg-surface px-4 font-semibold">Practice</Link>
      </div>
      {counts.wrong > 0 && (
        <p className="text-sm text-muted">
          {counts.wrong === 1 ? "The 1 item you got wrong was" : `The ${counts.wrong} items you got wrong were`} added to{" "}
          <Link href="/study/weak" className="font-semibold text-brand underline underline-offset-2">My weak items</Link>.
        </p>
      )}

      <section aria-labelledby="topic-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5">
        <h2 id="topic-h" className="font-semibold">Score by topic <span className="font-normal text-muted">(weakest first)</span></h2>
        <AccuracyBars
          label="Score by topic"
          rows={[...byTopic].map(([id, t]) => ({ id, label: topicName.get(id) ?? "Other", ...t }))}
        />
      </section>

      <section aria-labelledby="review-h" className="flex flex-col gap-3">
        <h2 id="review-h" className="text-lg font-semibold">Answer review</h2>
        <nav aria-label="Filter answers" className="flex gap-2 overflow-x-auto">
          {FILTERS.map((f) => {
            const count = f.key === "all" ? rows.length : counts[f.key];
            return (
              <Link
                key={f.key}
                href={f.key === "all" ? `?` : `?show=${f.key}`}
                scroll={false}
                aria-current={filter === f.key ? "true" : undefined}
                className={`flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium ${
                  filter === f.key ? "border-brand bg-brand text-brand-ink" : "border-border bg-surface"
                }`}
              >
                {f.label} ({count})
              </Link>
            );
          })}
        </nav>
        {shown.length === 0 && <p className="text-muted">Nothing here. 🎉</p>}
        <ol className="flex flex-col gap-4">
          {shown.map((r) => (
            <li key={r.n}>
              {r.item ? (
                <ReviewItem n={r.n} item={r.item} answer={r.answer} flagged={r.flagged} topic={topicName.get(r.item.topic_id ?? "")} />
              ) : (
                <p className="rounded-2xl border border-border bg-surface p-4 text-muted">Question {r.n + 1} is no longer available.</p>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function ReviewItem({ n, item, answer, flagged, topic }: { n: number; item: StudyItem; answer: number; flagged: boolean; topic?: string }) {
  const right = answer === item.answer_index;
  const lang = item.lang === "fil" ? "fil" : "en";
  return (
    <article className="flex select-none flex-col gap-3 rounded-2xl border border-border bg-surface p-5" aria-label={`Question ${n + 1}`} lang={lang}>
      <header className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">Question {n + 1}</span>
        {topic && <span className="text-muted">{topic}</span>}
        {flagged && <span>🚩</span>}
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-semibold ${right ? "bg-right/15 text-right" : answer < 0 ? "bg-border text-text" : "bg-wrong/10 text-wrong"}`}>
          {right ? "Correct" : answer < 0 ? "Blank" : "Wrong"}
        </span>
      </header>
      <p className="font-medium leading-relaxed">{item.question}</p>
      <ul className="flex flex-col gap-2" aria-label="Choices">
        {item.choices.map((c, i) => (
          <Choice key={i} letter={LETTERS[i]} text={c} lang={item.lang} state={i === item.answer_index ? "right" : i === answer ? "wrong" : "dim"} />
        ))}
      </ul>
      {answer < 0 && <p className="text-sm text-muted">You left this blank.</p>}
      {answer >= 0 && !right && item.why_wrong[answer] && <Box tone="wrong" title={`Why ${LETTERS[answer]} is wrong`}>{item.why_wrong[answer]}</Box>}
      <Box tone="right" title={`Correct answer: ${LETTERS[item.answer_index]}. ${item.choices[item.answer_index]}`}>{item.why_correct}</Box>
      <Box tone="tip" title="How to get it right next time">{item.tip}</Box>
    </article>
  );
}
