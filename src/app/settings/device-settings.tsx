"use client";
import { useMemo } from "react";
import { useStoredString, writeStore } from "@/lib/browser-store";
import { DEFAULT_DISPLAY, DISPLAY_KEY, applyDisplay, type DisplayPrefs } from "@/lib/display-prefs";
import { isFilipino } from "@/lib/audio/voices";
import type { Track } from "@/lib/audio/script";
import type { Lang } from "@/lib/study-types";
import { SPEEDS, THINK_TIMES, useAudioSettings, useOwnerId, usePlayer, useVoices } from "@/components/audio/audio-runtime";
import { ERROR_TEXT, VoiceNotice } from "@/components/audio/read-aloud";

const SAMPLE: Record<Lang, string> = {
  en: "Magandang araw! This is how questions and lessons will sound.",
  fil: "Magandang araw! Ganito babasahin ang mga tanong na nasa Filipino.",
};

/** Settings kept on this device: listening and display. */
export function DeviceSettings() {
  const [audio, setAudio] = useAudioSettings();
  const { voices, supported, ready } = useVoices();
  const owner = useOwnerId("settings");
  const { player, state, mine } = usePlayer(owner);

  const [rawDisplay] = useStoredString(DISPLAY_KEY);
  const display: DisplayPrefs = useMemo(() => {
    try {
      return { ...DEFAULT_DISPLAY, ...(rawDisplay ? JSON.parse(rawDisplay) : {}) };
    } catch {
      return DEFAULT_DISPLAY;
    }
  }, [rawDisplay]);
  const setDisplay = (patch: Partial<DisplayPrefs>) => {
    const next = { ...display, ...patch };
    writeStore(DISPLAY_KEY, next);
    applyDisplay(next);
  };

  const english = voices.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith("en"));
  const filipino = voices.filter((v) => isFilipino(v));

  const test = (lang: Lang) => {
    if (!player) return;
    const track: Track = { id: `test:${lang}`, kind: "card", title: "Test", lang, parts: [{ id: "t", text: SAMPLE[lang] }], segments: [{ kind: "say", part: "t", text: SAMPLE[lang], lang }] };
    player.load([track], owner);
    player.play();
  };

  return (
    <>
      <section aria-labelledby="listen-h" className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5">
        <h2 id="listen-h" className="text-lg font-semibold">Listening</h2>
        <Choices label="Voice speed" options={SPEEDS.map((s) => [s, `${s}×`] as const)} value={audio.rate} onChange={(rate) => setAudio({ rate })} />
        <Choices
          label="Thinking time"
          hint="Pause after the choices in Listen mode, before the answer is read."
          options={THINK_TIMES.map((t) => [t, `${t} s`] as const)}
          value={audio.thinkSec}
          onChange={(thinkSec) => setAudio({ thinkSec })}
        />
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={audio.autoAdvance} onChange={(e) => setAudio({ autoAdvance: e.target.checked })} className="size-5 accent-brand" />
          Auto-play the next track in Listen mode
        </label>

        {ready && !supported ? (
          <VoiceNotice />
        ) : (
          <>
            <VoiceSelect
              label="English voice"
              value={audio.voiceEn}
              voices={english}
              onChange={(voiceEn) => setAudio({ voiceEn })}
              onTest={() => test("en")}
            />
            <VoiceSelect
              label="Filipino voice"
              hint={filipino.length ? undefined : "No Filipino voice on this device; Filipino items use an English voice."}
              value={audio.voiceFil}
              voices={[...filipino, ...english]}
              onChange={(voiceFil) => setAudio({ voiceFil })}
              onTest={() => test("fil")}
            />
            <VoiceNotice />
            {mine && state.error && <p role="status" className="text-sm text-muted">{ERROR_TEXT[state.error]}</p>}
          </>
        )}
      </section>

      <section aria-labelledby="display-h" className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5">
        <h2 id="display-h" className="text-lg font-semibold">Display</h2>
        <Choices
          label="Theme"
          options={[["system", "Auto"], ["light", "Light"], ["dark", "Dark"]] as const}
          value={display.theme}
          onChange={(theme) => setDisplay({ theme })}
        />
        <Choices
          label="Text size"
          options={[["normal", "Normal"], ["large", "Large"], ["xlarge", "Extra large"]] as const}
          value={display.textSize}
          onChange={(textSize) => setDisplay({ textSize })}
        />
      </section>
      <p className="text-sm text-muted">These settings are saved on this device.</p>
    </>
  );
}

function Choices<T extends string | number>(props: { label: string; hint?: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={props.label}>
      <span className="font-medium">{props.label}</span>
      {props.hint && <span className="-mt-1 text-sm text-muted">{props.hint}</span>}
      <div className="flex flex-wrap gap-2">
        {props.options.map(([v, text]) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={v === props.value}
            onClick={() => props.onChange(v)}
            className="min-h-11 rounded-full border border-border px-4 text-sm font-medium aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-brand-ink"
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function VoiceSelect(props: { label: string; hint?: string; value: string | null; voices: SpeechSynthesisVoice[]; onChange: (v: string | null) => void; onTest: () => void }) {
  const id = props.label.replace(/\s+/g, "-").toLowerCase();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-medium">{props.label}</label>
      {props.hint && <span className="-mt-1 text-sm text-muted">{props.hint}</span>}
      <div className="flex gap-2">
        <select
          id={id}
          value={props.value ?? ""}
          onChange={(e) => props.onChange(e.target.value || null)}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3"
        >
          <option value="">Automatic (recommended)</option>
          {props.voices.map((v) => (
            <option key={v.voiceURI} value={v.voiceURI}>
              {v.name} ({v.lang})
            </option>
          ))}
        </select>
        <button type="button" onClick={props.onTest} className="min-h-11 shrink-0 rounded-xl border border-border bg-surface px-4 text-sm font-semibold">
          🔊 Test
        </button>
      </div>
    </div>
  );
}
