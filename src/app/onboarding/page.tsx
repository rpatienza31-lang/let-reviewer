import { Suspense } from "react";
import { Card } from "@/components/ui";
import { Skeleton } from "@/components/skeleton";
import { isOnboarded, requireProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { APP } from "@/config/app";
import { OnboardingForm } from "./onboarding-form";

export const metadata = { title: "Choose your exam" };

export default function OnboardingPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-5 py-10">
      <p className="text-lg font-bold text-brand">{APP.name}</p>
      <Card className="flex flex-col gap-5">
        <Suspense fallback={<Skeleton lines={3} />}>
          <OnboardingContent />
        </Suspense>
      </Card>
    </main>
  );
}

async function OnboardingContent() {
  const profile = await requireProfile();
  const supabase = await createClient();
  const [{ data: exams }, { data: majors }] = await Promise.all([
    supabase.from("exams").select("id, name").order("sort_order"),
    supabase.from("majors").select("id, name").eq("is_active", true).order("sort_order"),
  ]);
  const returning = isOnboarded(profile);

  return (
    <>
        <div>
          <h1 className="text-2xl font-bold">{returning ? "Change your exam" : "Let’s set you up"}</h1>
          <p className="text-muted">We’ll show the subjects that match your exam.</p>
        </div>
        <OnboardingForm
          exams={exams ?? []}
          majors={majors ?? []}
          needsConsent={!profile.privacy_consent_at}
          initialExam={profile.exam_id}
          initialMajor={profile.major_id}
        />
    </>
  );
}
