// Turns lessons, items and flashcards into audio "tracks": a list of short segments to speak (or
// pauses), plus the text blocks shown on screen while they play. Pure: no browser APIs, so it is
// unit-tested and can later be fed MP3 URLs (audio v2) without changing the player.
import { LETTERS, type Flashcard, type Lang, type Lesson, type StudyItem } from "@/lib/study-types";

/** One block of on-screen text; segments point at the block they belong to (for highlighting). */
export type Part = { id: string; label?: string; text: string };

export type Segment =
  | { kind: "say"; part: string; text: string; lang: Lang; audioUrl?: string }
  | { kind: "pause"; part: string; ms: number; think?: boolean };

export type Track = {
  id: string;
  kind: "lesson" | "item" | "card";
  title: string;
  lang: Lang;
  parts: Part[];
  segments: Segment[];
};

/** Browsers cut off long utterances (Chrome after ~15 s), so speak at most about this many characters at once. */
export const MAX_SEGMENT_CHARS = 220;

const NO_BREAK_AFTER = /(?:^|\s)(?:[A-Za-z]|Dr|Mr|Mrs|Ms|Sr|Jr|St|Sto|Sta|Gng|Bb|vs|No|Art|Sec)\.$/;

/** Split text into sentence-sized chunks of at most `max` characters (never mid-word unless a word is longer). */
export function splitSentences(text: string, max = MAX_SEGMENT_CHARS): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  // Sentence ends: . ! ? … followed by a space (keeps "e.g." style abbreviations mostly together
  // by requiring an uppercase/quote/digit start after the space).
  const rough = clean.split(/(?<=[.!?…]["”’)]?)\s+(?=["“‘(]?[A-Z0-9ÑÁÉÍÓÚ])/u);
  // Re-join after a lone letter ("A. Piaget", "J. Dewey") or a common title/abbreviation.
  const sentences: string[] = [];
  for (const s of rough) {
    const prev = sentences.at(-1);
    if (prev && NO_BREAK_AFTER.test(prev)) sentences[sentences.length - 1] = `${prev} ${s}`;
    else sentences.push(s);
  }
  const out: string[] = [];
  for (const s of sentences) {
    if (s.length <= max) {
      out.push(s);
      continue;
    }
    // Too long: break at commas/semicolons, then at spaces.
    let rest = s;
    while (rest.length > max) {
      const window = rest.slice(0, max + 1);
      let cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "), window.lastIndexOf(": "));
      if (cut < max / 3) cut = window.lastIndexOf(" ");
      if (cut <= 0) cut = max;
      else cut += 1; // keep the comma/space with the first chunk
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

const PHRASES = {
  en: { answer: "The answer is", why: "Why", tip: "Tip", examTip: "Exam tip", meaning: "Meaning" },
  fil: { answer: "Ang tamang sagot ay", why: "Bakit", tip: "Tip", examTip: "Exam tip", meaning: "Kahulugan" },
} as const;

function say(part: string, text: string, lang: Lang, audioUrl?: string): Segment[] {
  const chunks = splitSentences(text);
  // A recorded file (audio v2) covers the whole part, so it is never split.
  if (audioUrl) return chunks.length ? [{ kind: "say", part, text: chunks.join(" "), lang, audioUrl }] : [];
  return chunks.map((t) => ({ kind: "say", part, text: t, lang }));
}

const gap = (part: string, ms: number): Segment => ({ kind: "pause", part, ms });

/** A lesson: title, each key point in order, then the exam tip. */
export function lessonTrack(lesson: Lesson): Track {
  const lang = lesson.lang;
  const p = PHRASES[lang];
  const parts: Part[] = [{ id: "title", text: lesson.title }];
  const segments: Segment[] = [...say("title", lesson.title, lang), gap("title", 700)];
  lesson.points.forEach((point, i) => {
    const id = `p${i}`;
    parts.push({ id, label: String(i + 1), text: point });
    segments.push(...say(id, point, lang, lesson.audio_urls?.[i] ?? undefined), gap(id, 600));
  });
  if (lesson.exam_tip) {
    parts.push({ id: "tip", label: p.examTip, text: lesson.exam_tip });
    segments.push(...say("tip", `${p.examTip}: ${lesson.exam_tip}`, lang));
  }
  return { id: `lesson:${lesson.id}`, kind: "lesson", title: lesson.title, lang, parts, segments };
}

/**
 * A Q&A item: question and choices A–D, a pause to think (thinkSec; 0 = none), then the correct
 * answer, why it is right, and the tip. With `chosen` (Practice read-aloud after a wrong answer),
 * why that choice is wrong is read after the answer.
 */
export function itemTrack(item: StudyItem, opts: { thinkSec?: number; chosen?: number | null; title?: string } = {}): Track {
  const { thinkSec = 0, chosen = null, title = "Question" } = opts;
  const lang = item.lang;
  const p = PHRASES[lang];
  const ans = item.answer_index;
  const parts: Part[] = [{ id: "q", text: item.question }];
  const segments: Segment[] = [...say("q", item.question, lang), gap("q", 500)];
  item.choices.forEach((c, i) => {
    const id = `c${i}`;
    parts.push({ id, label: LETTERS[i], text: c });
    segments.push(...say(id, `${LETTERS[i]}. ${c}`, lang), gap(id, 350));
  });
  if (thinkSec > 0) {
    parts.push({ id: "think", text: "" });
    segments.push({ kind: "pause", part: "think", ms: thinkSec * 1000, think: true });
  }
  parts.push({ id: "answer", label: p.answer, text: `${LETTERS[ans]}. ${item.choices[ans]}` });
  segments.push(...say("answer", `${p.answer} ${LETTERS[ans]}. ${item.choices[ans]}`, lang), gap("answer", 500));
  if (chosen != null && chosen !== ans && item.why_wrong[chosen]) {
    const label = `${p.why} ${LETTERS[chosen]}${lang === "fil" ? " ay mali" : " is wrong"}`;
    parts.push({ id: "wrong", label, text: item.why_wrong[chosen]! });
    segments.push(...say("wrong", `${label}: ${item.why_wrong[chosen]}`, lang), gap("wrong", 500));
  }
  parts.push({ id: "why", label: p.why, text: item.why_correct });
  segments.push(...say("why", item.why_correct, lang), gap("why", 500));
  parts.push({ id: "tip", label: p.tip, text: item.tip });
  segments.push(...say("tip", `${p.tip}: ${item.tip}`, lang));
  return { id: `item:${item.id}`, kind: "item", title, lang, parts, segments };
}

/** A flashcard: the term, a short pause, then its meaning. */
export function cardTrack(card: Flashcard): Track {
  const lang = card.lang;
  return {
    id: `card:${card.id}`,
    kind: "card",
    title: card.front,
    lang,
    parts: [
      { id: "front", text: card.front },
      { id: "back", label: PHRASES[lang].meaning, text: card.back },
    ],
    segments: [...say("front", card.front, lang), gap("front", 1500), ...say("back", card.back, lang)],
  };
}
