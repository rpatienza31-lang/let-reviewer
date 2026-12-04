import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { TrackLastVisit } from "@/components/last-visit";
import { PracticeSession } from "@/components/study/practice-session";
import { requireOnboardedProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { areaIdsFor, getAreas, getWeakItems, shortAreaName } from "@/lib/study";
import type { Topic } from "@/lib/study-types";

export const metadata = { title: "My weak items" };

export default function WeakItemsPage() {
  return (
    <>
      <div>
        <p className="text-sm text-muted">Retake my mistakes</p>
        <h1 className="text-2xl font-bold">My weak items</h1>
      </div>
      <Suspense fallback={<Skeleton lines={4} />}>
        <WeakItems />
      </Suspense>
    </>
  );
}

async function WeakItems() {
  const profile = await requireOnboardedProfile();
  const areaIds = areaIdsFor(profile);
  const supabase = await createClient();
  const [areas, items, { data: topics }] = await Promise.all([
    getAreas(areaIds),
    getWeakItems(areaIds),
    supabase.from("topics").select("id, name, sort_order").in("area_id", areaIds),
  ]);

  if (!items.length) {
    return (
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-6 text-center">
        <TrackLastVisit label="My weak items" />
        <p className="text-3xl" aria-hidden="true">🌟</p>
        <p className="font-semibold">No weak items right now.</p>
        <p className="text-muted">Items you miss in Practice show up here until you get them right.</p>
        <Link href="/home" className="mx-auto min-h-11 rounded-xl bg-brand px-5 py-2.5 font-semibold text-brand-ink">Back to Home</Link>
      </div>
    );
  }
  return (
    <>
      <TrackLastVisit label="My weak items" />
      <PracticeSession
        items={items}
        topics={(topics ?? []) as Topic[]}
        progress={items.map((i) => ({ item_id: i.id, last_answer: null, correct: false, is_weak: true }))}
        signedIn
        watermark={profile.email}
        mode="weak"
        areaNames={Object.fromEntries(areas.map((a) => [a.id, shortAreaName(a)]))}
      />
    </>
  );
}
