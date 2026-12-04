"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Listen (Milestone 4) joins these tabs later.
const TABS = [
  { slug: "learn", label: "Learn" },
  { slug: "practice", label: "Practice" },
  { slug: "mock", label: "Mock" },
  { slug: "flashcards", label: "Cards" },
] as const;

export function AreaTabs() {
  const path = usePathname();
  const [, , area, current] = path.split("/"); // /study/<area>/<tab>/…
  if (!area || area === "weak") return null;
  return (
    <nav aria-label="Study modes" className="sticky top-0 z-10 -mx-5 border-b border-border bg-bg/95 px-5 backdrop-blur">
      <ul className="flex gap-1">
        {TABS.map((t) => {
          const active = current === t.slug;
          return (
            <li key={t.slug} className="flex-1">
              <Link
                href={`/study/${area}/${t.slug}`}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-12 items-center justify-center border-b-[3px] px-2 text-sm font-semibold ${
                  active ? "border-brand text-brand" : "border-transparent text-muted hover:text-text"
                }`}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
