// Smoke test (Milestone 5): plans, promo codes, checkout through a mock PayMongo, webhook
// (duplicate + bad signature), success page, receipt page + email, 100% promo, 2-device limit.
// Needs: app from scripts/serve-e2e.sh (points PayMongo/Resend at :4010), local Supabase, psql.
// Run: npm run e2e:payments   (starts the mock itself)
const { chromium, devices } = require("playwright");
const { execFileSync, spawn } = require("child_process");
const path = require("path");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const MOCK = "http://localhost:4010";
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const SHOTS = process.env.SHOTS_DIR || "/tmp";
const sql = (q) => execFileSync("psql", [DB, "-tAc", q]).toString().trim();
const ok = (m) => console.log("✓", m);
const expect = (cond, m) => {
  if (!cond) throw new Error(m);
};
const mock = (p, body) =>
  fetch(MOCK + p, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined).then((r) => r.json());
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 300));
  }
};

async function signUp(page, email, exam, major) {
  await page.goto(BASE + "/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("goodpassword123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  await page.getByRole("radio", { name: new RegExp(exam) }).check();
  if (major) await page.getByLabel("Your major", { exact: true }).selectOption({ label: major });
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL("**/home");
}
async function signIn(page, email) {
  await page.goto(BASE + "/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("goodpassword123");
  await page.getByRole("button", { name: "Sign in" }).click();
}

const PRICES = { "beed-full": 49900, "bsed-full": 59900, "extra-major": 19900 };
const stamp = Date.now();
const PROMO = `SAVE10X${stamp % 100000}`;
const FREE = `FREE${stamp % 100000}`;

(async () => {
  const mockProc = spawn(process.execPath, [path.join(__dirname, "mock-paymongo.cjs")], { stdio: "inherit" });
  await until(() => fetch(MOCK + "/_test/emails").then(() => true, () => false), 5000);
  const oldPrices = sql(`select string_agg(id || '=' || coalesce(price_centavos::text, 'null'), ',') from plans`);
  const browser = await chromium.launch();
  const errors = [];
  const watch = (page) => {
    page.on("console", (m) => m.type() === "error" && !/status of 40[13]/.test(m.text()) && errors.push(`${page.url()}: ${m.text().slice(0, 60)}`));
    page.on("pageerror", (e) => errors.push(e.message));
    return page;
  };
  try {
    // ── Prices not set → can't buy ──
    sql(`update plans set price_centavos = null`);
    let ctx = await browser.newContext({ ...devices["Pixel 7"] });
    let page = watch(await ctx.newPage());
    await page.goto(BASE + "/unlock");
    expect((await page.getByText("Price coming soon.").count()) === 2, "visitors see 2 base plans, prices pending");
    ok("no price set: plans show “Price coming soon.” and can’t be bought");

    for (const [id, c] of Object.entries(PRICES)) sql(`update plans set price_centavos = ${c} where id = '${id}'`);
    sql(`insert into promo_codes (code, discount_type, discount_value) values ('${PROMO.toLowerCase()}', 'percent', 10)`);
    sql(`insert into promo_codes (code, discount_type, discount_value, plan_ids) values ('${FREE}', 'percent', 100, '{beed-full}')`);
    sql(`insert into promo_codes (code, discount_type, discount_value, expires_at) values ('OLD${stamp % 100000}', 'percent', 50, now() - interval '1 day')`);

    await page.reload();
    await page.getByText("₱499").waitFor();
    await page.getByText("₱599").waitFor();
    await page.getByRole("link", { name: "Create a free account to buy" }).first().waitFor();
    ok("visitor: sees BEEd ₱499 and BSEd ₱599 with a sign-up button");

    // ── BSEd English member: free sample, then buy with a promo ──
    const email = `pay${stamp}@example.com`;
    await signUp(page, email, "BSEd", "English");
    await page.getByText("You’re on the free sample").waitFor();
    await page.goto(BASE + "/study/profed/practice");
    await page.getByText("31 more items").waitFor();
    ok("member before paying: free sample only (31 Prof Ed items locked)");

    await page.goto(BASE + "/unlock");
    const card = page.getByRole("listitem").filter({ hasText: "BSEd" });
    await card.getByText("+ English").waitFor();
    expect((await page.getByRole("listitem").filter({ hasText: "BEEd" }).count()) === 0, "BSEd member doesn't see BEEd");
    expect((await page.getByText("Extra major").count()) === 0, "no extra major before a base plan");
    await card.getByRole("button", { name: "Have a promo code?" }).click();
    await card.getByLabel("Promo code").fill(`OLD${stamp % 100000}`);
    await card.getByRole("button", { name: "Apply" }).click();
    await card.getByText("That promo code has expired.").waitFor();
    await card.getByLabel("Promo code").fill("NOPE123");
    await card.getByRole("button", { name: "Apply" }).click();
    await card.getByText(/isn’t valid|not valid/).waitFor();
    await card.getByLabel("Promo code").fill(PROMO.toLowerCase());
    await card.getByRole("button", { name: "Apply" }).click();
    await card.getByText(`✓ ${PROMO}: −₱59.90`).waitFor();
    await card.getByRole("button", { name: "Pay ₱539.10" }).waitFor();
    await page.screenshot({ path: `${SHOTS}/m5-plans.png`, fullPage: true });
    ok("promo codes: expired and unknown codes refused; 10% off shows Pay ₱539.10");

    await card.getByRole("button", { name: "Pay ₱539.10" }).click();
    await page.waitForURL(`${MOCK}/checkout/**`);
    expect((await page.locator("#amount").innerText()) === "53910", "checkout amount is the discounted price");
    expect((await page.locator("#item").innerText()).includes("BSEd Full (English)"), "line item names plan and major");
    const [session] = (await mock("/_test/sessions")).slice(-1);
    expect(session.attributes.metadata.payment_id && session.attributes.reference_number === session.attributes.metadata.payment_id, "payment id sent as metadata + reference");
    expect(session.idempotencyKey === `checkout-${session.attributes.metadata.payment_id}`, "idempotency key");
    expect(session.attributes.success_url.endsWith(`/unlock/success?payment=${session.attributes.metadata.payment_id}`), "success url");
    const paymentId = session.attributes.metadata.payment_id;
    expect(sql(`select status || ',' || amount_centavos || ',' || provider_checkout_id from payments where id = '${paymentId}'`) === `pending,53910,${session.id}`, "pending payment linked to the session");
    ok("checkout: PayMongo session with ₱539.10, plan name, payment id; payment pending");

    // A forged webhook is refused before the real one arrives.
    const forged = await mock("/_test/send", { session: session.id, badSignature: true });
    expect(forged.status === 401, `bad signature → 401 (got ${forged.status})`);
    expect(sql(`select status from payments where id = '${paymentId}'`) === "pending", "still pending after forged webhook");
    const tampered = await mock("/_test/send", { session: session.id, amount: 100 });
    expect(tampered.status === 200 && tampered.body.result === "amount_mismatch", `wrong amount refused (got ${JSON.stringify(tampered.body)})`);
    ok("webhook: bad signature → 401; wrong amount not granted");

    await page.getByRole("button", { name: "Pay with GCash" }).click();
    await page.waitForURL("**/unlock/success?payment=*");
    await page.getByText("Confirming your payment…").waitFor();
    await page.getByText("You’re all set!").waitFor({ timeout: 20000 });
    await page.getByText("Payment of ₱539.10 received.").waitFor();
    await page.screenshot({ path: `${SHOTS}/m5-success.png`, fullPage: true });
    ok("success page waits for the webhook, then shows “You’re all set!”");

    const hooks = await until(async () => {
      const w = await mock("/_test/webhooks");
      return w.length >= 4 ? w : null;
    });
    expect(hooks[2].body.result === "granted" && hooks[3].body.result === "duplicate", `granted then duplicate (got ${hooks.map((h) => h.body?.result)})`);
    expect(sql(`select count(*) from entitlements where payment_id = '${paymentId}'`) === "1", "exactly one entitlement");
    expect(sql(`select used_count from promo_codes where code = '${PROMO}'`) === "1", "promo used once");
    expect(/^LR-\d{4}-\d{6}$/.test(sql(`select receipt_no from payments where id = '${paymentId}'`)), "receipt number");
    expect(sql(`select method from payments where id = '${paymentId}'`) === "gcash", "method recorded");
    ok("duplicate webhook ignored: 1 entitlement, promo used once, receipt LR-YYYY-NNNNNN, GCash");

    const mail = await until(async () => (await mock("/_test/emails")).find((m) => m.to?.includes?.(email) || m.to === email));
    expect(mail.subject.includes("receipt") && mail.html.includes("₱539.10") && mail.text.includes("not an official receipt"), "receipt email content");
    await until(() => sql(`select receipt_sent_at is not null from payments where id = '${paymentId}'`) === "t");
    ok("receipt emailed once (₱539.10) and marked sent");

    await page.getByRole("link", { name: "Start studying" }).click();
    await page.waitForURL("**/home");
    expect((await page.getByText("You’re on the free sample").count()) === 0, "no free-sample banner after paying");
    await page.goto(BASE + "/study/profed/practice");
    await page.getByText("Question 1 of 51").waitFor();
    ok("full access: all 51 Prof Ed items unlocked");

    await page.goto(BASE + `/receipts/${paymentId}`);
    for (const t of ["Payment receipt", "Total paid", "₱539.10", `Discount (${PROMO})`, "GCash", "April 30, 2027", "BSEd Full (English)"]) await page.getByText(t, { exact: true }).first().waitFor();
    await page.screenshot({ path: `${SHOTS}/m5-receipt.png`, fullPage: true });
    await page.goto(BASE + "/settings");
    await page.getByRole("link", { name: "Receipt" }).waitFor();
    await page.goto(BASE + "/unlock");
    await page.getByText("✓ You have full access until April 30, 2027").waitFor();
    await page.getByText("✓ You have this plan").waitFor();
    await page.getByText("Extra major").waitFor();
    ok("receipt page, Settings → Receipt link, Plans shows access until April 30, 2027 + Extra major");

    // Someone else can't see this receipt or payment status.
    const other = watch(await (await browser.newContext()).newPage());
    await signUp(other, `peek${stamp}@example.com`, "BEEd");
    await other.goto(BASE + `/receipts/${paymentId}`);
    await other.getByText(/could not be found|not found/i).first().waitFor();
    expect((await other.getByText("Total paid").count()) === 0 && !(await other.content()).includes("539.10"), "no receipt data for another member");
    await other.goto(BASE + `/unlock/success?payment=${paymentId}`);
    await other.getByText("We couldn’t find that payment").waitFor();
    ok("another member: receipt not found, payment status hidden");

    // ── 100% promo on BEEd: no PayMongo, access right away ──
    await other.goto(BASE + "/unlock");
    const beed = other.getByRole("listitem").filter({ hasText: "BEEd" });
    await beed.getByRole("button", { name: "Have a promo code?" }).click();
    await beed.getByLabel("Promo code").fill(FREE);
    await beed.getByRole("button", { name: "Apply" }).click();
    await beed.getByRole("button", { name: "Unlock for free" }).click();
    await other.getByText("You’re all set!").waitFor();
    expect(sql(`select provider || ',' || amount_centavos from payments p join auth.users u on u.id = p.user_id where u.email = 'peek${stamp}@example.com'`) === "promo,0", "free unlock recorded");
    await until(async () => (await mock("/_test/emails")).some((m) => JSON.stringify(m.to).includes(`peek${stamp}`)));
    ok("100% promo: unlocked without PayMongo, ₱0 receipt emailed");

    // ── Cancel from the checkout page ──
    await page.goto(BASE + "/unlock");
    const extra = page.getByRole("listitem").filter({ hasText: "Extra major" });
    expect((await extra.getByRole("option", { name: "English" }).count()) === 0, "owned major not offered");
    await extra.getByLabel("Major to add").selectOption({ label: "Filipino" });
    await extra.getByRole("button", { name: "Pay ₱199" }).click();
    await page.waitForURL(`${MOCK}/checkout/**`);
    await page.getByRole("link", { name: "Cancel" }).click();
    await page.waitForURL("**/unlock?cancelled=1");
    await page.getByText("Payment cancelled. You weren’t charged.").waitFor();
    ok("extra major: owned major hidden; cancelling returns to Plans with a notice");

    // ── Device limit (2) ──
    // `page` is device 1 (this account), add device 2, device 3 is refused.
    const d2 = watch(await (await browser.newContext({ ...devices["iPhone 13"] })).newPage());
    await signIn(d2, email);
    await d2.waitForURL("**/home");
    const d3ctx = await browser.newContext({ ...devices["Galaxy S9+"] });
    const d3 = watch(await d3ctx.newPage());
    await signIn(d3, email);
    await d3.waitForURL("**/devices");
    await d3.getByRole("heading", { name: "You’re signed in on 2 devices" }).waitFor();
    await d3.getByText(/Safari on iPhone/).waitFor();
    await d3.screenshot({ path: `${SHOTS}/m5-devices.png`, fullPage: true });
    await d3.goto(BASE + "/study/profed/practice");
    await d3.waitForURL("**/devices");
    ok("3rd device: sent to “You’re signed in on 2 devices” (and kept there)");

    await d3.getByRole("listitem").filter({ hasText: "Safari on iPhone" }).getByRole("button", { name: "Sign out" }).click();
    await d3.waitForURL("**/home");
    // The iPhone is signed out on its next check (forced here by dropping its 10-minute check cookie).
    await d2.context().clearCookies({ name: "let_dev_ok" });
    await d2.goto(BASE + "/home");
    await d2.waitForURL("**/login?signedout=device");
    await d2.getByText("You were signed out here from another device.").waitFor();
    ok("3rd device signs out the iPhone; the iPhone is signed out on its next visit");

    // Signing out frees the slot.
    await page.goto(BASE + "/settings");
    await page.getByText("This device", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Sign out", exact: true }).last().click();
    await page.waitForURL(BASE + "/");
    const userId = sql(`select id from auth.users where email = '${email}'`);
    expect(sql(`select count(*) from devices where user_id = '${userId}' and revoked_at is null`) === "1", "sign-out frees the device slot");
    ok("Settings lists devices (“This device”); signing out frees its slot");

    const bad = errors.filter((e) => !/Failed to load resource/.test(e));
    expect(bad.length === 0, `console errors: ${bad.join(" | ")}`);
    ok("no console errors");
    console.log("\nAll payment checks passed.");
  } finally {
    for (const pair of oldPrices.split(",")) {
      const [id, v] = pair.split("=");
      sql(`update plans set price_centavos = ${v} where id = '${id}'`);
    }
    await browser.close();
    mockProc.kill();
  }
})().catch((e) => {
  console.error("✗", e.message);
  process.exit(1);
});
