// Voice choice for the Web Speech API (spec §10):
//   English items: en-PH → any English.   Filipino items: fil / tl → en-PH → any English.
// Pure (takes a plain list), so it is unit-tested without a browser.
import type { Lang } from "@/lib/study-types";

export type VoiceInfo = { voiceURI: string; name: string; lang: string; default?: boolean; localService?: boolean };

const norm = (tag: string) => tag.toLowerCase().replace("_", "-");
const isEnPH = (v: VoiceInfo) => norm(v.lang) === "en-ph";
const isEnglish = (v: VoiceInfo) => norm(v.lang).startsWith("en");
export const isFilipino = (v: VoiceInfo) => /^(fil|tl)(-|$)/.test(norm(v.lang));

/** Prefer the device's own (offline) voice, then its default, among equally good matches. */
function best<T extends VoiceInfo>(list: T[]): T | undefined {
  return [...list].sort((a, b) => Number(!!b.localService) - Number(!!a.localService) || Number(!!b.default) - Number(!!a.default))[0];
}

/**
 * Pick a voice. `preferredURI` (from Settings) wins when it exists and suits the language.
 * Returns undefined when there are no voices: the browser then uses its default, if any.
 */
export function pickVoice<T extends VoiceInfo>(voices: T[], lang: Lang, preferredURI?: string | null): T | undefined {
  if (!voices.length) return undefined;
  const preferred = preferredURI ? voices.find((v) => v.voiceURI === preferredURI) : undefined;
  if (lang === "fil") {
    if (preferred && (isFilipino(preferred) || isEnglish(preferred))) return preferred;
    return best(voices.filter(isFilipino)) ?? best(voices.filter(isEnPH)) ?? best(voices.filter(isEnglish)) ?? best(voices);
  }
  if (preferred && isEnglish(preferred)) return preferred;
  return best(voices.filter(isEnPH)) ?? best(voices.filter(isEnglish)) ?? best(voices);
}

/** The BCP-47 tag to put on an utterance, so the browser picks a sensible voice even without `voice`. */
export function utteranceLang(lang: Lang, voice?: VoiceInfo): string {
  if (voice) return voice.lang.replace("_", "-");
  return lang === "fil" ? "fil-PH" : "en-PH";
}
