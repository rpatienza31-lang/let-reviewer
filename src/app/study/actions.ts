"use server";

import { createClient } from "@/lib/supabase/server";

export type SaveResult = { ok: true; correct: boolean } | { ok: false; error: string };

/** Save a Practice answer. The database scores it and updates weak items. */
export async function recordAnswer(itemId: string, choice: number): Promise<SaveResult> {
  if (!Number.isInteger(choice) || choice < 0 || choice > 3) return { ok: false, error: "Invalid choice" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_answer", { p_item_id: itemId, p_choice: choice });
  if (error) return { ok: false, error: error.message };
  return { ok: true, correct: Boolean(data) };
}

export type ReportResult = { ok: true } | { ok: false; error: string };

export async function reportItem(itemId: string, message: string): Promise<ReportResult> {
  const text = message.trim();
  if (text.length < 3) return { ok: false, error: "Please describe the problem in a few words." };
  if (text.length > 2000) return { ok: false, error: "Please keep it under 2,000 characters." };
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const uid = claims?.claims?.sub;
  if (!uid) return { ok: false, error: "Sign in to report a problem." };
  const { error } = await supabase.from("item_reports").insert({ item_id: itemId, user_id: uid, message: text });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export type SubmitMockResult = { ok: true; id: string } | { ok: false; error: string };

/** Submit a mock exam. The database scores it against the answer key. */
export async function submitMock(input: {
  areaId: string;
  itemIds: string[];
  answers: number[]; // -1 = blank
  flagged: boolean[];
  startedAt: string;
  timeLimitSec: number;
}): Promise<SubmitMockResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("submit_mock", {
    p_area_id: input.areaId,
    p_item_ids: input.itemIds,
    p_answers: input.answers,
    p_flagged: input.flagged,
    p_started_at: input.startedAt,
    p_time_limit_sec: input.timeLimitSec,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, id: data as string };
}
