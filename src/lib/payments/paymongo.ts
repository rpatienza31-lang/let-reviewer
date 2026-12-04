import "server-only";
// PayMongo API calls (server only — the secret key never reaches the browser).
// Endpoint and fields: docs/paymongo-notes.md.

const DEFAULT_METHODS = ["gcash", "paymaya", "card", "qrph"];

export function paymongoConfig() {
  const secretKey = process.env.PAYMONGO_SECRET_KEY ?? "";
  return {
    secretKey,
    webhookSecret: process.env.PAYMONGO_WEBHOOK_SECRET ?? "",
    /** Live mode is decided by our own key, so webhooks can be checked before their body is parsed. */
    livemode: secretKey.startsWith("sk_live_"),
    apiBase: (process.env.PAYMONGO_API_BASE || "https://api.paymongo.com").replace(/\/$/, ""),
    methods: (process.env.PAYMONGO_METHODS || DEFAULT_METHODS.join(",")).split(",").map((m) => m.trim()).filter(Boolean),
    configured: Boolean(secretKey),
  };
}

export type CheckoutInput = {
  paymentId: string;
  amountCentavos: number;
  itemName: string;
  itemDescription: string;
  email: string | null;
  successUrl: string;
  cancelUrl: string;
};

export class PaymentProviderError extends Error {}

/** Create a hosted Checkout Session; returns its id (cs_…) and the URL to send the buyer to. */
export async function createCheckoutSession(input: CheckoutInput): Promise<{ id: string; checkoutUrl: string }> {
  const cfg = paymongoConfig();
  if (!cfg.configured) throw new PaymentProviderError("Online payment is not set up yet.");
  const res = await fetch(`${cfg.apiBase}/v2/checkout_sessions`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${cfg.secretKey}:`).toString("base64")}`,
      "Content-Type": "application/json",
      // Same payment → same key: a retried request can't create a second session.
      "Idempotency-Key": `checkout-${input.paymentId}`,
    },
    body: JSON.stringify({
      data: {
        attributes: {
          line_items: [{ name: input.itemName, description: input.itemDescription, amount: input.amountCentavos, currency: "PHP", quantity: 1 }],
          payment_method_types: cfg.methods,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
          reference_number: input.paymentId,
          metadata: { payment_id: input.paymentId },
          description: input.itemName,
          show_description: true,
          show_line_items: true,
          send_email_receipt: false, // we send our own receipt
          ...(input.email ? { customer_email: input.email } : {}),
        },
      },
    }),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { data?: { id?: string; attributes?: { checkout_url?: string } }; errors?: { detail?: string }[] } | null;
  const id = json?.data?.id;
  const checkoutUrl = json?.data?.attributes?.checkout_url;
  if (!res.ok || !id || !checkoutUrl) {
    console.error("PayMongo checkout failed", res.status, json?.errors?.map((e) => e.detail).join("; "));
    throw new PaymentProviderError("We couldn’t open the payment page. Please try again in a moment.");
  }
  return { id, checkoutUrl };
}
