"use client";
import { useEffect, useMemo, useRef } from "react";
import { lessonTrack } from "@/lib/audio/script";
import type { Lesson } from "@/lib/study-types";
import { useOwnerId, usePlayer, useVoices } from "./audio-runtime";
import { ERROR_TEXT, VoiceNotice } from "./read-aloud";

/** A lesson's key points and exam tip, with a Listen button that highlights the point being read. */
export function LessonReader({ lesson }: { lesson: Lesson }) {
  const owner = useOwnerId("lesson");
  const { player, state, mine } = usePlayer(owner);
  const { supported, ready } = useVoices();
  const track = useMemo(() => lessonTrack(lesson), [lesson]);
  const active = mine && (state.status === "playing" || state.status === "paused") ? state.part : null;
  const playing = mine && state.status === "playing";

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) box.current?.querySelector(`[data-part="${active}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);
  const hl = (id: string) => (active === id ? " ring-2 ring-sun bg-sun/10" : "");

  return (
    <div ref={box} className="flex flex-col gap-4">
      {!(ready && !supported) && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={playing}
            onClick={() => {
              if (!player) return;
              if (mine && (state.status === "playing" || state.status === "paused")) return player.toggle();
              player.load([track], owner);
              player.play();
            }}
            className="flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 font-semibold text-brand-ink"
          >
            <span aria-hidden="true">{playing ? "⏸" : "▶"}</span>
            {playing ? "Pause" : mine && state.status === "paused" ? "Resume" : "Listen"}
          </button>
          {mine && state.status !== "idle" && (
            <button type="button" onClick={() => player?.stop()} className="min-h-11 rounded-xl border border-border bg-surface px-4 text-sm font-semibold">
              Stop
            </button>
          )}
          {mine && state.status !== "idle" && <span className="text-xs text-muted">Keep your screen on while listening.</span>}
        </div>
      )}
      <VoiceNotice needsFilipino={lesson.lang === "fil"} />
      {mine && state.error && <p role="status" className="text-sm text-muted">{ERROR_TEXT[state.error]}</p>}
      <ol className="flex flex-col gap-3">
        {lesson.points.map((p, i) => (
          <li
            key={i}
            data-part={`p${i}`}
            aria-current={active === `p${i}` ? "true" : undefined}
            className={`flex gap-3 rounded-2xl border border-border bg-surface p-4 leading-relaxed transition-shadow${hl(`p${i}`)}`}
          >
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">
              {i + 1}
            </span>
            <p>{p}</p>
          </li>
        ))}
      </ol>
      {lesson.exam_tip && (
        <aside data-part="tip" aria-label="Exam tip" className={`rounded-2xl border-2 border-sun bg-sun/15 p-4${hl("tip")}`}>
          <p className="font-bold">Exam tip</p>
          <p className="mt-1 leading-relaxed">{lesson.exam_tip}</p>
        </aside>
      )}
    </div>
  );
}
