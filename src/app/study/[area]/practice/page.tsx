import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { AreaHeading, LockedNotice } from "@/components/study/area-heading";
import { PracticeSession } from "@/components/study/practice-session";
import { getOptionalProfile } from "@/lib/auth";
import { getArea, getContentCounts, getItems, getProgress, getTopics, hasAreaAccess } from "@/lib/study";

export const metadata = { title: "Practice" };

export default function PracticePage({ params }: PageProps<"/study/[area]/practice">) {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <Practice params={params} />
    </Suspense>
  );
}

async function Practice({ params }: { params: PageProps<"/study/[area]/practice">["params"] }) {
  const { area: areaId } = await params;
  const [profile, area, topics, counts] = await Promise.all([getOptionalProfile(), getArea(areaId), getTopics(areaId), getContentCounts()]);
  const [hasAccess, items] = await Promise.all([profile ? hasAreaAccess(areaId) : false, getItems(areaId, topics)]);
  const progress = profile ? await getProgress(items.map((i) => i.id)) : [];
  const lockedCount = Math.max(0, (counts.get(areaId)?.items ?? 0) - items.length);

  return (
    <>
      <AreaHeading area={area} mode="Practice" hasAccess={hasAccess} />
      {items.length === 0 ? (
        <LockedNotice what="Practice items" />
      ) : (
        <PracticeSession
          items={items}
          topics={topics}
          progress={progress}
          signedIn={Boolean(profile)}
          watermark={profile?.email ?? null}
          mode="area"
          lockedCount={lockedCount}
        />
      )}
    </>
  );
}
