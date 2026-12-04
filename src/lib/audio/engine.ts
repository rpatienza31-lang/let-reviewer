// Plays tracks segment by segment through the Web Speech API (or an MP3 when a segment has an
// audioUrl — audio v2). No React here; browser objects are injected so it runs under unit tests.
//
// Reliability notes (mobile Chrome / Safari):
//  - speechSynthesis.pause()/resume() are unreliable on Android, so "pause" cancels speech and
//    "resume" replays the current (short) segment.
//  - cancel() fires onend/onerror for the cancelled utterance; every run carries a generation
//    number and stale callbacks are ignored.
//  - Some engines never fire onend; a watchdog moves on after a generous estimate.
import type { Lang } from "@/lib/study-types";
import type { Segment, Track } from "./script";

export interface UtteranceLike {
  text: string;
  rate: number;
  lang: string;
  voice: unknown;
  onend: ((e?: unknown) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
}
export interface SynthLike {
  speak(u: UtteranceLike): void;
  cancel(): void;
}
export interface AudioLike {
  playbackRate: number;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play(): Promise<void> | void;
  pause(): void;
}

export type EngineDeps = {
  synth: SynthLike | null;
  makeUtterance: (text: string) => UtteranceLike;
  makeAudio?: (url: string) => AudioLike;
  /** Voice and language tag for a segment's language (from voices.ts + the user's settings). */
  voiceFor: (lang: Lang) => { voice: unknown; lang: string };
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
};

export type PlayerStatus = "idle" | "playing" | "paused" | "ended";
export type PlayerError = "unsupported" | "blocked" | "failed" | null;

export type PlayerState = {
  owner: string | null;
  status: PlayerStatus;
  trackIndex: number;
  segIndex: number;
  /** The on-screen part being read (for highlighting). */
  part: string | null;
  /** While a thinking pause runs: when it ends (ms timestamp), for the countdown. */
  thinkEndsAt: number | null;
  /** While paused inside a thinking pause: ms left. */
  thinkLeftMs: number | null;
  error: PlayerError;
  trackCount: number;
};

export type PlayerOptions = {
  rate: number;
  autoAdvance: boolean;
  stopAfterTrack: boolean;
  /** Thinking time for Q&A pauses (overrides the track's own value, so a new setting applies at once). */
  thinkMs: number | null;
};

const GAP_BETWEEN_TRACKS_MS = 900;

export class AudioPlayer {
  private deps: Required<Omit<EngineDeps, "makeAudio">> & Pick<EngineDeps, "makeAudio">;
  private tracks: Track[] = [];
  private gen = 0;
  private timer: unknown = null;
  private watchdog: unknown = null;
  private audio: AudioLike | null = null;
  private pauseLeft: number | null = null;
  private listeners = new Set<() => void>();
  private failures = 0;
  opts: PlayerOptions = { rate: 1, autoAdvance: true, stopAfterTrack: false, thinkMs: null };
  state: PlayerState = { owner: null, status: "idle", trackIndex: 0, segIndex: 0, part: null, thinkEndsAt: null, thinkLeftMs: null, error: null, trackCount: 0 };

  constructor(deps: EngineDeps) {
    this.deps = {
      now: () => Date.now(),
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: (t) => globalThis.clearTimeout(t as ReturnType<typeof setTimeout>),
      ...deps,
    };
  }

  // ── public API ──
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getState = () => this.state;
  get currentTrack(): Track | undefined {
    return this.tracks[this.state.trackIndex];
  }

  /** Replace the playlist (stops whatever was playing, possibly for another owner). */
  load(tracks: Track[], owner: string, trackIndex = 0) {
    this.halt();
    this.tracks = tracks;
    this.pauseLeft = null;
    this.set({ owner, status: "idle", trackIndex: clampIndex(trackIndex, tracks.length), segIndex: 0, part: null, thinkEndsAt: null, thinkLeftMs: null, error: null, trackCount: tracks.length });
  }

  play() {
    if (!this.tracks.length) return;
    if (!this.deps.synth && !this.hasRecordedAudio()) return this.set({ error: "unsupported" });
    if (this.state.status === "playing") return;
    if (this.state.status === "ended") {
      // Finished a track without auto-advance: go on to the next (or start over at the end).
      const next = this.state.trackIndex + 1 < this.tracks.length ? this.state.trackIndex + 1 : 0;
      this.set({ trackIndex: next, segIndex: 0 });
      this.pauseLeft = null;
    }
    this.failures = 0;
    this.set({ status: "playing", error: null });
    this.run();
  }

  pause() {
    if (this.state.status !== "playing") return;
    const seg = this.segment();
    if (seg?.kind === "pause" && this.state.thinkEndsAt != null) this.pauseLeft = Math.max(0, this.state.thinkEndsAt - this.deps.now());
    else if (seg?.kind === "pause") this.pauseLeft = null;
    this.halt();
    this.set({ status: "paused", thinkEndsAt: null, thinkLeftMs: seg?.kind === "pause" && seg.think ? this.pauseLeft : null });
  }

  toggle() {
    if (this.state.status === "playing") this.pause();
    else this.play();
  }

  /** Stop and forget the position within the track. */
  stop() {
    this.halt();
    this.pauseLeft = null;
    this.set({ status: "idle", segIndex: 0, part: null, thinkEndsAt: null, thinkLeftMs: null });
  }

