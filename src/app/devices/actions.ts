"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { DEVICE_CHECK_COOKIE } from "@/lib/devices/cookies";

/** Sign out another of my devices (it is signed out on its next visit) and free its slot. */
export async function revokeDevice(form: FormData) {
  const id = form.get("device");
  const back = form.get("back") === "/devices" ? "/home" : "/settings";
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return;
  const supabase = await createClient();
  await supabase.rpc("revoke_device", { p_device_id: id });
  // Let this device register again right away.
  (await cookies()).delete(DEVICE_CHECK_COOKIE);
  revalidatePath("/settings");
  if (back === "/home") redirect("/home");
}

