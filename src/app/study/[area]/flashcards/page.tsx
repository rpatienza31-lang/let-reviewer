import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { AreaHeading, LockedNotice } from "@/components/study/area-heading";
import { FlashcardDeck } from "@/components/study/flashcard-deck";
import { getOptionalProfile } from "@/lib/auth";
import { getArea, getFlashcards, hasAreaAccess } from "@/lib/study";

export const metadata = { title: "Flashcards" };

export default function FlashcardsPage({ params }: PageProps<"/study/[area]/flashcards">) {
  return (
    <Suspense fallback={<Skeleton lines={3} />}>
      <Flashcards params={params} />
    </Suspense>
  );
}

async function Flashcards({ params }: { params: PageProps<"/study/[area]/flashcards">["params"] }) {
  const { area: areaId } = await params;
  const [profile, area, cards] = await Promise.all([getOptionalProfile(), getArea(areaId), getFlashcards(areaId)]);
  const hasAccess = profile ? await hasAreaAccess(areaId) : false;
  return (
    <>
      <AreaHeading area={area} mode="Flashcards" hasAccess={hasAccess} />
      {cards.length === 0 ? (
        <LockedNotice what="Flashcards" />
      ) : (
        <FlashcardDeck cards={cards} storageKey={`let:known-cards:${profile?.id ?? "guest"}:${areaId}`} />
      )}
    </>
  );
}
