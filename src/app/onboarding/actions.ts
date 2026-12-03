"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth";

export type OnboardingState = { error?: string } | undefined;

export async function saveExamChoice(_: OnboardingState, form: FormData): Promise<OnboardingState> {
  const profile = await requireProfile();
  const exam = String(form.get("exam") ?? "");
  const major = String(form.get("major") ?? "") || null;

  if (!profile.privacy_consent_at && form.get("consent") !== "on") {
    return { error: "Please agree to the Privacy Notice to continue." };
  }
  if (exam !== "beed" && exam !== "bsed") return { error: "Choose BEEd or BSEd." };
  if (exam === "bsed" && !major) return { error: "Choose your major." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      exam_id: exam,
      major_id: exam === "bsed" ? major : null,
      ...(profile.privacy_consent_at ? {} : { privacy_consent_at: new Date().toISOString() }),
    })
    .eq("id", profile.id);
  if (error) return { error: `Could not save: ${error.message}` };
  redirect("/home");
}
