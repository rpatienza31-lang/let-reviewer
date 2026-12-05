"use server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site-url";
import { emailReceipt } from "@/lib/payments/receipt-data";
import { isWallet, QR_MAX_BYTES, sniffImage } from "@/lib/payments/manual";

// Every action is re-checked in the database (is_admin()), so a member calling these gets an error.

export type AdminState = { error?: string; ok?: string } | null;

const uuid = (v: FormDataEntryValue | null) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

export async function approvePayment(_prev: AdminState, form: FormData): Promise<AdminState> {
  const id = uuid(form.get("payment"));
  if (!id) return { error: "Payment not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("approve_manual_payment", { p_payment_id: id });
  if (error) return { error: error.message };
  const base = await siteUrl();
  after(() => emailReceipt(id, base));
  revalidatePath("/admin/payments");
  return { ok: "Approved. Access unlocked and receipt sent." };
}

export async function rejectPayment(_prev: AdminState, form: FormData): Promise<AdminState> {
  const id = uuid(form.get("payment"));
  const reason = typeof form.get("reason") === "string" ? (form.get("reason") as string).trim().slice(0, 300) : "";
  if (!id) return { error: "Payment not found." };
  if (!reason) return { error: "Write a reason so the buyer knows what to fix." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_manual_payment", { p_payment_id: id, p_reason: reason });
  if (error) return { error: error.message };
  revalidatePath("/admin/payments");
  return { ok: "Rejected. The buyer will see your reason." };
}

/** Upload or replace a QR code image, and/or change the account name or on/off switch. */
export async function saveQrCode(_prev: AdminState, form: FormData): Promise<AdminState> {
  const wallet = form.get("wallet");
  if (!isWallet(wallet)) return { error: "Unknown wallet." };
  const accountName = typeof form.get("account_name") === "string" ? (form.get("account_name") as string).trim().slice(0, 80) : "";
  if (!accountName) return { error: "Enter the account name buyers will see in their app." };
  const active = form.get("active") === "on";
  const file = form.get("image");
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const fields: Record<string, unknown> = { wallet, account_name: accountName, is_active: active, updated_by: claims?.claims?.sub ?? null };

  if (file instanceof File && file.size > 0) {
    if (file.size > QR_MAX_BYTES) return { error: "The image is too big. Use one under 500 KB (a screenshot of the QR is fine)." };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniffImage(bytes);
    if (!mime) return { error: "Upload a PNG, JPG or WebP image." };
    fields.image_base64 = Buffer.from(bytes).toString("base64");
    fields.mime = mime;
  }

  const { data: existing } = await supabase.from("payment_qr_codes").select("wallet").eq("wallet", wallet).maybeSingle();
  if (!existing && !fields.image_base64) return { error: "Choose the QR code image to upload." };
  const { error } = existing
    ? await supabase.from("payment_qr_codes").update(fields).eq("wallet", wallet)
    : await supabase.from("payment_qr_codes").insert(fields);
  if (error) return { error: error.message };
  revalidatePath("/admin/payments");
  return { ok: "Saved." };
}
