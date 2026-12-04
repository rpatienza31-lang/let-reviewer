"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo } from "react";
import { useStoredString, writeStore } from "@/lib/browser-store";

const KEY = "let:last-visit";
type LastVisit = { path: string; label: string };

/** Remembers the last study page so Home can offer "Continue where you left off". */
export function TrackLastVisit({ label }: { label: string }) {
  const path = usePathname();
  useEffect(() => {
    writeStore<LastVisit>(KEY, { path, label });
  }, [path, label]);
  return null;
}

export function ContinueButton({ allowedPrefixes }: { allowedPrefixes: string[] }) {
  const [raw] = useStoredString(KEY);
  const last = useMemo<LastVisit | null>(() => {
    try {
      return raw ? (JSON.parse(raw) as LastVisit) : null;
    } catch {
      return null;
    }
  }, [raw]);
  // Only offer areas the member still studies (e.g. after switching major).
  if (!last || !allowedPrefixes.some((p) => last.path.startsWith(p))) return null;
  return (
    <Link
      href={last.path}
      className="flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-brand px-5 py-3 text-brand-ink shadow-sm hover:brightness-110"
    >
      <span>
        <span className="block text-sm opacity-90">Continue where you left off</span>
        <span className="block font-semibold">{last.label}</span>
      </span>
      <span aria-hidden="true" className="text-2xl">→</span>
    </Link>
  );
}
