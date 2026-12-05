import "server-only";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/auth";
import type { AreaCounts, Flashcard, ItemProgress, Lesson, StudyItem, Topic } from "@/lib/study-types";

// Server-side reads for the study app. Row Level Security decides what each user gets back:
// entitled users get the whole area, everyone else only the free sample.

export type Area = { id: string; name: string; kind: "gened" | "profed" | "major"; major_id: string | null };

const ITEM_COLUMNS =
  "id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, is_free_sample, legacy_id, created_at";

/** Areas for a member's exam: Gen Ed, Prof Ed, and the chosen major for BSEd. */
export function areaIdsFor(profile: Pick<Profile, "exam_id" | "major_id">): string[] {
  return ["gened", "profed", ...(profile.exam_id === "bsed" && profile.major_id ? [`major-${profile.major_id}`] : [])];
}

/** "Major: English" → "English" for compact headings. */
export const shortAreaName = (a: Pick<Area, "name">) => a.name.replace(/^Major:\s*/, "");

export async function getArea(areaId: string): Promise<Area> {
  const supabase = await createClient();
  const { data } = await supabase.from("areas").select("id, name, kind, major_id").eq("id", areaId).maybeSingle<Area>();
  if (!data) notFound();
  return data;
}

export async function getAreas(ids: string[]): Promise<Area[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("areas").select("id, name, kind, major_id").in("id", ids).order("sort_order");
  if (error) throw new Error(error.message);
  return (data ?? []) as Area[];
}

/** Does the signed-in user have paid access to this area? (false for visitors) */
export async function hasAreaAccess(areaId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("has_area_access", { p_area_id: areaId });
  if (error) throw new Error(error.message);
  return Boolean(data);
}

export async function getContentCounts(): Promise<Map<string, AreaCounts>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("area_content_counts");
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as AreaCounts[]).map((c) => [c.area_id, c]));
}

export async function getTopics(areaId: string): Promise<Topic[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("topics").select("id, name, sort_order").eq("area_id", areaId).order("sort_order");
  if (error) throw new Error(error.message);
  return (data ?? []) as Topic[];
}

/** Sort content by topic order, then by a stable key (legacy id / creation time). */
function byTopicThen<T extends { topic_id: string | null }>(topics: Topic[], key: (x: T) => string) {
  const order = new Map(topics.map((t) => [t.id, t.sort_order]));
  return (a: T, b: T) =>
    (order.get(a.topic_id ?? "") ?? 1e9) - (order.get(b.topic_id ?? "") ?? 1e9) || key(a).localeCompare(key(b));
}

type ItemRow = StudyItem & { legacy_id: string | null; created_at: string };
function stripItem(row: ItemRow): StudyItem {
  const item: Partial<ItemRow> = { ...row };
  delete item.legacy_id;
  delete item.created_at;
  return item as StudyItem;
}

export async function getItems(areaId: string, topics: Topic[]): Promise<StudyItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("items").select(ITEM_COLUMNS).eq("area_id", areaId).eq("status", "published");
  if (error) throw new Error(error.message);
  return ((data ?? []) as ItemRow[])
    .sort(byTopicThen(topics, (i) => i.legacy_id ?? i.created_at))
    .map(stripItem);
}

/** The signed-in user's weak items, across the given areas. */
export async function getWeakItems(areaIds: string[]): Promise<StudyItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("progress")
    .select(`updated_at, items!inner(${ITEM_COLUMNS})`)
    .eq("is_weak", true)
    .eq("items.status", "published")
    .in("items.area_id", areaIds)
    .order("updated_at", { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as { items: ItemRow }[]).map((r) => stripItem(r.items));
}

/** Split a list into lists of at most `size`. */
export function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function getProgress(itemIds: string[]): Promise<ItemProgress[]> {
  if (!itemIds.length) return [];
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return [];
  // In batches: hundreds of ids in one request make the URL too long for the API.
  const results = await Promise.all(
    chunks(itemIds, 100).map((ids) => supabase.from("progress").select("item_id, last_answer, correct, is_weak").in("item_id", ids)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
  return results.flatMap((r) => (r.data ?? []) as ItemProgress[]);
}

export type AreaProgress = { area_id: string; answered: number; correct: number; weak: number; last_activity: string | null };

export async function getMyAreaProgress(): Promise<Map<string, AreaProgress>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_area_progress");
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as AreaProgress[]).map((p) => [p.area_id, p]));
}

export async function getLessons(areaId: string): Promise<Lesson[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lessons")
    .select("id, area_id, topic_id, title, points, exam_tip, audio_urls, lang, sort_order, is_free_sample")
    .eq("area_id", areaId)
    .eq("status", "published")
    .order("sort_order");
  if (error) throw new Error(error.message);
  return (data ?? []) as Lesson[]; // author's order; topic grouping happens in the UI
}

export async function getFlashcards(areaId: string): Promise<Flashcard[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("flashcards")
    .select("id, area_id, topic_id, front, back, lang")
    .eq("area_id", areaId)
    .eq("status", "published")
    .order("sort_order");
  if (error) throw new Error(error.message);
  return (data ?? []) as Flashcard[];
}
