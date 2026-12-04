import { createClient } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { DEVICE_COOKIE } from "@/lib/devices/cookies";
import { revokeDevice } from "./actions";

type Device = { id: string; device_key: string; label: string | null; last_seen_at: string; revoked_at: string | null };

const seen = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });

/** My signed-in devices with a "Sign out" button for each other device. */
export async function DeviceList({ back }: { back: "/settings" | "/devices" }) {
  const supabase = await createClient();
  const [{ data }, key] = await Promise.all([
    supabase.from("devices").select("id, device_key, label, last_seen_at, revoked_at").is("revoked_at", null).order("last_seen_at", { ascending: false }),
    cookies().then((c) => c.get(DEVICE_COOKIE)?.value ?? null),
  ]);
  const devices = (data ?? []) as Device[];
  if (!devices.length) return <p className="text-sm text-muted">No devices yet.</p>;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {devices.map((d) => {
        const here = d.device_key === key;
        return (
          <li key={d.id} className="flex items-center justify-between gap-3 py-3">
            <div>
              <p className="font-medium">{d.label ?? "Unknown device"}{here && <span className="ml-2 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">This device</span>}</p>
              <p className="text-sm text-muted">Last used {seen(d.last_seen_at)}</p>
            </div>
            {!here && (
              <form action={revokeDevice}>
                <input type="hidden" name="device" value={d.id} />
                <input type="hidden" name="back" value={back} />
                <button className="min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-border px-3 text-sm font-semibold">Sign out</button>
              </form>
            )}
          </li>
        );
      })}
    </ul>
  );
}
