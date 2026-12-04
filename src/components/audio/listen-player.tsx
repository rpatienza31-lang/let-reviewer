"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStoredString, writeStore } from "@/lib/browser-store";
import { buildPlaylist, type What } from "@/lib/audio/playlist";
import type { Track } from "@/lib/audio/script";
import { LETTERS, type Lesson, type StudyItem, type Topic } from "@/lib/study-types";
import { SPEEDS, THINK_TIMES, useAudioSettings, useOwnerId, usePlayer, useWakeLockSupported } from "./audio-runtime";
import { ERROR_TEXT, VoiceNotice } from "./read-aloud";

type Prefs = { what: What; topic: string; weakOnly: boolean; trackId: string | null };
const DEFAULT_PREFS: Prefs = { what: "all", topic: "", weakOnly: false, trackId: null };
type Sleep = { kind: "off" } | { kind: "track" } | { kind: "time"; until: number };

type Props = {
  areaId: string;
  lessons: Lesson[];
  items: StudyItem[];
  topics: Topic[];
  weakIds: string[];
  signedIn: boolean;
  lockedItems: number;
  lockedLessons: number;
};

/** Listen mode: a hands-free playlist of lessons and Q&A tracks. */
export function ListenPlayer(props: Props) {
  const { areaId, lessons, items, topics, signedIn } = props;
  const owner = useOwnerId("listen");
  const { player, state, mine } = usePlayer(owner);
  const [settings, updateSettings] = useAudioSettings();

  // Filters + last position, remembered per area on this device.
  const prefsKey = `let:listen:${areaId}`;
  const [rawPrefs] = useStoredString(prefsKey);
  const prefs: Prefs = useMemo(() => {
    try {
      return { ...DEFAULT_PREFS, ...(rawPrefs ? JSON.parse(rawPrefs) : {}) };
    } catch {
      return DEFAULT_PREFS;
    }
  }, [rawPrefs]);
  const savePrefs = (patch: Partial<Prefs>) => writeStore(prefsKey, { ...prefs, ...patch });
  const weakOnly = signedIn && prefs.weakOnly;

  const entries = useMemo(
    () => buildPlaylist({ lessons, items, topics, what: weakOnly ? "qa" : prefs.what, topic: prefs.topic, weakIds: weakOnly ? new Set(props.weakIds) : null }),
    [lessons, items, topics, prefs.what, prefs.topic, weakOnly, props.weakIds],
  );
  const tracks = useMemo(() => entries.map((e) => e.track), [entries]);
  const savedIndex = Math.max(0, entries.findIndex((e) => e.track.id === prefs.trackId));
  const cur = mine ? Math.min(state.trackIndex, Math.max(0, entries.length - 1)) : Math.min(savedIndex, Math.max(0, entries.length - 1));
  const entry = entries[cur];
  const active = mine && state.trackIndex === cur && state.status !== "idle";

  // New filters → new playlist: stop the old one and start the new one from the top.
  const firstTracks = useRef(tracks);
  useEffect(() => {
    if (tracks === firstTracks.current) return;
    firstTracks.current = tracks;
    if (player && player.state.owner === owner) player.load(tracks, owner, 0);
  }, [tracks, player, owner]);

  // Remember the current track.
  useEffect(() => {
    if (mine && entry && entry.track.id !== prefs.trackId) writeStore(prefsKey, { ...prefs, trackId: entry.track.id });
  }, [mine, entry, prefs, prefsKey]);

  const start = (index: number) => {
    if (!player) return;
    player.load(tracks, owner, index);
    player.play();
  };
  const playPause = () => {
    if (!player || !entries.length) return;
    setSleepNote(null);
    if (mine && state.status !== "idle") player.toggle();
    else start(cur);
  };
  const go = (delta: number) => {
    if (!player) return;
    if (mine) return delta > 0 ? player.next() : player.prev();
    const i = Math.min(Math.max(cur + delta, 0), entries.length - 1);
    if (entries[i]) savePrefs({ trackId: entries[i].track.id });
  };
  const jumpTo = (i: number) => {
    if (!player) return;
    if (mine && state.status !== "idle") player.jump(i, true);
    else start(i);
  };

  // Sleep timer.
  const [sleep, setSleep] = useState<Sleep>({ kind: "off" });
  const [sleepNote, setSleepNote] = useState<string | null>(null);
  useEffect(() => {
    if (sleep.kind !== "time" || !player) return;
    const t = window.setTimeout(() => {
      player.pause();
      setSleep({ kind: "off" });
      setSleepNote("Sleep timer paused playback.");
    }, Math.max(0, sleep.until - Date.now()));
    return () => window.clearTimeout(t);
  }, [sleep, player]);
  useEffect(() => {
    player?.setOptions({ stopAfterTrack: sleep.kind === "track" });
  }, [sleep, player]);
  const endedByTrackSleep = sleep.kind === "track" && mine && state.status === "ended";
  useEffect(() => {
    if (!endedByTrackSleep) return;
    const t = window.setTimeout(() => {
      setSleep({ kind: "off" });
      setSleepNote("Sleep timer stopped after that track.");
    }, 0);
    return () => window.clearTimeout(t);
  }, [endedByTrackSleep]);

  // A clock for the thinking countdown and the sleep timer.
  const thinking = mine && state.status === "playing" && state.thinkEndsAt != null;
  const now = useClock(thinking ? 250 : sleep.kind === "time" ? 1000 : null);
  const thinkLeft = thinking ? Math.min(settings.thinkSec, Math.max(0, Math.ceil((state.thinkEndsAt! - now) / 1000))) : state.thinkLeftMs != null && mine ? Math.ceil(state.thinkLeftMs / 1000) : null;

  // Keyboard: Space play/pause, ←/→ previous/next.
  const keys = useRef({ playPause, go });
  useEffect(() => {
    keys.current = { playPause, go };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, button, summary, a")) return;
      if (e.key === " ") {
        e.preventDefault();
        keys.current.playPause();
      } else if (e.key === "ArrowRight") keys.current.go(1);
      else if (e.key === "ArrowLeft") keys.current.go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const canKeepAwake = useWakeLockSupported();
  const playing = mine && state.status === "playing";
  const needsFilipino = entries.some((e) => e.track.lang === "fil");
  const lessonCount = entries.filter((e) => e.track.kind === "lesson").length;

  return (
    <div className="flex flex-col gap-4">
      <VoiceNotice needsFilipino={needsFilipino} />

      <fieldset className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
        <legend className="sr-only">What to play</legend>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Play">
          {(
            [
              ["all", "Lessons + Q&A"],
              ["lessons", "Lessons"],
              ["qa", "Q&A"],
            ] as const
          ).map(([v, label]) => (
            <Pill key={v} pressed={!weakOnly && prefs.what === v} disabled={weakOnly} onClick={() => savePrefs({ what: v, trackId: null })}>
              {label}
            </Pill>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <span className="text-muted">Topic</span>
            <select
              value={prefs.topic}
              onChange={(e) => savePrefs({ topic: e.target.value, trackId: null })}
              className="min-h-11 max-w-56 rounded-xl border border-border bg-surface px-3"
            >
              <option value="">All topics</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          {signedIn ? (
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={weakOnly} onChange={(e) => savePrefs({ weakOnly: e.target.checked, trackId: null })} className="size-5 accent-brand" />
              Only my weak items ({props.weakIds.length})
            </label>
          ) : (
            <p className="text-sm text-muted">
              <Link href={`/login?next=/study/${areaId}/listen`} className="font-semibold text-brand underline">Sign in</Link> to play only your weak items.
            </p>
          )}
        </div>
      </fieldset>

      {!entry ? (
        <p className="rounded-2xl border border-border bg-surface p-5 text-muted">
          {weakOnly ? "No weak items here. Galing! 🎉" : "Nothing to play with these filters."}
        </p>
      ) : (
        <>
          <section aria-labelledby="now-h" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5 shadow-sm">
            <p className="text-sm text-muted">
              {entry.label} · {cur + 1} of {entries.length}
              {entry.topic && <> · {entry.topic}</>}
            </p>
            <h2 id="now-h" className="sr-only">Now playing</h2>
            <TrackText key={entry.track.id} track={entry.track} item={entry.track.kind === "item" ? items.find((i) => `item:${i.id}` === entry.track.id) : undefined} active={active ? state.part : null} reached={active ? state.segIndex : -1} ended={mine && state.trackIndex === cur && state.status === "ended"} thinkLeft={active ? thinkLeft : null} />
          </section>

          <div className="sticky bottom-0 z-10 -mx-5 flex flex-col gap-2 border-t border-border bg-bg/95 px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
            <div className="flex items-center justify-center gap-4">
              <button type="button" onClick={() => go(-1)} disabled={cur === 0 && !(mine && state.segIndex > 1)} aria-label="Previous track" className="grid size-12 place-items-center rounded-full border border-border bg-surface text-xl disabled:opacity-40">
                ⏮
              </button>
              <button type="button" onClick={playPause} aria-label={playing ? "Pause" : "Play"} className="grid size-16 place-items-center rounded-full bg-brand text-2xl text-brand-ink shadow">
                <span aria-hidden="true">{playing ? "⏸" : "▶"}</span>
              </button>
              <button type="button" onClick={() => go(1)} disabled={cur >= entries.length - 1} aria-label="Next track" className="grid size-12 place-items-center rounded-full border border-border bg-surface text-xl disabled:opacity-40">
                ⏭
              </button>
            </div>
            <p role="status" className="min-h-5 text-center text-sm text-muted">
              {mine && state.error ? ERROR_TEXT[state.error] : (sleepNote && !playing ? sleepNote : statusText(mine ? state.status : "idle", sleep, now, cur >= entries.length - 1)) ?? ""}
            </p>
          </div>

          <section aria-label="Listening options" className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
            <ChipRow label="Speed" options={SPEEDS.map((s) => [s, `${s}×`] as const)} value={settings.rate} onChange={(rate) => updateSettings({ rate })} />
            <ChipRow label="Thinking time" options={THINK_TIMES.map((t) => [t, `${t} s`] as const)} value={settings.thinkSec} onChange={(thinkSec) => updateSettings({ thinkSec })} />
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={settings.autoAdvance} onChange={(e) => updateSettings({ autoAdvance: e.target.checked })} className="size-5 accent-brand" />
                Auto-play next
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <span className="text-muted">Sleep timer</span>
                <select
                  value={sleep.kind === "time" ? "time" : sleep.kind}
                  onChange={(e) => {
                    const v = e.target.value;
                    setSleepNote(null);
                    setSleep(v === "off" ? { kind: "off" } : v === "track" ? { kind: "track" } : { kind: "time", until: Date.now() + Number(v) * 60_000 });
                  }}
                  className="min-h-11 rounded-xl border border-border bg-surface px-3"
                >
                  <option value="off">Off</option>
                  <option value="track">End of this track</option>
                  {sleep.kind === "time" && <option value="time">{minutesLeft(sleep.until, now)} min left</option>}
                  {[10, 20, 30, 60].map((m) => (
                    <option key={m} value={m}>{m} minutes</option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          <details className="rounded-2xl border border-border bg-surface">
            <summary className="flex min-h-12 cursor-pointer items-center px-4 font-semibold">
              Playlist · {entries.length} tracks{lessonCount ? ` (${lessonCount} lessons)` : ""}
            </summary>
            <ol className="flex flex-col border-t border-border">
              {entries.map((e, i) => (
                <li key={e.track.id}>
                  <button
                    type="button"
                    onClick={() => jumpTo(i)}
                    aria-current={i === cur ? "true" : undefined}
                    className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm aria-[current=true]:bg-brand-soft aria-[current=true]:font-semibold"
                  >
                    <span aria-hidden="true" className="w-5 shrink-0 text-center">{i === cur && playing ? "🔊" : e.track.kind === "lesson" ? "📖" : "❓"}</span>
                    <span className="line-clamp-2">
                      {e.track.kind === "lesson" ? e.track.title : `${e.label}: ${e.track.parts[0]?.text}`}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </details>
        </>
      )}

      {(props.lockedItems > 0 || props.lockedLessons > 0) && (
        <p className="rounded-xl bg-sun/25 px-4 py-3 text-sm">
          <strong>
            {[props.lockedLessons > 0 && `${props.lockedLessons} more lessons`, props.lockedItems > 0 && `${props.lockedItems} more items`].filter(Boolean).join(" and ")}
          </strong>{" "}
          come with full access. <Link href="/unlock" className="font-semibold text-brand underline">See plans</Link>
        </p>
      )}

      <p className="text-sm text-muted">
        📱 Keep your screen on while listening: phones pause the voice when the screen locks.
        {canKeepAwake ? " We’ll try to keep it awake while playing." : ""}
      </p>
    </div>
  );
}

/** The text being read, with the current part highlighted. Answers stay hidden until read (or tapped). */
function TrackText(props: { track: Track; item?: StudyItem; active: string | null; reached: number; ended: boolean; thinkLeft: number | null }) {
  const { track, active } = props;
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (active) box.current?.querySelector(`[data-part="${active}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);
  const hl = (id: string) => (active === id ? " ring-2 ring-sun bg-sun/10" : "");
  const lang = track.lang === "fil" ? "fil" : "en";

  if (track.kind === "lesson") {
    return (
      <div ref={box} lang={lang} className="flex select-none flex-col gap-3">
        <h3 data-part="title" className={`rounded-lg text-xl font-bold leading-tight${hl("title")}`}>{track.title}</h3>
        <ol className="flex flex-col gap-2">
          {track.parts.filter((p) => p.id.startsWith("p")).map((p) => (
            <li key={p.id} data-part={p.id} aria-current={active === p.id ? "true" : undefined} className={`flex gap-3 rounded-xl p-2 leading-relaxed${hl(p.id)}`}>
              <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">{p.label}</span>
              <p>{p.text}</p>
            </li>
          ))}
        </ol>
        {track.parts.find((p) => p.id === "tip") && (
          <aside data-part="tip" aria-label="Exam tip" className={`rounded-xl border-2 border-sun bg-sun/15 p-3${hl("tip")}`}>
            <p className="font-bold">Exam tip</p>
            <p className="mt-1 leading-relaxed">{track.parts.find((p) => p.id === "tip")!.text}</p>
          </aside>
        )}
      </div>
    );
  }

  const item = props.item!;
  const thinkAt = track.segments.findIndex((s) => s.kind === "pause" && s.think);
  const revealed = shown || props.ended || (thinkAt >= 0 && props.reached > thinkAt);
  return (
    <div ref={box} lang={lang} className="flex select-none flex-col gap-3">
      <p data-part="q" className={`rounded-lg text-lg font-medium leading-relaxed${hl("q")}`}>{item.question}</p>
      <ul className="flex flex-col gap-2" aria-label="Choices">
        {item.choices.map((c, i) => (
          <li
            key={i}
            data-part={`c${i}`}
            className={`flex items-start gap-3 rounded-xl border p-3 ${revealed && i === item.answer_index ? "border-right bg-right/10" : "border-border"}${hl(`c${i}`)}`}
          >
            <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-full border-2 text-sm font-bold ${revealed && i === item.answer_index ? "border-right bg-right text-white" : "border-border"}`}>
              {LETTERS[i]}
            </span>
            <span>{c}</span>
          </li>
        ))}
      </ul>
      {props.thinkLeft != null && !revealed && (
        <p role="timer" aria-live="off" className="flex items-center justify-center gap-2 rounded-xl border-2 border-sun bg-sun/15 p-3 font-semibold">
          🤔 Think… <span className="text-2xl tabular-nums">{props.thinkLeft}</span>
        </p>
      )}
      {revealed ? (
        <div className="flex flex-col gap-2">
          <p data-part="answer" className={`rounded-lg font-semibold text-right${hl("answer")}`}>
            Correct answer: {LETTERS[item.answer_index]}. {item.choices[item.answer_index]}
          </p>
          <p data-part="why" className={`rounded-lg leading-relaxed${hl("why")}`}>{item.why_correct}</p>
          <p data-part="tip" className={`rounded-lg border-l-4 border-sun pl-3 leading-relaxed${hl("tip")}`}>
            <strong>Tip:</strong> {item.tip}
          </p>
        </div>
      ) : (
        <button type="button" onClick={() => setShown(true)} className="min-h-11 self-start text-sm font-semibold text-brand underline">
          Show answer
        </button>
      )}
    </div>
  );
}

function Pill({ pressed, disabled, onClick, children }: { pressed: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="min-h-11 rounded-full border border-border px-4 text-sm font-medium disabled:opacity-50 aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-ink"
    >
      {children}
    </button>
  );
}

function ChipRow<T extends number>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <span className="w-28 shrink-0 text-sm text-muted">{label}</span>
      {options.map(([v, text]) => (
        <Pill key={v} pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </Pill>
      ))}
    </div>
  );
}

function useClock(intervalMs: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (intervalMs == null) return;
    // Read the time right away: a stale "now" would show a too-long countdown at first.
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const t = window.setInterval(tick, intervalMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
  }, [intervalMs]);
  return now;
}

const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));

function statusText(status: string, sleep: Sleep, now: number, last: boolean): string | null {
  const s = sleep.kind === "time" ? ` · stops in ${minutesLeft(sleep.until, now)} min` : sleep.kind === "track" ? " · stops after this track" : "";
  if (status === "playing") return `Playing${s}`;
  if (status === "paused") return `Paused${s}`;
  if (status === "ended") return last ? "End of the playlist. Press play to start over." : "Finished. Press play for the next track.";
  return s ? s.slice(3) : null;
}
