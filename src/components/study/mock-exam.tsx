"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { submitMock } from "@/app/study/actions";
import { LETTERS } from "@/lib/study-types";
import { Choice } from "./item-parts";

/** What the exam screen gets: no answer key, no explanations. */
export type MockItem = { id: string; topic_id: string | null; lang: "en" | "fil"; question: string; choices: string[] };

/** An exam in progress, saved on the device after every change so a refresh or a call doesn't lose it. */
export type StoredExam = {
  v: 1;
  areaId: string;
  items: MockItem[];
  answers: number[]; // -1 = blank
  flagged: boolean[];
  index: number;
  startedAt: string;
  timeLimitSec: number;
};

const KEEP_FINISHED_MS = 24 * 3600 * 1000; // an expired, unsubmitted exam is still submitted within a day


export function loadExam(key: string): StoredExam | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const e = JSON.parse(raw) as StoredExam;
    if (e.v !== 1 || !Array.isArray(e.items) || !e.items.length) return null;
    const deadline = Date.parse(e.startedAt) + e.timeLimitSec * 1000;
    if (Date.now() > deadline + KEEP_FINISHED_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    return e;
  } catch {
    return null;
  }
}

function saveExam(key: string, e: StoredExam) {
  try {
    window.localStorage.setItem(key, JSON.stringify(e));
  } catch {
    // Storage full: the exam still works, it just won't survive a refresh.
  }
}

