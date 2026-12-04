// Stand-in for PayMongo (checkout sessions + hosted checkout page + signed webhooks) and Resend
// (email capture), for local end-to-end tests only. Shapes follow docs/paymongo-notes.md.
// Start: node e2e/mock-paymongo.cjs   (port MOCK_PORT, default 4010)
const http = require("http");
const crypto = require("crypto");

const PORT = Number(process.env.MOCK_PORT || 4010);
const APP = process.env.BASE_URL || "http://localhost:3000";
const SECRET = process.env.PAYMONGO_WEBHOOK_SECRET || "whsk_test_mock";
const sessions = new Map();
const emails = [];
const webhookResults = [];

const json = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });

function sign(raw, { badSignature = false } = {}) {
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", badSignature ? "wrong" : SECRET).update(`${t}.${raw}`).digest("hex");
  return `t=${t},te=${sig},li=`;
}

async function sendWebhook(payload, opts = {}) {
  const raw = JSON.stringify(payload);
  const res = await fetch(`${APP}/api/webhooks/paymongo`, { method: "POST", headers: { "content-type": "application/json", "Paymongo-Signature": sign(raw, opts) }, body: raw });
  const out = { status: res.status, body: await res.json().catch(() => null) };
  webhookResults.push(out);
  return out;
}

function paidEvent(s, { method = "gcash", amount } = {}) {
  return {
    data: {
      id: `evt_${crypto.randomBytes(8).toString("hex")}`,
      type: "event",
      attributes: {
        type: "checkout_session.payment.paid",
        livemode: false,
        data: {
          id: s.id,
          type: "checkout_session",
          attributes: {
            ...s.attributes,
            payments: [{ id: `pay_${crypto.randomBytes(6).toString("hex")}`, type: "payment", attributes: { amount: amount ?? s.total, status: "paid", source: { type: method } } }],
          },
        },
      },
    },
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const raw = req.method === "POST" ? await readBody(req) : "";

  if (req.method === "POST" && url.pathname === "/v2/checkout_sessions") {
    const auth = req.headers.authorization || "";
    if (!auth.startsWith("Basic ") || !Buffer.from(auth.slice(6), "base64").toString().startsWith("sk_test_")) return json(res, 401, { errors: [{ detail: "bad key" }] });
    const a = JSON.parse(raw).data.attributes;
    if (!a.line_items?.length || a.line_items[0].amount < 100 || a.line_items[0].currency !== "PHP") return json(res, 400, { errors: [{ detail: "bad line items" }] });
    const id = `cs_${crypto.randomBytes(8).toString("hex")}`;
    const s = { id, idempotencyKey: req.headers["idempotency-key"], total: a.line_items.reduce((n, l) => n + l.amount * l.quantity, 0), attributes: { ...a, checkout_url: `http://localhost:${PORT}/checkout/${id}`, status: "active" } };
    sessions.set(id, s);
    return json(res, 200, { data: { id, type: "checkout_session", attributes: s.attributes } });
  }

  // The hosted checkout page.
  const page = url.pathname.match(/^\/checkout\/(cs_\w+)$/);
  if (req.method === "GET" && page) {
    const s = sessions.get(page[1]);
    if (!s) return json(res, 404, {});
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(`<!doctype html><title>Mock PayMongo</title><h1>Mock PayMongo checkout</h1>
<p id="item">${s.attributes.line_items[0].name}</p><p id="amount">${s.total}</p>
<form method="post" action="/checkout/${s.id}/pay"><button>Pay with GCash</button></form>
<a href="${s.attributes.cancel_url}">Cancel</a>`);
  }
  const pay = url.pathname.match(/^\/checkout\/(cs_\w+)\/pay$/);
  if (req.method === "POST" && pay) {
    const s = sessions.get(pay[1]);
    const delay = Number(url.searchParams.get("delay") || process.env.MOCK_WEBHOOK_DELAY_MS || 1500);
    // Like the real thing: the shopper is sent back before (or while) the webhook arrives.
    setTimeout(async () => {
      const ev = paidEvent(s);
      await sendWebhook(ev);
      await sendWebhook(ev); // PayMongo retries; the app must ignore the duplicate.
    }, delay);
    res.writeHead(303, { location: s.attributes.success_url });
    return res.end();
  }

  // Test controls.
  if (url.pathname === "/_test/sessions") return json(res, 200, [...sessions.values()]);
  if (url.pathname === "/_test/emails") return json(res, 200, emails);
  if (url.pathname === "/_test/webhooks") return json(res, 200, webhookResults);
  if (req.method === "POST" && url.pathname === "/_test/send") {
    const { session, badSignature, amount } = JSON.parse(raw || "{}");
    return json(res, 200, await sendWebhook(paidEvent(sessions.get(session), { amount }), { badSignature }));
  }

  // Resend.
  if (req.method === "POST" && url.pathname === "/emails") {
    if (!(req.headers.authorization || "").startsWith("Bearer re_")) return json(res, 401, {});
    emails.push({ ...JSON.parse(raw), idempotencyKey: req.headers["idempotency-key"] });
    return json(res, 200, { id: `em_${emails.length}` });
  }
  json(res, 404, { errors: [{ detail: "not found" }] });
});

server.listen(PORT, () => console.log(`mock PayMongo + Resend on :${PORT}`));
