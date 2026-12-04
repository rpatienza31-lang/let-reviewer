// Builds the Listen playlist: lessons and Q&A tracks grouped by topic. Pure (unit-tested).
import { itemTrack, lessonTrack, type Track } from "./script";
import type { Lesson, StudyItem, Topic } from "@/lib/study-types";

export type What = "all" | "lessons" | "qa";
export type Entry = { track: Track; label: string; topic: string | null };

/** Lessons and items of each topic together, topics in order; untopiced content last. */
export function buildPlaylist(args: { lessons: Lesson[]; items: StudyItem[]; topics: Topic[]; what: What; topic: string; weakIds: Set<string> | null }): Entry[] {
  const { topics, what, topic, weakIds } = args;
  const topicName = new Map(topics.map((t) => [t.id, t.name]));
  const rank = new Map(topics.map((t, i) => [t.id, i]));
  const order = (id: string | null) => (id != null && rank.has(id) ? rank.get(id)! : topics.length);
  const lessons = what === "qa" || weakIds ? [] : args.lessons.filter((l) => !topic || l.topic_id === topic);
  const items = what === "lessons" ? [] : args.items.filter((i) => (!topic || i.topic_id === topic) && (!weakIds || weakIds.has(i.id)));
  const groups = new Map<number, { lessons: Lesson[]; items: StudyItem[] }>();
  for (const l of lessons) (groups.get(order(l.topic_id)) ?? groups.set(order(l.topic_id), { lessons: [], items: [] }).get(order(l.topic_id))!).lessons.push(l);
  for (const i of items) (groups.get(order(i.topic_id)) ?? groups.set(order(i.topic_id), { lessons: [], items: [] }).get(order(i.topic_id))!).items.push(i);
  const out: Entry[] = [];
  let q = 0;
  for (const [, g] of [...groups].sort((a, b) => a[0] - b[0])) {
    for (const l of g.lessons) out.push({ track: lessonTrack(l), label: "Lesson", topic: l.topic_id ? topicName.get(l.topic_id) ?? null : null });
    for (const i of g.items) {
      q += 1;
      // The thinking time here is a placeholder: the player uses the current setting.
      out.push({ track: itemTrack(i, { thinkSec: 5, title: `Q&A ${q}` }), label: `Q&A ${q}`, topic: i.topic_id ? topicName.get(i.topic_id) ?? null : null });
    }
  }
  return out;
}

