import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type Profile = {
  id: string;
  email: string | null;
  display_name: string | null;
  role: "member" | "editor" | "admin";
  exam_id: "beed" | "bsed" | null;
  major_id: string | null;
  privacy_consent_at: string | null;
};

/** Only allow same-site relative paths as post-login destinations. */
export function safeNext(next: string | null | undefined, fallback = "/home"): string {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : fallback;
}

/** Signed-in user's profile, or a redirect to /login. */
export async function requireProfile(): Promise<Profile> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const uid = claims?.claims?.sub;
  if (!uid) redirect("/login");
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("id, email, display_name, role, exam_id, major_id, privacy_consent_at")
    .eq("id", uid)
    .single<Profile>();
  if (error || !profile) throw new Error(`Could not load your profile: ${error?.message ?? "not found"}`);
  return profile;
}

export const isOnboarded = (p: Profile) =>
  Boolean(p.privacy_consent_at && p.exam_id && (p.exam_id === "beed" || p.major_id));

/** Signed-in AND onboarded (consent + exam + major if BSEd), else redirect to the right step. */
export async function requireOnboardedProfile(): Promise<Profile> {
  const profile = await requireProfile();
  if (!isOnboarded(profile)) redirect("/onboarding");
  return profile;
}

/** Signed-in user's profile, or null for visitors (free sample pages). */
export async function getOptionalProfile(): Promise<Profile | null> {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const uid = claims?.claims?.sub;
  if (!uid) return null;
  const { data } = await supabase
    .from("profiles")
    .select("id, email, display_name, role, exam_id, major_id, privacy_consent_at")
    .eq("id", uid)
    .maybeSingle<Profile>();
  return data ?? null;
}
