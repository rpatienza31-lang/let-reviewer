"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { loadExam, type MockItem } from "./mock-exam";

// The exam reads saved progress from this device on its first render, so it renders on the client only.
export const MockExamClient = dynamic(() => import("./mock-exam").then((m) => m.MockExam), {
  ssr: false,
  loading: () => <p className="rounded-2xl border border-border bg-surface p-5 text-muted">Preparing your exam…</p>,
});

function ResumeBannerInner({ storageKey, areaId }: { storageKey: string; areaId: string }) {
  const [exam] = useState(() => loadExam(storageKey));
  if (!exam || exam.areaId !== areaId) return null;
  const answered = exam.answers.filter((a) => a >= 0).length;
  return (
    <Link
      href={`/study/${areaId}/mock/take`}
      className="flex items-center justify-between gap-3 rounded-2xl border-2 border-sun bg-sun/15 px-5 py-4"
    >
      <span>
        <span className="block font-semibold">Resume your unfinished mock exam</span>
        <span className="block text-sm text-muted">{answered} of {exam.items.length} answered · the timer keeps running</span>
      </span>
      <span aria-hidden="true" className="text-2xl">→</span>
    </Link>
  );
}
export const ResumeBanner = dynamic(() => Promise.resolve(ResumeBannerInner), { ssr: false });

export type { MockItem };