  /** Jump to a track; keeps playing if it was playing. */
  jump(trackIndex: number, autoplay = this.state.status === "playing") {
    if (!this.tracks.length) return;
    this.halt();
    this.pauseLeft = null;
    // Skipping while paused stays paused (ready to play the new track); from idle it stays idle.
    const status = autoplay ? "playing" : this.state.status === "idle" ? "idle" : "paused";
    this.set({ trackIndex: clampIndex(trackIndex, this.tracks.length), segIndex: 0, part: null, thinkEndsAt: null, thinkLeftMs: null, status });
    if (autoplay) this.run();
  }

  next() {
    if (this.state.trackIndex + 1 < this.tracks.length) this.jump(this.state.trackIndex + 1);
  }

  /** Previous: restart this track if we are a few segments in, else go to the previous track. */
  prev() {
    if (this.state.segIndex > 1 || this.state.trackIndex === 0) this.jump(this.state.trackIndex);
    else this.jump(this.state.trackIndex - 1);
  }

  setOptions(o: Partial<PlayerOptions>) {
    const rateChanged = o.rate != null && o.rate !== this.opts.rate;
    this.opts = { ...this.opts, ...o };
    // New speed: restart the sentence being read so the change is heard at once.
    if (rateChanged && this.state.status === "playing" && this.segment()?.kind === "say") {
      this.halt();
      this.run();
    }
  }

  // ── internals ──
  private set(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private segment(): Segment | undefined {
    return this.tracks[this.state.trackIndex]?.segments[this.state.segIndex];
  }

  private hasRecordedAudio() {
    return !!this.deps.makeAudio && this.tracks.some((t) => t.segments.every((s) => s.kind === "pause" || !!s.audioUrl));
  }

  /** Cancel anything in flight and invalidate its callbacks. */
  private halt() {
    this.gen++;
    if (this.timer != null) this.deps.clearTimeout(this.timer);
    if (this.watchdog != null) this.deps.clearTimeout(this.watchdog);
    this.timer = this.watchdog = null;
    if (this.audio) {
      this.audio.onended = this.audio.onerror = null;
      this.audio.pause();
      this.audio = null;
    }
    try {
      this.deps.synth?.cancel();
    } catch {
      /* ignore */
    }
  }

  private run() {
    const g = ++this.gen;
    const track = this.tracks[this.state.trackIndex];
    const seg = this.segment();
    if (!track) return this.set({ status: "ended" });
    if (!seg) return this.trackEnded(g);

    if (seg.kind === "pause") {
      const ms = this.pauseLeft ?? (seg.think && this.opts.thinkMs != null ? this.opts.thinkMs : seg.ms);
      this.pauseLeft = null;
      this.set({ part: seg.part, thinkEndsAt: seg.think ? this.deps.now() + ms : null, thinkLeftMs: null });
      this.timer = this.deps.setTimeout(() => this.advance(g), ms);
      return;
    }

    this.set({ part: seg.part, thinkEndsAt: null, thinkLeftMs: null });
    if (seg.audioUrl && this.deps.makeAudio) return this.playRecorded(g, seg);
    this.speak(g, seg);
  }

  private speak(g: number, seg: Extract<Segment, { kind: "say" }>) {
    const synth = this.deps.synth;
    if (!synth) return this.advance(g);
    const u = this.deps.makeUtterance(seg.text);
    const { voice, lang } = this.deps.voiceFor(seg.lang);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = this.opts.rate;
    u.onend = () => this.advance(g);
    u.onerror = (e) => {
      if (g !== this.gen) return;
      const err = e?.error;
      if (err === "interrupted" || err === "canceled") return;
      if (err === "not-allowed") {
        // Autoplay rule: speech must start from a tap.
        this.halt();
        return this.set({ status: "paused", error: "blocked" });
      }
      // Skip a segment the engine can't say; give up after several in a row.
      if (++this.failures >= 3) {
        this.halt();
        return this.set({ status: "paused", error: "failed" });
      }
      this.advance(g);
    };
    // Watchdog: about 12 characters a second at 1×, doubled, plus slack.
    const estimate = ((seg.text.length / 12) * 1000 * 2) / this.opts.rate + 4000;
    this.watchdog = this.deps.setTimeout(() => this.advance(g), estimate);
    synth.speak(u);
  }

  private playRecorded(g: number, seg: Extract<Segment, { kind: "say" }>) {
    const a = this.deps.makeAudio!(seg.audioUrl!);
    this.audio = a;
    a.playbackRate = this.opts.rate;
    a.onended = () => this.advance(g);
    a.onerror = () => {
      if (g !== this.gen) return;
      this.audio = null;
      this.speak(g, seg); // fall back to the device voice
    };
    void Promise.resolve(a.play()).catch(() => a.onerror?.());
  }

  private advance(g: number) {
    if (g !== this.gen) return;
    if (this.watchdog != null) this.deps.clearTimeout(this.watchdog);
    this.watchdog = null;
    if (this.segment()?.kind === "say") this.failures = 0;
    this.set({ segIndex: this.state.segIndex + 1 });
    this.run();
  }

  private trackEnded(g: number) {
    const last = this.state.trackIndex + 1 >= this.tracks.length;
    if (this.opts.stopAfterTrack || !this.opts.autoAdvance || last) {
      this.opts.stopAfterTrack = false;
      return this.set({ status: "ended", part: null, thinkEndsAt: null });
    }
    this.set({ part: null, thinkEndsAt: null });
    this.timer = this.deps.setTimeout(() => {
      if (g !== this.gen) return;
      this.set({ trackIndex: this.state.trackIndex + 1, segIndex: 0 });
      this.run();
    }, GAP_BETWEEN_TRACKS_MS);
  }
}

const clampIndex = (i: number, n: number) => Math.max(0, Math.min(i, Math.max(0, n - 1)));
