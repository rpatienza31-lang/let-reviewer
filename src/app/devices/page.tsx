import { Suspense } from "react";
import { Skeleton } from "@/components/skeleton";
import { DeviceList } from "./device-list";

export const metadata = { title: "Too many devices" };

/** Shown when a signed-in member opens the app on a 3rd device. */
export default function DevicesPage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-5 px-5 py-8">
      <h1 className="text-2xl font-bold">You’re signed in on 2 devices</h1>
      <p>Your account can be used on up to 2 devices. To use it here, sign out one of your other devices.</p>
      <section aria-label="Your devices" className="rounded-2xl border border-border bg-surface px-5 py-2">
        <Suspense fallback={<Skeleton lines={2} />}>
          <DeviceList back="/devices" />
        </Suspense>
      </section>
      <form action="/auth/signout" method="post">
        <button className="min-h-12 w-full rounded-xl border border-border bg-surface px-4 font-semibold">Sign out here instead</button>
      </form>
    </main>
  );
}
