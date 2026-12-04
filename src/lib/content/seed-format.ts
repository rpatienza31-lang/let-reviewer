// Maps the prototype's JSON seed files (profed.json, gened.json, major-*.json) to table rows.
//
// Seed shape (as found in the prototype files):
//   { area: "profed",
//     lessons: [{ id, t: <title>, pts: [<paragraph>, …, "Exam tip: …"] }],
//     cards:   [[<front>, <back>], …],
//     items:   [{ id, t: <topic>, q, c: [4], a, r, w: [4, null at a], tip }] }

import type { ItemForValidation } from "./validate";

export type SeedItem = {
  id: string;
  t: string;
  q: string;
  c: string[];
  a: number;
  r: string;
  w: (string | null)[];
  tip: string;
  lang?: "en" | "fil";
  d?: "easy" | "average" | "hard";
};
export type SeedLesson = { id: string; t: string; pts: string[]; topic?: string };
export type SeedFile = {
  area: string;
  lessons?: SeedLesson[];
  cards?: [string, string][];
  items?: SeedItem[];
};

export type Lang = "en" | "fil";

export type MappedItem = ItemForValidation & {
  legacy_id: string;
  topic: string;
  difficulty: "easy" | "average" | "hard";
  lang: Lang;
  status: "published";
  is_free_sample: boolean;
};
export type MappedLesson = {
  legacy_id: string;
  area_id: string;
  topic: string | null;
  title: string;
  points: string[];
  exam_tip: string | null;
  lang: Lang;
  sort_order: number;
  status: "published";
  is_free_sample: boolean;
};
export type MappedCard = {
  legacy_id: string;
  area_id: string;
  front: string;
  back: string;
  lang: Lang;
  sort_order: number;
  status: "published";
};
export type MappedSeed = {
  area_id: string;
  topics: string[];
  items: MappedItem[];
  lessons: MappedLesson[];
  cards: MappedCard[];
  warnings: string[];
};

// Topics whose items are written in Filipino (spec: Filipino-subject items are in Filipino).
const FILIPINO_TOPIC = /\b(filipino|panitikan|wika|gramatika|retorika)\b/i;

export function detectLang(areaId: string, topic: string | null, explicit?: Lang): Lang {
  if (explicit) return explicit;
  if (areaId === "major-filipino") return "fil";
  return topic && FILIPINO_TOPIC.test(topic) ? "fil" : "en";
}

/**
 * Seed lessons carry a title but no topic. Match a lesson to the item topic whose name
 * appears in the title (longest match wins; a trailing letter is ignored so
 * "Philosophy" matches "Philosophies"). Returns null when nothing matches.
 */
export function matchLessonTopic(title: string, topics: string[]): string | null {
  const t = title.toLowerCase();
  let best: string | null = null;
  for (const topic of topics) {
    const name = topic.toLowerCase();
    const stem = name.length > 5 ? name.slice(0, -1) : name;
    if ((t.includes(name) || t.includes(stem)) && (!best || topic.length > best.length)) best = topic;
  }
  return best;
}

const EXAM_TIP = /^\s*exam tip\s*:\s*/i;

function slug(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

/**
 * The free sample (content/free-sample.json): the first N questions and lessons of every area, in file
 * order, plus any extra legacy ids listed.
 */
export type FreeSample = { firstPerArea?: { items?: number; lessons?: number }; items?: string[]; lessons?: string[] };

export function mapSeedFile(file: SeedFile, areaOverride?: string, free: FreeSample = {}): MappedSeed {
  const freeItems = new Set([...(free.items ?? []), ...(file.items ?? []).slice(0, free.firstPerArea?.items ?? 0).map((s) => s.id)]);
  const freeLessons = new Set([...(free.lessons ?? []), ...(file.lessons ?? []).slice(0, free.firstPerArea?.lessons ?? 0).map((l) => l.id)]);
  const area_id = areaOverride ?? file.area;
  if (!area_id) throw new Error("Seed file has no 'area' and none was given.");
  const warnings: string[] = [];

  const items: MappedItem[] = (file.items ?? []).map((s) => ({
    ref: s.id,
    legacy_id: s.id,
    area_id,
    topic: s.t.trim(),
    difficulty: s.d ?? "average",
    lang: detectLang(area_id, s.t, s.lang),
    question: s.q,
    choices: s.c,
    answer_index: s.a,
    why_correct: s.r,
    why_wrong: s.w,
    tip: s.tip,
    status: "published",
    is_free_sample: freeItems.has(s.id),
  }));

  const topics = [...new Set(items.map((i) => i.topic))];

  const lessons: MappedLesson[] = (file.lessons ?? []).map((l, idx) => {
    const pts = l.pts.map((p) => p.trim()).filter(Boolean);
    const last = pts.at(-1);
    const hasTip = last !== undefined && EXAM_TIP.test(last);
    const topic = l.topic ?? matchLessonTopic(l.t, topics);
    if (!topic) warnings.push(`Lesson ${l.id} ("${l.t}") matched no topic; it will be listed under the area.`);
    if (!hasTip) warnings.push(`Lesson ${l.id} has no closing "Exam tip:" point.`);
    return {
      legacy_id: l.id,
      area_id,
      topic,
      title: l.t.trim(),
      points: hasTip ? pts.slice(0, -1) : pts,
      exam_tip: hasTip ? last!.replace(EXAM_TIP, "").trim() : null,
      lang: detectLang(area_id, topic ?? l.t),
      sort_order: idx + 1,
      status: "published",
      is_free_sample: freeLessons.has(l.id),
    };
  });

  const cards: MappedCard[] = [];
  const seenCards = new Set<string>();
  (file.cards ?? []).forEach((card, idx) => {
    if (!Array.isArray(card) || card.length !== 2 || !card[0]?.trim() || !card[1]?.trim()) {
      warnings.push(`Card #${idx + 1} is not a [front, back] pair; skipped.`);
      return;
    }
    const legacy_id = `${area_id}:card:${slug(card[0])}`;
    if (seenCards.has(legacy_id)) {
      warnings.push(`Card "${card[0]}" appears twice; kept the first.`);
      return;
    }
    seenCards.add(legacy_id);
    cards.push({
      legacy_id,
      area_id,
      front: card[0].trim(),
      back: card[1].trim(),
      lang: detectLang(area_id, card[0]),
      sort_order: idx + 1,
      status: "published",
    });
  });

  return { area_id, topics, items, lessons, cards, warnings };
}
