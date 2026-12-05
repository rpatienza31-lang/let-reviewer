import { createClient } from "@/lib/supabase/server";
import { isWallet } from "@/lib/payments/manual";

/** The shop's GCash / PalawanPay QR code image (signed-in members only; RLS decides). ?download=1 saves it. */
export async function GET(request: Request, { params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  if (!isWallet(wallet)) return new Response("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase
    .from("payment_qr_codes")
    .select("image_base64, mime, updated_at")
    .eq("wallet", wallet)
    .maybeSingle<{ image_base64: string; mime: string; updated_at: string }>();
  if (!data) return new Response("Not found", { status: 404 });
  const download = new URL(request.url).searchParams.has("download");
  const ext = data.mime === "image/png" ? "png" : data.mime === "image/webp" ? "webp" : "jpg";
  return new Response(Buffer.from(data.image_base64, "base64"), {
    headers: {
      "Content-Type": data.mime,
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      ...(download ? { "Content-Disposition": `attachment; filename="let-reviewer-${wallet}-qr.${ext}"` } : {}),
    },
  });
}
