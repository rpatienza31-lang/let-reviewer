import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { StudyItem } from "@/lib/study-types";
import { chunks } from "@/lib/study";
export { PASSING_PCT, formatDuration, isPassing, pct, shortDate } from "./mock-format";

export const MOCK_SIZES = [20, 50, 100, 150] as const;
export const FULL_LENGTH = 150; // a full LET area has 150 items

import type { MockItem } from "@/components/study/mock-exam";
export type { MockItem };

export type AttemptSummary = {
  id: string;
  area_id: string;
  score: number;
  total: number;
  duration_sec: number | null;
  time_limit_sec: number | null;
  submitted_at: string;
};

export async function getSecondsPerItem(): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase.from("app_settings").select("mock_seconds_per_item").maybeSingle();
  return data?.mock_seconds_per_item ?? 60;
}

/** How many items the user can be tested on in this area (all for members, free sample otherwise). */
export async function countPool(areaId: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("items")
    .select("id", { count: "exact", head: true })
    .eq("area_id", areaId)
    .eq("status", "published");
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** A random set of n items from the user's pool. */
export async function drawMockItems(areaId: string, n: number): Promise<MockItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("items")
    .select("id, topic_id, lang, question, choices")
    .eq("area_id", areaId)
    .eq("status", "published");
  if (error) throw new Error(error.message);
  const pool = (data ?? []) as MockItem[];
  // Fisher–Yates shuffle, then take n.
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

export async function getAttempts(areaId?: string): Promise<AttemptSummary[]> {
  const supabase = await createClient();
  let q = supabase
    .from("mock_attempts")
    .select("id, area_id, score, total, duration_sec, time_limit_sec, submitted_at")
    .order("submitted_at", { ascending: true })
    .limit(200);
  if (areaId) q = q.eq("area_id", areaId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as AttemptSummary[];
}

export type AttemptDetail = AttemptSummary & {
  item_ids: string[];
  answers: number[];
  flagged: boolean[] | null;
  items: Map<string, StudyItem>;
};

export async function getAttempt(id: string): Promise<AttemptDetail | null> {
  const supabase = await createClient();
  const { data: a } = await supabase
    .from("mock_attempts")
    .select("id, area_id, score, total, duration_sec, time_limit_sec, submitted_at, item_ids, answers, flagged")
    .eq("id", id)
    .maybeSingle();
  if (!a) return null;
  // In batches: a 500-item exam in one request makes the URL too long for the API.
  const results = await Promise.all(
    chunks(a.item_ids as string[], 100).map((ids) =>
      supabase
        .from("items")
        .select("id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, is_free_sample")
        .in("id", ids),
    ),
  );
  const error = results.find((r) => r.error)?.error;
  if (error) throw new Error(error.message);
  const items = results.flatMap((r) => r.data ?? []);
  return { ...(a as Omit<AttemptDetail, "items">), items: new Map(((items ?? []) as StudyItem[]).map((i) => [i.id, i])) };
}

