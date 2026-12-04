import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { TrackLastVisit } from "@/components/last-visit";
import { MockExamClient } from "@/components/study/mock-client";
import { mockStorageKey } from "@/lib/mock-keys";
import { getOptionalProfile } from "@/lib/auth";
import { FULL_LENGTH, drawMockItems, getSecondsPerItem } from "@/lib/mock";
import { getArea, getTopics, shortAreaName } from "@/lib/study";

export const metadata = { title: "Mock exam" };

export default function TakeMockPage(props: PageProps<"/study/[area]/mock/take">) {
  return (
    <Suspense fallback={<Skeleton lines={5} />}>
      <TakeMock {...props} />
    </Suspense>
  );
}

async function TakeMock({ params, searchParams }: PageProps<"/study/[area]/mock/take">) {
  const [{ area: areaId }, sp] = await Promise.all([params, searchParams]);
  const profile = await getOptionalProfile();
  if (!profile) {
    return (
      <p className="rounded-2xl border border-border bg-surface p-5">
        <Link href="/signup" className="font-semibold text-brand underline">Create a free account</Link> to take a mock exam.
      </p>
    );
  }
  const requested = Number(typeof sp.n === "string" ? sp.n : 20);
  const n = Number.isFinite(requested) ? Math.min(Math.max(Math.round(requested), 1), FULL_LENGTH) : 20;
  const [area, topics, items, secondsPerItem] = await Promise.all([
    getArea(areaId),
    getTopics(areaId),
    drawMockItems(areaId, n),
    getSecondsPerItem(),
  ]);
  if (!items.length) {
    return <p className="rounded-2xl border border-border bg-surface p-5">No items available for a mock exam in this area yet.</p>;
  }
  return (
    <>
      <TrackLastVisit label={`${shortAreaName(area)} · Mock exam`} />
      <h1 className="sr-only">{area.name} mock exam</h1>
      <MockExamClient
        areaId={areaId}
        storageKey={mockStorageKey(profile.id, areaId)}
        fresh={{ items, timeLimitSec: items.length * secondsPerItem }}
        topicNames={Object.fromEntries(topics.map((t) => [t.id, t.name]))}
        watermark={profile.email}
      />
    </>
  );
}
