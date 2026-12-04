import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { SiteFooter } from "@/components/site-footer";
import { createClient } from "@/lib/supabase/server";
import { APP } from "@/config/app";

export const metadata = { title: "Plans" };

// Placeholder until payments (Milestone 5): lists the plans; no prices or checkout yet.
export default function UnlockPage() {
  return (
    <>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-8">
        <Link href="/home" className="min-h-11 self-start py-2 font-semibold text-brand">← {APP.shortName}</Link>
        <h1 className="text-2xl font-bold">Unlock full access</h1>
        <p className="text-muted">Online payment (GCash, Maya, card) is coming soon.</p>
        <Suspense fallback={<Skeleton lines={3} />}>
          <Plans />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}

async function Plans() {
  const supabase = await createClient();
  const { data: plans } = await supabase.from("plans").select("id, name, description").eq("is_active", true).order("sort_order");
  return (
    <ul className="flex flex-col gap-3">
      {(plans ?? []).map((p) => (
        <li key={p.id} className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="font-semibold">{p.name}</h2>
          <p className="text-muted">{p.description}</p>
        </li>
      ))}
    </ul>
  );
}
