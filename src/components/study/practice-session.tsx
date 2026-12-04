"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { recordAnswer, reportItem } from "@/app/study/actions";
import { LETTERS, type ItemProgress, type StudyItem, type Topic } from "@/lib/study-types";

type Props = {
  items: StudyItem[];
  topics: Topic[];
  progress: ItemProgress[];
  signedIn: boolean;
  /** Email shown faintly behind items (deterrent against screenshots being shared). */
  watermark: string | null;
  mode: "area" | "weak";
  /** Area names, shown on each item in weak mode (items come from several areas). */
  areaNames?: Record<string, string>;
  /** Published items in this area the user can't see yet (no plan). */
  lockedCount?: number;
};

const DIFFICULTIES = ["easy", "average", "hard"] as const;

export function PracticeSession(props: Props) {
  const { items, topics, signedIn, mode } = props;
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState("");
  const [shuffled, setShuffled] = useState<string[] | null>(null);
  const [only, setOnly] = useState<Set<string> | null>(null); // "Retake my mistakes" subset
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [weak, setWeak] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(props.progress.map((p) => [p.item_id, p.is_weak])),
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [, startSaving] = useTransition();

  const before = useMemo(() => new Map(props.progress.map((p) => [p.item_id, p])), [props.progress]);
  const topicName = useMemo(() => new Map(topics.map((t) => [t.id, t.name])), [topics]);
  const usedTopics = useMemo(() => topics.filter((t) => items.some((i) => i.topic_id === t.id)), [topics, items]);

  const list = useMemo(() => {
    const filtered = items.filter(
      (i) => (!only || only.has(i.id)) && (!topic || i.topic_id === topic) && (!difficulty || i.difficulty === difficulty),
    );
    if (!shuffled) return filtered;
    const pos = new Map(shuffled.map((id, n) => [id, n]));
    return [...filtered].sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0));
  }, [items, topic, difficulty, shuffled, only]);

  const safeIndex = Math.min(index, Math.max(list.length - 1, 0));
  const item = list[safeIndex];
  const chosen = item ? answers[item.id] : undefined;
  const answered = chosen !== undefined;
  const sessionAnswered = list.filter((i) => answers[i.id] !== undefined);
  const sessionCorrect = sessionAnswered.filter((i) => answers[i.id] === i.answer_index).length;
  const atEnd = list.length > 0 && safeIndex === list.length - 1 && answered;
  const weakLeft = mode === "weak" ? items.filter((i) => weak[i.id] !== false).length : 0;

  const resetPosition = () => {
    setIndex(0);
    setOnly(null);
    setSaveError(null);
  };

  function choose(choice: number) {
    if (!item || answered) return;
    const correct = choice === item.answer_index;
    setAnswers((a) => ({ ...a, [item.id]: choice }));
    setWeak((w) => ({ ...w, [item.id]: !correct })); // wrong → weak; right → removed
    if (!signedIn) return;
    const id = item.id;
    startSaving(async () => {
      const res = await recordAnswer(id, choice);
      setSaveError(res.ok ? null : "Your answer wasn’t saved. Check your connection — we’ll keep trying in a later update.");
    });
  }

  const go = (delta: number) => {
    setSaveError(null);
    setIndex(Math.min(Math.max(safeIndex + delta, 0), list.length - 1));
  };

  function restart(onlyMistakes: boolean) {
    const mistakes = sessionAnswered.filter((i) => answers[i.id] !== i.answer_index).map((i) => i.id);
    setAnswers({});
    resetPosition();
    if (onlyMistakes) setOnly(new Set(mistakes));
  }

  // Keyboard: A–D or 1–4 to answer, ←/→ to move.
  const keyState = useRef({ choose, go });
  useEffect(() => {
    keyState.current = { choose, go };
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement;
      if (e.altKey || e.ctrlKey || e.metaKey || t.closest("input, textarea, select, [contenteditable]")) return;
      const k = e.key.toLowerCase();
      const n = "abcd".indexOf(k) >= 0 ? "abcd".indexOf(k) : "1234".indexOf(k);
      if (n >= 0) keyState.current.choose(n);
      else if (e.key === "ArrowRight") keyState.current.go(1);
      else if (e.key === "ArrowLeft") keyState.current.go(-1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      {mode === "area" && (
        <div className="flex flex-wrap items-end gap-3">
          <Select label="Topic" value={topic} onChange={(v) => { setTopic(v); resetPosition(); }}>
            <option value="">All topics</option>
            {usedTopics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
          <Select label="Difficulty" value={difficulty} onChange={(v) => { setDifficulty(v); resetPosition(); }}>
            <option value="">Any</option>
            {DIFFICULTIES.map((d) => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</option>)}
          </Select>
          <button
            type="button"
            onClick={() => { setShuffled(shuffled ? null : [...items.map((i) => i.id)].sort(() => Math.random() - 0.5)); resetPosition(); }}
            aria-pressed={Boolean(shuffled)}
            className="min-h-11 rounded-xl border border-border bg-surface px-4 text-sm font-medium aria-pressed:border-brand aria-pressed:bg-brand-soft"
          >
            {shuffled ? "Shuffled" : "Shuffle"}
          </button>
        </div>
      )}

      {only && (
        <p className="flex items-center justify-between gap-3 rounded-xl bg-brand-soft px-4 py-2 text-sm" role="status">
          Retaking your {only.size} mistake{only.size === 1 ? "" : "s"} from this set.
          <button type="button" onClick={resetPosition} className="min-h-11 font-semibold text-brand underline">Show all</button>
        </p>
      )}

      {mode === "weak" && (
        <p className="text-sm text-muted" role="status">
          {weakLeft === 0 ? "No weak items left — galing! 🎉" : `${weakLeft} weak item${weakLeft === 1 ? "" : "s"} left. Get one right to clear it.`}
        </p>
      )}

      {!signedIn && (
        <p className="rounded-xl bg-brand-soft px-4 py-3 text-sm">
          You’re trying the free sample. <Link href="/signup" className="font-semibold text-brand underline">Create a free account</Link> to save your progress.
        </p>
      )}

      {!item ? (
        <p className="rounded-2xl border border-border bg-surface p-5 text-muted">No items match these filters.</p>
      ) : (
        <article
          key={item.id}
          aria-labelledby={`q-${item.id}`}
          className="relative select-none overflow-hidden rounded-2xl border border-border bg-surface p-5 shadow-sm"
          onCopy={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {props.watermark && <Watermark text={props.watermark} />}
          <div className="relative flex flex-col gap-4">
            <header className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <span className="font-semibold text-text">Question {safeIndex + 1} of {list.length}</span>
              {mode === "weak" && props.areaNames?.[item.area_id] && <Chip>{props.areaNames[item.area_id]}</Chip>}
              {item.topic_id && topicName.get(item.topic_id) && <Chip>{topicName.get(item.topic_id)}</Chip>}
              <Chip>{item.difficulty}</Chip>
              {!answered && before.has(item.id) && (
                <span className="ml-auto text-xs">{before.get(item.id)!.correct ? "✓ Got it before" : "✗ Missed before"}</span>
              )}
            </header>

            <p id={`q-${item.id}`} lang={item.lang === "fil" ? "fil" : "en"} className="text-lg font-medium leading-relaxed">
              {item.question}
            </p>

            <div role="group" aria-label="Answer choices" className="flex flex-col gap-2.5">
              {item.choices.map((c, n) => (
                <Choice
                  key={n}
                  letter={LETTERS[n]}
                  text={c}
                  lang={item.lang}
                  state={!answered ? "idle" : n === item.answer_index ? "right" : n === chosen ? "wrong" : "dim"}
                  onClick={() => choose(n)}
                />
              ))}
            </div>

            <div aria-live="polite">
              {answered && <Explanation item={item} chosen={chosen!} signedIn={signedIn} />}
            </div>
            {saveError && <p role="alert" className="text-sm text-wrong">{saveError}</p>}
          </div>
        </article>
      )}

      {item && (
        <nav aria-label="Question navigation" className="flex gap-3">
          <button
            type="button"
            onClick={() => go(-1)}
            disabled={safeIndex === 0}
            className="min-h-12 flex-1 rounded-xl border border-border bg-surface font-semibold disabled:opacity-50"
          >
            ← Previous
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            disabled={safeIndex >= list.length - 1}
            className={`min-h-12 flex-1 rounded-xl font-semibold disabled:opacity-50 ${answered ? "bg-brand text-brand-ink" : "border border-border bg-surface"}`}
          >
            {answered ? "Next →" : "Skip →"}
          </button>
        </nav>
      )}

      {atEnd && (
        <section aria-label="Set finished" className="flex flex-col gap-3 rounded-2xl border-2 border-sun bg-surface p-5">
          <h2 className="text-lg font-bold">End of this set</h2>
          <p>
            You answered {sessionAnswered.length} and got <strong>{sessionCorrect}</strong> right
            {sessionAnswered.length ? ` (${Math.round((sessionCorrect / sessionAnswered.length) * 100)}%)` : ""}.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            {sessionCorrect < sessionAnswered.length && (
              <button type="button" onClick={() => restart(true)} className="min-h-11 flex-1 rounded-xl bg-brand px-4 font-semibold text-brand-ink">
                Retake my mistakes
              </button>
            )}
            <button type="button" onClick={() => restart(false)} className="min-h-11 flex-1 rounded-xl border border-border px-4 font-semibold">
              Start again
            </button>
          </div>
        </section>
      )}

      {Boolean(props.lockedCount) && (
        <p className="rounded-xl bg-sun/25 px-4 py-3 text-sm">
          <strong>{props.lockedCount} more items</strong> in this area come with full access.{" "}
          <Link href="/unlock" className="font-semibold text-brand underline">See plans</Link>
        </p>
      )}

      <p className="hidden text-xs text-muted sm:block">Tip: press A–D to answer, ← → to move.</p>
    </div>
  );
}

function Choice(props: { letter: string; text: string; lang: string; state: "idle" | "right" | "wrong" | "dim"; onClick: () => void }) {
  const { state } = props;
  const box = {
    idle: "border-border hover:border-brand hover:bg-brand-soft",
    right: "border-right bg-right/10",
    wrong: "border-wrong bg-wrong/10",
    dim: "border-border opacity-60",
  }[state];
  const bubble = {
    idle: "border-text/60 text-text",
    right: "border-right bg-right text-white",
    wrong: "border-wrong bg-wrong text-white",
    dim: "border-border text-muted",
  }[state];
  const suffix = state === "right" ? " — correct answer" : state === "wrong" ? " — your answer, wrong" : "";
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-disabled={state !== "idle"}
      aria-label={`${props.letter}. ${props.text}${suffix}`}
      className={`flex min-h-12 w-full items-center gap-3 rounded-xl border-2 px-3 py-2.5 text-left transition ${box}`}
    >
      {/* Answer-sheet bubble */}
      <span aria-hidden="true" className={`grid size-9 shrink-0 place-items-center rounded-full border-2 text-sm font-bold ${bubble}`}>
        {props.letter}
      </span>
      <span lang={props.lang === "fil" ? "fil" : "en"}>{props.text}</span>
    </button>
  );
}

function Explanation({ item, chosen, signedIn }: { item: StudyItem; chosen: number; signedIn: boolean }) {
  const correct = chosen === item.answer_index;
  const lang = item.lang === "fil" ? "fil" : "en";
  return (
    <div className="flex flex-col gap-3" lang={lang}>
      <p className={`text-lg font-bold ${correct ? "text-right" : "text-wrong"}`}>{correct ? "Tama! You got it." : "Not quite."}</p>
      {!correct && item.why_wrong[chosen] && (
        <Box tone="wrong" title={`Why ${LETTERS[chosen]} is wrong`}>{item.why_wrong[chosen]}</Box>
      )}
      <Box tone="right" title={`Correct answer: ${LETTERS[item.answer_index]}. ${item.choices[item.answer_index]}`}>{item.why_correct}</Box>
      <Box tone="tip" title="How to get it right next time">{item.tip}</Box>
      <ReportProblem itemId={item.id} signedIn={signedIn} />
    </div>
  );
}

function Box({ tone, title, children }: { tone: "wrong" | "right" | "tip"; title: string; children: React.ReactNode }) {
  const styles = { wrong: "border-wrong bg-wrong/5", right: "border-right bg-right/5", tip: "border-sun bg-sun/15" }[tone];
  return (
    <section className={`rounded-xl border-l-4 px-4 py-3 ${styles}`}>
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-1 leading-relaxed">{children}</p>
    </section>
  );
}

function ReportProblem({ itemId, signedIn }: { itemId: string; signedIn: boolean }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="min-h-11 self-start text-sm font-medium text-muted underline">
        Report a problem with this item
      </button>
    );
  }
  if (!signedIn) {
    return (
      <p className="text-sm">
        <Link href="/signup" className="font-semibold text-brand underline">Create a free account</Link> to report a problem.
      </p>
    );
  }
  if (status?.tone === "ok") return <p role="status" className="text-sm">{status.text}</p>;
  return (
    <form
      className="flex flex-col gap-2 select-text"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await reportItem(itemId, message);
          setStatus(res.ok ? { tone: "ok", text: "Salamat! Our editors will check this item." } : { tone: "error", text: res.error });
        });
      }}
    >
      <label htmlFor={`report-${itemId}`} className="text-sm font-medium">What’s wrong with this item?</label>
      <textarea
        id={`report-${itemId}`}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        rows={3}
        maxLength={2000}
        required
        className="rounded-xl border border-border bg-surface p-3 text-base"
        placeholder="e.g. The answer key looks wrong, or there's a typo in C."
      />
      {status?.tone === "error" && <p role="alert" className="text-sm text-wrong">{status.text}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="min-h-11 rounded-xl bg-brand px-4 font-semibold text-brand-ink disabled:opacity-60">
          {pending ? "Sending…" : "Send report"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="min-h-11 rounded-xl px-4 font-medium text-muted">Cancel</button>
      </div>
    </form>
  );
}

function Watermark({ text }: { text: string }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden opacity-[0.07]">
      <div className="absolute -inset-1/2 flex rotate-[-24deg] flex-wrap content-start gap-x-10 gap-y-12 text-sm font-semibold">
        {Array.from({ length: 60 }, (_, n) => <span key={n}>{text}</span>)}
      </div>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium capitalize text-text">{children}</span>;
}

function Select(props: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  const id = `filter-${props.label.toLowerCase()}`;
  return (
    <div className="flex min-w-36 flex-1 flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{props.label}</label>
      <select
        id={id}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        className="min-h-11 rounded-xl border border-border bg-surface px-3 text-base text-text"
      >
        {props.children}
      </select>
    </div>
  );
}
