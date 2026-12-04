import Link from "next/link";
import type { Area } from "@/lib/study";
import { shortAreaName } from "@/lib/study";
import { TrackLastVisit } from "@/components/last-visit";

export function AreaHeading({ area, mode, hasAccess }: { area: Area; mode: string; hasAccess: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <TrackLastVisit label={`${shortAreaName(area)} · ${mode}`} />
      <p className="text-sm text-muted">{mode}</p>
      <h1 className="text-2xl font-bold">{area.name}</h1>
      {!hasAccess && (
        <p className="text-sm">
          <span className="rounded-full bg-sun px-2 py-0.5 text-xs font-semibold text-[#121a33]">Free sample</span>{" "}
          <Link href="/unlock" className="font-medium text-brand underline">Unlock full access</Link>
        </p>
      )}
    </div>
  );
}

export function LockedNotice({ what }: { what: string }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border-2 border-dashed border-border bg-surface p-6 text-center">
      <p className="text-3xl" aria-hidden="true">🔒</p>
      <p className="font-semibold">{what} in this area come with full access.</p>
      <Link href="/unlock" className="mx-auto min-h-11 rounded-xl bg-brand px-5 py-2.5 font-semibold text-brand-ink">See plans</Link>
      <p className="text-sm text-muted">
        Not sure yet? Try the free sample: 20 questions and 2 lessons each in{" "}
        <Link href="/study/gened/practice" className="font-semibold text-brand underline">General Education</Link>
        {" "}and{" "}
        <Link href="/study/profed/practice" className="font-semibold text-brand underline">Professional Education</Link>.
      </p>
    </div>
  );
}
