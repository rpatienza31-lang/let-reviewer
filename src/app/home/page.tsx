import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { ButtonLink, Card } from "@/components/ui";
import { requireOnboardedProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { APP } from "@/config/app";

export const metadata = { title: "Home" };

// Milestone 1 placeholder: confirms auth + onboarding. The real home (progress, weak items,
// countdown) arrives in Milestone 2.
export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-8">
      <header className="flex items-center justify-between gap-3">
        <p className="text-lg font-bold text-brand">{APP.name}</p>
        <form action="/auth/signout" method="post">
          <button className="min-h-11 rounded-xl px-3 text-sm font-medium text-muted hover:text-text">Sign out</button>
        </form>
      </header>
      <Suspense fallback={<Skeleton lines={4} />}>
        <HomeContent />
      </Suspense>
    </main>
  );
}

async function HomeContent() {
  const profile = await requireOnboardedProfile();
  const supabase = await createClient();
  const areaIds = ["gened", "profed", ...(profile.exam_id === "bsed" && profile.major_id ? [`major-${profile.major_id}`] : [])];
  const [{ data: areas }, { data: settings }] = await Promise.all([
    supabase.from("areas").select("id, name").in("id", areaIds).order("sort_order"),
    supabase.from("app_settings").select("exam_date").single(),
  ]);

  return (
    <>
      <Card>
        <p className="text-sm text-muted">Reviewing for</p>
        <p className="text-xl font-bold">
          {profile.exam_id === "beed" ? "BEEd" : "BSEd"}
          {profile.exam_id === "bsed" && areas?.find((a) => a.id.startsWith("major-"))
            ? ` · ${areas.find((a) => a.id.startsWith("major-"))!.name.replace("Major: ", "")}`
            : ""}
        </p>
        {settings?.exam_date && <p className="text-sm text-muted">LET date: {settings.exam_date}</p>}
        <Link href="/onboarding" className="mt-2 inline-block min-h-11 py-2 text-sm font-semibold text-brand underline">
          Change exam or major
        </Link>
      </Card>

      <ul className="flex flex-col gap-3">
        {areas?.map((a) => (
          <li key={a.id}>
            <Card className="flex items-center justify-between">
              <span className="font-semibold">{a.name}</span>
              <span className="text-sm text-muted">Coming in the next build</span>
            </Card>
          </li>
        ))}
      </ul>

      {profile.role !== "member" && (
        <ButtonLink href="/home" variant="secondary">Signed in as {profile.role}</ButtonLink>
      )}
    </>
  );
}