function clock(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

type Props = {
  areaId: string;
  storageKey: string;
  fresh: { items: MockItem[]; timeLimitSec: number };
  topicNames: Record<string, string>;
  watermark: string | null;
};

/** Must render on the client only (reads localStorage on first render). */
export function MockExam({ areaId, storageKey, fresh, topicNames, watermark }: Props) {
  const router = useRouter();
  const newExam = useCallback(
    (): StoredExam => ({
      v: 1,
      areaId,
      items: fresh.items,
      answers: fresh.items.map(() => -1),
      flagged: fresh.items.map(() => false),
      index: 0,
      startedAt: new Date().toISOString(),
      timeLimitSec: fresh.timeLimitSec,
    }),
    [areaId, fresh],
  );
  // Resume an unfinished exam for this area if there is one on this device.
  const [initial] = useState(() => {
    const stored = loadExam(storageKey);
    return stored && stored.areaId === areaId ? { exam: stored, resumed: true } : { exam: newExam(), resumed: false };
  });
  const [exam, setExam] = useState<StoredExam>(initial.exam);
  const [resumed, setResumed] = useState(initial.resumed);
  const [now, setNow] = useState(() => Date.now());
  const [showNav, setShowNav] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmRef = useRef<HTMLDialogElement>(null);
  const autoSubmitted = useRef(false);

  const finished = useRef(false);
  useEffect(() => {
    if (!finished.current) saveExam(storageKey, exam);
  }, [exam, storageKey]);
  const update = setExam;

  const deadline = Date.parse(exam.startedAt) + exam.timeLimitSec * 1000;
  const left = (deadline - now) / 1000;
  const total = exam.items.length;
  const answeredCount = exam.answers.filter((a) => a >= 0).length;
  const flaggedCount = exam.flagged.filter(Boolean).length;
  const item = exam.items[exam.index];
  const lowTime = left <= 300;

  const submit = useCallback(async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    confirmRef.current?.close();
    const res = await submitMock({
      areaId: exam.areaId,
      itemIds: exam.items.map((i) => i.id),
      answers: exam.answers,
      flagged: exam.flagged,
      startedAt: exam.startedAt,
      timeLimitSec: exam.timeLimitSec,
    }).catch(() => ({ ok: false as const, error: "network" }));
    if (res.ok) {
      finished.current = true;
      window.localStorage.removeItem(storageKey);
      router.replace(`/study/${exam.areaId}/mock/${res.id}`);
    } else {
      setSubmitting(false);
      setError("We couldn’t submit your exam. Your answers are saved on this phone — check your connection and tap Submit again.");
    }
  }, [exam, router, storageKey, submitting]);

  // Tick once a second; submit automatically when time is up.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (left <= 0 && !autoSubmitted.current) {
      autoSubmitted.current = true;
      void submit();
    }
  }, [left, submit]);

  const choose = (n: number) =>
    update((e) => {
      const answers = [...e.answers];
      answers[e.index] = answers[e.index] === n ? -1 : n; // tap again to clear
      return { ...e, answers };
    });
  const toggleFlag = () =>
    update((e) => {
      const flagged = [...e.flagged];
      flagged[e.index] = !flagged[e.index];
      return { ...e, flagged };
    });
  const goTo = (i: number) => update((e) => ({ ...e, index: Math.min(Math.max(i, 0), e.items.length - 1) }));

  const startOver = () => {
    setExam(newExam());
    setResumed(false);
    autoSubmitted.current = false;
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Exam bar */}
      <div className="sticky top-0 z-20 -mx-5 flex items-center gap-2 border-b border-border bg-bg/95 px-5 py-2 backdrop-blur">
        <div
          className={`whitespace-nowrap rounded-xl px-3 py-1.5 font-bold tabular-nums ${lowTime ? "bg-sun text-[#121a33]" : "bg-brand-soft text-text"}`}
          aria-label={`Time left ${clock(left)}`}
        >
          ⏱ {clock(left)}
        </div>
        <span className="whitespace-nowrap text-sm text-muted">
          {answeredCount}/{total}<span className="hidden min-[400px]:inline"> answered</span>
          <span className="sr-only min-[400px]:hidden"> answered</span>
        </span>
        <button
          type="button"
          onClick={() => setShowNav((s) => !s)}
          aria-expanded={showNav}
          aria-controls="mock-nav"
          className="ml-auto min-h-11 whitespace-nowrap rounded-xl border border-border bg-surface px-3 text-sm font-semibold"
        >
          Questions
        </button>
        <button
          type="button"
          onClick={() => confirmRef.current?.showModal()}
          disabled={submitting}
          className="min-h-11 whitespace-nowrap rounded-xl bg-brand px-4 text-sm font-semibold text-brand-ink disabled:opacity-60"
        >
          {submitting ? "Submitting…" : "Submit"}
        </button>
      </div>
      <p className="sr-only" aria-live="assertive">
        {left <= 300 && left > 295 ? "Five minutes left." : left <= 60 && left > 55 ? "One minute left." : ""}
      </p>

      {resumed && (
        <p className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-soft px-4 py-2 text-sm" role="status">
          Welcome back — we kept your unfinished exam. The timer kept running.
          <button type="button" onClick={startOver} className="min-h-11 font-semibold text-brand underline">Discard and start a new one</button>
        </p>
      )}
      {error && <p role="alert" className="rounded-xl bg-wrong/10 px-4 py-3 text-sm text-wrong">{error}</p>}

      {showNav && (
        <section id="mock-nav" aria-label="All questions" className="rounded-2xl border border-border bg-surface p-4">
          <ol className="grid grid-cols-6 gap-2 sm:grid-cols-10">
            {exam.items.map((it, i) => {
              const answered = exam.answers[i] >= 0;
              const flagged = exam.flagged[i];
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    onClick={() => {
                      goTo(i);
                      setShowNav(false);
                    }}
                    aria-current={i === exam.index ? "step" : undefined}
                    aria-label={`Question ${i + 1}${answered ? `, answered ${LETTERS[exam.answers[i]]}` : ", blank"}${flagged ? ", flagged" : ""}`}
                    className={`relative grid h-11 w-full place-items-center rounded-lg border-2 text-sm font-semibold tabular-nums ${
                      answered ? "border-brand bg-brand text-brand-ink" : "border-border bg-surface"
                    } ${i === exam.index ? "ring-2 ring-sun ring-offset-2 ring-offset-surface" : ""}`}
                  >
                    {i + 1}
                    {flagged && <span aria-hidden="true" className="absolute -right-1 -top-1.5 text-xs">🚩</span>}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            <span><span className="mr-1 inline-block size-3 rounded-sm bg-brand align-middle" />Answered</span>
            <span><span className="mr-1 inline-block size-3 rounded-sm border-2 border-border align-middle" />Blank</span>
            <span>🚩 Flagged</span>
          </p>
        </section>
      )}

      {item && (
        <article
          key={item.id}
          aria-labelledby={`mq-${item.id}`}
          className="relative select-none overflow-hidden rounded-2xl border border-border bg-surface p-5 shadow-sm"
          onCopy={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {watermark && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden opacity-[0.07]">
              <div className="absolute -inset-1/2 flex rotate-[-24deg] flex-wrap content-start gap-x-10 gap-y-12 text-sm font-semibold">
                {Array.from({ length: 60 }, (_, n) => <span key={n}>{watermark}</span>)}
              </div>
            </div>
          )}
          <div className="relative flex flex-col gap-4">
            <header className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">
                Question {exam.index + 1} of {total}
                {item.topic_id && topicNames[item.topic_id] && <span className="ml-2 font-normal text-muted">{topicNames[item.topic_id]}</span>}
              </span>
              <button
                type="button"
                onClick={toggleFlag}
                aria-pressed={exam.flagged[exam.index]}
                aria-label="Flag for review"
                className="min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-border px-3 text-sm font-medium aria-pressed:border-sun aria-pressed:bg-sun/25"
              >
                {exam.flagged[exam.index] ? "🚩 Flagged" : "🚩 Flag"}
              </button>
            </header>
            <p id={`mq-${item.id}`} lang={item.lang === "fil" ? "fil" : "en"} className="text-lg font-medium leading-relaxed">
              {item.question}
            </p>
            <div role="group" aria-label="Answer choices" className="flex flex-col gap-2.5">
              {item.choices.map((c, n) => (
                <Choice
                  key={n}
                  letter={LETTERS[n]}
                  text={c}
                  lang={item.lang}
                  state={exam.answers[exam.index] === n ? "selected" : "idle"}
                  onClick={() => choose(n)}
                />
              ))}
            </div>
            <p className="text-xs text-muted">No feedback until you submit. Tap your answer again to clear it.</p>
          </div>
        </article>
      )}

      <nav aria-label="Question navigation" className="flex gap-3">
        <button type="button" onClick={() => goTo(exam.index - 1)} disabled={exam.index === 0} className="min-h-12 flex-1 rounded-xl border border-border bg-surface font-semibold disabled:opacity-50">
          ← Previous
        </button>
        {exam.index < total - 1 ? (
          <button type="button" onClick={() => goTo(exam.index + 1)} className="min-h-12 flex-1 rounded-xl bg-brand font-semibold text-brand-ink">
            Next →
          </button>
        ) : (
          <button type="button" onClick={() => confirmRef.current?.showModal()} className="min-h-12 flex-1 rounded-xl bg-brand font-semibold text-brand-ink">
            Finish →
          </button>
        )}
      </nav>

      <dialog
        ref={confirmRef}
        aria-labelledby="confirm-h"
        className="m-auto w-[min(92vw,26rem)] rounded-2xl border border-border bg-surface p-5 text-text backdrop:bg-black/50"
      >
        <h2 id="confirm-h" className="text-lg font-bold">Submit your exam?</h2>
        <ul className="mt-2 text-sm">
          <li>{answeredCount} of {total} answered</li>
          {total - answeredCount > 0 && <li className="font-semibold">{total - answeredCount} still blank</li>}
          {flaggedCount > 0 && <li>{flaggedCount} flagged for review</li>}
        </ul>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
          <button type="button" onClick={() => void submit()} className="min-h-11 flex-1 rounded-xl bg-brand px-4 font-semibold text-brand-ink">
            Submit now
          </button>
          <button type="button" onClick={() => confirmRef.current?.close()} className="min-h-11 flex-1 rounded-xl border border-border px-4 font-semibold">
            Keep answering
          </button>
        </div>
      </dialog>
    </div>
  );
}
