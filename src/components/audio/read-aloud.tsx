"use client";
import type { Track } from "@/lib/audio/script";
import type { PlayerError } from "@/lib/audio/engine";
import { useOwnerId, usePlayer, useVoices } from "./audio-runtime";

export const ERROR_TEXT: Record<Exclude<PlayerError, null>, string> = {
  unsupported: "This browser can’t read aloud. You can still read the text on screen.",
  blocked: "Your browser needs a tap to start speaking. Tap play again.",
  failed: "The voice stopped working. Try again, or check your phone’s text-to-speech settings.",
};

/** A "Read aloud" toggle for one thing on screen (a practice item, a flashcard). */
export function ReadAloudButton({
  build,
  label = "Read aloud",
  className = "",
}: {
  build: () => Track[];
  label?: string;
  className?: string;
}) {
  const owner = useOwnerId("read");
  const { player, state, mine } = usePlayer(owner);
  const { supported, ready } = useVoices();
  const reading = mine && state.status === "playing";
  if (ready && !supported) return null; // no speech at all: hide the button, the text is all there

  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <button
        type="button"
        aria-pressed={reading}
        onClick={() => {
          if (!player) return;
          if (reading) return player.stop();
          player.load(build(), owner);
          player.play();
        }}
        className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-semibold aria-pressed:border-brand aria-pressed:bg-brand-soft aria-pressed:text-brand"
      >
        <span aria-hidden="true">{reading ? "■" : "🔊"}</span>
        {reading ? "Stop reading" : label}
      </button>
      {mine && state.error && (
        <p role="status" className="text-sm text-muted">
          {ERROR_TEXT[state.error]}
        </p>
      )}
    </div>
  );
}

/** Friendly notes about the device's voices (none at all, no Filipino voice). */
export function VoiceNotice({ needsFilipino = false }: { needsFilipino?: boolean }) {
  const { supported, ready, noVoices, hasFilipino, voices } = useVoices();
  if (!ready) return null;
  if (!supported)
    return (
      <p role="status" className="rounded-2xl border border-border bg-surface p-4 text-sm">
        This browser can’t read aloud. The text is all here for you to read — or try Chrome or Safari.
      </p>
    );
  if (noVoices)
    return (
      <p role="status" className="rounded-2xl border border-sun bg-sun/10 p-4 text-sm leading-relaxed">
        We couldn’t find a voice on this device. You can still read along below. On Android, install or
        turn on <strong>Speech Services by Google</strong> (Settings → Accessibility → Text-to-speech).
      </p>
    );
  if (needsFilipino && !hasFilipino && voices.length > 0)
    return <p className="text-sm text-muted">No Filipino voice on this device, so Filipino items are read with an English voice.</p>;
  return null;
}
