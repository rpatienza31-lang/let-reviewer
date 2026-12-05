import { createClient } from "@/lib/supabase/server";

/** A buyer's receipt screenshot: only that buyer and admins can open it (RLS decides). */
export async function GET(_request: Request, { params }: { params: Promise<{ payment: string }> }) {
  const { payment } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(payment)) return new Response("Not found", { status: 404 });
  const supabase = await createClient();
  const { data } = await supabase
    .from("payment_proofs")
    .select("image_base64, mime")
    .eq("payment_id", payment)
    .maybeSingle<{ image_base64: string; mime: string }>();
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(data.image_base64, "base64"), {
    headers: {
      "Content-Type": data.mime,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "Referrer-Policy": "no-referrer",
    },
  });
}
