"use client";
// One audio player for the whole app (only one thing reads aloud at a time), the device's voices,
// and the listening settings. Also: keeps the screen awake while playing (where the browser allows)
// and tells the study timer that listening counts as study time.
import { useEffect, useId, useMemo, useSyncExternalStore } from "react";
import { readStore, useStoredString, writeStore } from "@/lib/browser-store";
import { AudioPlayer, type PlayerState, type AudioLike, type SynthLike, type UtteranceLike } from "@/lib/audio/engine";
import { isFilipino, pickVoice, utteranceLang, type VoiceInfo } from "@/lib/audio/voices";
import type { Lang } from "@/lib/study-types";

// ── settings (per device) ──
export const AUDIO_SETTINGS_KEY = "let:audio";
export const SPEEDS = [0.8, 1, 1.2, 1.5] as const;
export const THINK_TIMES = [3, 5, 8] as const;
export type AudioSettings = {
  rate: (typeof SPEEDS)[number];
  thinkSec: (typeof THINK_TIMES)[number];
  autoAdvance: boolean;
  voiceEn: string | null;
  voiceFil: string | null;
};
export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { rate: 1, thinkSec: 5, autoAdvance: true, voiceEn: null, voiceFil: null };

function parseSettings(raw: string | null): AudioSettings {
  try {
    const s = { ...DEFAULT_AUDIO_SETTINGS, ...(raw ? JSON.parse(raw) : {}) } as AudioSettings;
    if (!SPEEDS.includes(s.rate)) s.rate = 1;
    if (!THINK_TIMES.includes(s.thinkSec)) s.thinkSec = 5;
    return s;
  } catch {
    return DEFAULT_AUDIO_SETTINGS;
  }
}
const currentSettings = () => parseSettings(JSON.stringify(readStore(AUDIO_SETTINGS_KEY, {})));

export function useAudioSettings(): [AudioSettings, (patch: Partial<AudioSettings>) => void] {
  const [raw] = useStoredString(AUDIO_SETTINGS_KEY);
  const settings = useMemo(() => parseSettings(raw), [raw]);
  const update = (patch: Partial<AudioSettings>) => {
    const next = { ...currentSettings(), ...patch };
    writeStore(AUDIO_SETTINGS_KEY, next);
    player()?.setOptions({ rate: next.rate, autoAdvance: next.autoAdvance, thinkMs: next.thinkSec * 1000 });
  };
  return [settings, update];
}

// ── voices ──
type VoiceState = { supported: boolean; voices: SpeechSynthesisVoice[]; ready: boolean };
const SERVER_VOICES: VoiceState = { supported: false, voices: [], ready: false };
let voiceState: VoiceState = SERVER_VOICES;
const voiceListeners = new Set<() => void>();
let voicesStarted = false;

function startVoices() {
  if (voicesStarted || typeof window === "undefined") return;
  voicesStarted = true;
  const synth = "speechSynthesis" in window ? window.speechSynthesis : null;
  const set = (s: Partial<VoiceState>) => {
    voiceState = { ...voiceState, ...s };
    voiceListeners.forEach((l) => l());
  };
  if (!synth) return set({ supported: false, ready: true });
  const load = () => {
    const voices = synth.getVoices();
    set({ supported: true, voices, ready: voices.length > 0 || voiceState.ready });
  };
  load();
  synth.addEventListener?.("voiceschanged", load);
  // Some browsers never fire voiceschanged: after a moment, treat what we have as final.
  window.setTimeout(() => set({ ready: true }), 2000);
}

export function useVoices() {
  useEffect(startVoices, []);
  const state = useSyncExternalStore(
    (cb) => {
      voiceListeners.add(cb);
      return () => void voiceListeners.delete(cb);
    },
    () => voiceState,
    () => SERVER_VOICES, // also used while hydrating, so the first render matches the server's
  );
  return {
    ...state,
    noVoices: state.supported && state.ready && state.voices.length === 0,
    hasFilipino: state.voices.some((v) => isFilipino(v)),
  };
}

export function voiceFor(lang: Lang) {
  const s = currentSettings();
  const voice = pickVoice<SpeechSynthesisVoice & VoiceInfo>(voiceState.voices, lang, lang === "fil" ? s.voiceFil : s.voiceEn);
  return { voice: voice ?? null, lang: utteranceLang(lang, voice) };
}

// ── the player ──
let instance: AudioPlayer | null = null;
const IDLE: PlayerState = { owner: null, status: "idle", trackIndex: 0, segIndex: 0, part: null, thinkEndsAt: null, thinkLeftMs: null, error: null, trackCount: 0 };

export function player(): AudioPlayer | null {
  if (typeof window === "undefined") return null;
  if (instance) return instance;
  const synth = "speechSynthesis" in window ? window.speechSynthesis : null;
  instance = new AudioPlayer({
    synth: synth as unknown as SynthLike | null,
    makeUtterance: (text) => new SpeechSynthesisUtterance(text) as unknown as UtteranceLike,
    makeAudio: (url) => new Audio(url) as unknown as AudioLike,
    voiceFor,
  });
  const s = currentSettings();
  instance.setOptions({ rate: s.rate, autoAdvance: s.autoAdvance, thinkMs: s.thinkSec * 1000 });
  keepAwakeWhilePlaying(instance);
  return instance;
}

/** Subscribe to the player. `mine` is true when this component's playlist is the one loaded. */
export function usePlayer(owner: string) {
  const p = player();
  const state = useSyncExternalStore(
    (cb) => p?.subscribe(cb) ?? (() => {}),
    () => p?.getState() ?? IDLE,
    () => IDLE,
  );
  useEffect(startVoices, []);
  // Leaving the screen stops what this component started.
  useEffect(() => () => {
    if (instance?.state.owner === owner) instance.stop();
  }, [owner]);
  return { player: p, state, mine: state.owner === owner };
}

export function useOwnerId(prefix: string) {
  return `${prefix}:${useId()}`;
}

// Screen wake lock + study-time pings while audio plays.
function keepAwakeWhilePlaying(p: AudioPlayer) {
  type Sentinel = { release(): Promise<void> };
  let lock: Sentinel | null = null;
  let ping: number | null = null;
  let playing = false;
  const wakeLock = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<Sentinel> } }).wakeLock;
  const acquire = async () => {
    if (!wakeLock || lock || document.visibilityState !== "visible") return;
    try {
      lock = await wakeLock.request("screen");
      if (!playing) void release();
    } catch {
      lock = null; // not allowed (battery saver, iframe…): the on-screen note still applies
    }
  };
  const release = async () => {
    const l = lock;
    lock = null;
    await l?.release().catch(() => {});
  };
  p.subscribe(() => {
    const now = p.state.status === "playing";
    if (now === playing) return;
    playing = now;
    if (playing) {
      void acquire();
      window.dispatchEvent(new Event("let:study-active"));
      ping = window.setInterval(() => window.dispatchEvent(new Event("let:study-active")), 15_000);
    } else {
      void release();
      if (ping != null) window.clearInterval(ping);
      ping = null;
    }
  });
  // The browser drops the lock when the page is hidden; take it again on return.
  document.addEventListener("visibilitychange", () => playing && void acquire());
}

const noop = () => () => {};
/** Whether the screen can be kept awake (false during server render, so hydration matches). */
export function useWakeLockSupported() {
  return useSyncExternalStore(noop, () => "wakeLock" in navigator, () => false);
}
