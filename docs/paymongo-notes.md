# PayMongo integration notes

Checked against PayMongo's docs on 2026-12-04 (docs.paymongo.com; developers.paymongo.com now
redirects there). Re-check these before going live: PayMongo changes its API over time.

| What | Value | Source page |
|---|---|---|
| Create session | `POST https://api.paymongo.com/v2/checkout_sessions` (v2 is recommended for new integrations) | Hosted Checkout → Quick start; reference `create_checkout_sessions_2` |
| Auth | Secret key as HTTP Basic username, empty password (`sk_test_…` / `sk_live_…`) | Quick start |
| Body | `data.attributes`: `line_items[{name, amount (centavos), currency "PHP", quantity, description}]` and `payment_method_types` (both required), `success_url`, `cancel_url`, `reference_number`, `metadata` (string values only; keys starting `PYM_` are stripped), `description`, `send_email_receipt`, `show_description`, `show_line_items`, `customer_email`, `billing`, `pass_on_fees` | reference `create_checkout_sessions_2`; Checkout Session resource |
| Response | `data.id` (`cs_…`), `data.attributes.checkout_url`, `livemode` | Quick start |
| Method names | `gcash`, `paymaya`, `card`, `qrph` (only methods activated on the merchant account work) | Hosted Checkout examples; reference index |
| Minimum amount | PHP 1.00 (`100` centavos) for most methods (BDO and BillEase: PHP 100) | Payment Channels key concepts |
| Paid event | `checkout_session.payment.paid`, carrying the full session incl. `metadata`, `reference_number`, `payments[]` (at most one with `status: "paid"`) | Webhooks → Events |
| Event envelope | `data.id` (event id `evt_…`), `data.attributes.type`, `data.attributes.livemode`, `data.attributes.data` (the session). The Hosted Checkout page also shows a flatter shape (`data.type`, `data.livemode`, `data.data`): **the handler accepts both** | Events; Hosted Checkout |
| Signature | Header `Paymongo-Signature: t=<unix>,te=<test sig>,li=<live sig>`. HMAC-SHA256, key = the webhook's secret, message = `<t>.<raw body>`. Compare `te` in test mode, `li` in live mode, timing-safe, on the raw body before parsing | Webhook setup & management → Securing a webhook |
| Delivery | Respond 2xx (200–209, with JSON) within 30 s, also for unknown event types. Up to 12 retries with backoff → dedupe on event id | Webhooks key concepts; best practices |
| No expiry event | PayMongo sends no event when a session expires | Events |
| Refunds | `POST https://api.paymongo.com/v1/refunds` (`amount`, `payment_id`, `reason`: `duplicate` / `fraudulent` / `others`). Event `payment.refund.updated` (status `processing` / `succeeded` / `failed`) | Refunds; Events |

## How this app uses it

- The server creates a pending `payments` row first (price computed in the database), then a
  Checkout Session with `reference_number` = our payment id and `metadata.payment_id`.
- Access is granted **only** by `/api/webhooks/paymongo` after the signature check, via the
  database function `apply_paid_checkout` (idempotent on the event id and on the payment state).
- `pass_on_fees` is not used, so the paid amount must be at least our amount.
- Set up in the PayMongo dashboard: Developer Tools → Webhooks → add
  `https://YOUR-DOMAIN/api/webhooks/paymongo`, subscribe to `checkout_session.payment.paid` and
  `payment.refund.updated`, and copy the endpoint secret into `PAYMONGO_WEBHOOK_SECRET`.
