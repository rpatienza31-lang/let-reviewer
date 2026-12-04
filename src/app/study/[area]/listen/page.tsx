import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { AreaHeading, LockedNotice } from "@/components/study/area-heading";
import { ListenPlayer } from "@/components/audio/listen-player";
import { getOptionalProfile } from "@/lib/auth";
import { getArea, getContentCounts, getItems, getLessons, getProgress, getTopics, hasAreaAccess } from "@/lib/study";

export const metadata = { title: "Listen" };

export default function ListenPage({ params }: PageProps<"/study/[area]/listen">) {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <Listen params={params} />
    </Suspense>
  );
}

async function Listen({ params }: { params: PageProps<"/study/[area]/listen">["params"] }) {
  const { area: areaId } = await params;
  const [profile, area, topics, counts, lessons] = await Promise.all([
    getOptionalProfile(),
    getArea(areaId),
    getTopics(areaId),
    getContentCounts(),
    getLessons(areaId),
  ]);
  const [hasAccess, items] = await Promise.all([profile ? hasAreaAccess(areaId) : false, getItems(areaId, topics)]);
  const weakIds = profile ? (await getProgress(items.map((i) => i.id))).filter((p) => p.is_weak).map((p) => p.item_id) : [];
  const c = counts.get(areaId);

  return (
    <>
      <AreaHeading area={area} mode="Listen" hasAccess={hasAccess} />
      {items.length === 0 && lessons.length === 0 ? (
        <LockedNotice what="Listening tracks" />
      ) : (
        <ListenPlayer
          areaId={areaId}
          lessons={lessons}
          items={items}
          topics={topics}
          weakIds={weakIds}
          signedIn={Boolean(profile)}
          lockedItems={Math.max(0, (c?.items ?? 0) - items.length)}
          lockedLessons={Math.max(0, (c?.lessons ?? 0) - lessons.length)}
        />
      )}
    </>
  );
}
