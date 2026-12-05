// Smoke test: manual GCash / PalawanPay QR payments. Admin uploads a QR code; a buyer pays and sends the
// reference number; duplicate references are refused; the admin approves (access + receipt) or
// rejects (buyer sees the reason); members can't open the admin page; visitors can't load the QR.
// Needs: app from scripts/serve-e2e.sh, local Supabase, psql. Run: npm run e2e:qr
const { chromium, devices } = require("playwright");
const { execFileSync, spawn } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const MOCK = "http://localhost:4010";
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const SHOTS = process.env.SHOTS_DIR || "/tmp";
const sql = (q) => execFileSync("psql", [DB, "-tAc", q]).toString().trim();
const ok = (m) => console.log("✓", m);
const expect = (cond, m) => {
  if (!cond) throw new Error(m);
};
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 300));
  }
};
const emails = () => fetch(MOCK + "/_test/emails").then((r) => r.json());

async function signUp(page, email, exam) {
  await page.goto(BASE + "/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("goodpassword123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  await page.getByRole("radio", { name: new RegExp(exam) }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL("**/home");
}

const stamp = Date.now();
// Reversed digits, so the reference never appears inside the buyers' emails (which contain the stamp).
const rev = (n) => String(n).split("").reverse().join("");
const REF = rev(stamp).padEnd(13, "9").slice(0, 13);
const REF2 = rev(stamp + 7).padEnd(13, "8").slice(0, 13);

(async () => {
  const mockProc = spawn(process.execPath, [path.join(__dirname, "mock-paymongo.cjs")], { stdio: "inherit" });
  await until(() => fetch(MOCK + "/_test/emails").then(() => true, () => false), 5000);
  const oldPrices = sql(`select string_agg(id || '=' || coalesce(price_centavos::text, 'null'), ',') from plans`);
  const oldQr = sql(`select count(*) from payment_qr_codes`);
  expect(oldQr === "0", "this test expects no QR codes in the local database");
  const browser = await chromium.launch();
  const errors = [];
  const watch = (page) => {
    page.on("console", (m) => m.type() === "error" && !/status of 40[134]/.test(m.text()) && errors.push(`${page.url()}: ${m.text().slice(0, 80)}`));
    page.on("pageerror", (e) => errors.push(e.message));
    return page;
  };
  try {
    sql(`update plans set price_centavos = 49900 where id = 'beed-full'`);

    // A fake QR image (the app only checks it's a real PNG).
    const qrFile = path.join(os.tmpdir(), `qr-${stamp}.png`);
    {
      const p = await browser.newPage({ viewport: { width: 300, height: 300 } });
      await p.setContent(`<body style="margin:0"><canvas id=c width=300 height=300></canvas><script>
        const x=document.getElementById('c').getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,300,300);x.fillStyle='#000';
        for(let i=0;i<25;i++)for(let j=0;j<25;j++)if((i*7+j*13+i*j)%3===0)x.fillRect(25+i*10,25+j*10,10,10);</script></body>`);
      await p.screenshot({ path: qrFile });
      await p.close();
    }

    // ── Admin uploads the GCash QR ──
    const adminCtx = await browser.newContext({ ...devices["Pixel 7"] });
    const admin = watch(await adminCtx.newPage());
    const adminEmail = `qradmin${stamp}@example.com`;
    await signUp(admin, adminEmail, "BEEd");
    sql(`update profiles set role = 'admin' where email = '${adminEmail}'`);
    await admin.goto(BASE + "/settings");
    await admin.getByRole("link", { name: "Admin: GCash / PalawanPay payments to check" }).click();
    await admin.waitForURL("**/admin/payments");
    await admin.getByText("Nothing to check right now.").waitFor();
    const gcash = admin.locator("div").filter({ has: admin.getByRole("heading", { name: "GCash", exact: true }) }).last();
    await gcash.locator('input[type="file"]').setInputFiles(qrFile);
    await gcash.getByLabel("Account name buyers will see in GCash").fill("EV* M.");
    await gcash.getByRole("button", { name: "Save" }).click();
    await gcash.getByText("Saved.").waitFor();
    // A non-image is refused.
    const fake = path.join(os.tmpdir(), `fake-${stamp}.png`);
    fs.writeFileSync(fake, "<svg onload=alert(1)>");
    const palawan = admin.locator("div").filter({ has: admin.getByRole("heading", { name: "PalawanPay", exact: true }) }).last();
    await palawan.locator('input[type="file"]').setInputFiles(fake);
    await palawan.getByLabel("Account name buyers will see in PalawanPay").fill("Shop");
    await palawan.getByRole("button", { name: "Save" }).click();
    await palawan.getByText("Upload a PNG, JPG or WebP image.").waitFor();
    expect(sql(`select string_agg(wallet || ':' || mime || ':' || is_active, ',') from payment_qr_codes`) === "gcash:image/png:true", "only the GCash PNG is saved");
    ok("admin: uploads the GCash QR (PNG checked by its bytes; a fake image is refused)");

    // ── Visitors can't load the QR ──
    const visitor = await browser.newContext();
    expect((await visitor.request.get(BASE + "/api/qr/gcash")).status() === 404, "visitor QR 404");
    await visitor.close();

    // ── Buyer pays by QR ──
    const buyerCtx = await browser.newContext({ ...devices["Pixel 7"], acceptDownloads: true });
    const buyer = watch(await buyerCtx.newPage());
    const buyerEmail = `qrbuyer${stamp}@example.com`;
    await signUp(buyer, buyerEmail, "BEEd");
    await buyer.goto(BASE + "/admin/payments");
    await buyer.getByText(/could not be found|404/i).first().waitFor();
    ok("members get “not found” on the admin page");

    await buyer.goto(BASE + "/unlock");
    await buyer.getByRole("button", { name: "Pay ₱499 online (instant)" }).waitFor();
    await buyer.getByText("Or pay by scanning our GCash QR code").waitFor();
    await buyer.getByRole("button", { name: "Pay ₱499 by GCash QR" }).click();
    await buyer.waitForURL("**/unlock/pay?payment=*");
    await buyer.getByText("Pay this exact amount.").waitFor();
    await buyer.getByRole("region", { name: "Amount" }).getByText("₱499", { exact: true }).waitFor();
    await buyer.getByText("EV* M.").waitFor();
    const img = buyer.getByRole("img", { name: /GCash QR code/ });
    await until(() => img.evaluate((el) => el.complete && el.naturalWidth > 0));
    const [download] = await Promise.all([buyer.waitForEvent("download"), buyer.getByRole("link", { name: "Save QR image" }).click()]);
    expect(/let-reviewer-gcash-qr\.png$/.test(download.suggestedFilename()), "download name");
    await buyer.screenshot({ path: `${SHOTS}/qr-pay-page.png`, fullPage: true });
    ok("buyer: QR page shows ₱499, account name, the QR image and a Save button");

    const paymentId = new URL(buyer.url()).searchParams.get("payment");
    // A made-up GCash-style receipt screenshot: the browser reads the reference number from it.
    const receiptPage = await browser.newPage({ viewport: { width: 400, height: 640 }, deviceScaleFactor: 2 });
    await receiptPage.setContent(`<body style="font-family:sans-serif;margin:0;padding:32px;background:#fff;color:#222">
      <h2 style="color:#0a5bd3">Sent via GCash</h2><p>EV* M.<br>+63 917 *** 1234</p><p>Amount <b style="float:right">499.00</b></p>
      <p>Total Amount <b style="float:right">₱499.00</b></p><hr><p>Ref No. ${REF.slice(0, 4)} ${REF.slice(4, 7)} ${REF.slice(7)}<br>Jun 5, 2026 3:04 PM</p></body>`);
    const receiptFile = path.join(os.tmpdir(), `receipt-${stamp}.png`);
    await receiptPage.screenshot({ path: receiptFile });
    await receiptPage.close();
    await buyer.locator('input[type="file"]').setInputFiles(receiptFile);
    await buyer.getByRole("img", { name: "Your receipt screenshot" }).waitFor();
    await buyer.getByText(`We read ${REF}`).waitFor({ timeout: 60000 });
    expect((await buyer.getByRole("textbox", { name: "Reference number" }).inputValue()) === REF, "reference filled from the screenshot");
    await buyer.screenshot({ path: `${SHOTS}/qr-proof-read.png`, fullPage: true });
    ok("buyer: attaches a receipt screenshot; the reference number is read from it and filled in");
    await buyer.getByLabel(/Name on the account/).fill("Juan D.");
    await buyer.getByRole("button", { name: "I’ve paid: send for checking" }).click();
    await buyer.waitForURL("**/unlock/success?payment=*");
    await buyer.getByText("Payment sent for checking").waitFor();
    await buyer.screenshot({ path: `${SHOTS}/qr-submitted.png`, fullPage: true });
    expect(sql(`select provider || ':' || status || ':' || reference_no || ':' || method from payments where id = '${paymentId}'`) === `manual:pending:${REF}:gcash`, "submission stored");
    await until(async () => (await emails()).some((e) => e.to.includes("owner@example.com") && e.text.includes(REF)));
    await buyer.goto(BASE + "/study/profed/practice");
    await buyer.getByText(/more items/).waitFor();
    await buyer.goto(BASE + "/unlock");
    await buyer.getByText("We’re checking your GCash / PalawanPay payment.").waitFor();
    await buyer.goto(BASE + `/unlock/pay?payment=${paymentId}`);
    await buyer.waitForURL("**/unlock/success?payment=*");
    ok("buyer: reference sent → “Payment sent for checking”; still free sample; owner emailed; can't resubmit");
    expect(sql(`select mime || ':' || ocr_reference || ':' || (length(image_base64) < 560000) from payment_proofs where payment_id = '${paymentId}'`) === `image/jpeg:${REF}:true`,
      "screenshot stored shrunk, with what was read");
    expect((await buyer.request.get(BASE + `/api/proof/${paymentId}`)).status() === 200, "buyer can open their own screenshot");
    ok("screenshot stored (JPEG, under 400 KB) with the reference read from it");

    // ── Another buyer can't reuse the reference ──
    const b2Ctx = await browser.newContext({ ...devices["Pixel 7"] });
    const b2 = watch(await b2Ctx.newPage());
    await signUp(b2, `qrbuyer2${stamp}@example.com`, "BEEd");
    await b2.goto(BASE + "/unlock");
    await b2.getByRole("button", { name: "Pay ₱499 by GCash QR" }).click();
    await b2.waitForURL("**/unlock/pay?payment=*");
    expect((await b2.request.get(BASE + `/api/proof/${paymentId}`)).status() === 404, "another member can't open the screenshot");
    expect((await fetch(BASE + `/api/proof/${paymentId}`)).status === 404, "a visitor can't open the screenshot");
    ok("other members and visitors can't open someone's screenshot");
    await b2.getByRole("textbox", { name: "Reference number" }).fill(REF);
    await b2.getByRole("button", { name: "I’ve paid: send for checking" }).click();
    await b2.getByText("This reference number was already submitted.").waitFor();
    await b2.getByRole("textbox", { name: "Reference number" }).fill(REF2);
    await b2.getByRole("button", { name: "I’ve paid: send for checking" }).click();
    await b2.waitForURL("**/unlock/success?payment=*");
    ok("a reference number can't be used twice");

    // ── Admin approves the first, rejects the second ──
    await admin.reload();
    await admin.getByText("Waiting for you (2)").waitFor();
    await admin.getByText(REF, { exact: true }).waitFor();
    await admin.screenshot({ path: `${SHOTS}/qr-admin-queue.png`, fullPage: true });
    const item1 = admin.getByRole("listitem").filter({ hasText: REF });
    await item1.getByText("✓ The screenshot shows the same reference number.").waitFor();
    await until(() => item1.getByRole("img", { name: "Buyer's receipt screenshot" }).evaluate((el) => el.complete && el.naturalWidth > 0));
    await admin.getByRole("listitem").filter({ hasText: REF2 }).getByText("No screenshot attached.").waitFor();
    ok("admin: sees the screenshot and that its reference number matches");
    admin.once("dialog", (d) => d.accept());
    await item1.getByRole("button", { name: /Approve/ }).click();
    await admin.getByText("Waiting for you (1)").waitFor();
    const item2 = admin.getByRole("listitem").filter({ hasText: REF2 });
    await item2.getByRole("button", { name: "Not found? Reject…" }).click();
    await item2.getByLabel("Reason (the buyer sees this)").fill("No GCash payment with this reference number. Please check and send it again.");
    await item2.getByRole("button", { name: "Reject payment" }).click();
    await admin.getByText("Nothing to check right now.").waitFor();
    await admin.getByText("Recently checked").waitFor();
    ok("admin: approves one (after confirming) and rejects one with a reason");

    await buyer.goto(BASE + `/unlock/success?payment=${paymentId}`);
    await buyer.getByText("You’re all set!").waitFor();
    await until(async () => (await emails()).some((e) => e.to.includes(buyerEmail)));
    expect(sql(`select count(*) from entitlements e join auth.users u on u.id = e.user_id where u.email = '${buyerEmail}' and e.revoked_at is null`) === "1", "one entitlement");
    await buyer.goto(BASE + "/study/profed/practice");
    await buyer.getByText("Question 1 of").waitFor();
    expect((await buyer.getByText(/more items/).count()) === 0, "no locked items");
    ok("approved buyer: “You’re all set!”, full access, receipt emailed");

    await b2.reload();
    await b2.getByText("We couldn’t confirm your payment").waitFor();
    await b2.getByText("No GCash payment with this reference number.", { exact: false }).waitFor();
    await b2.screenshot({ path: `${SHOTS}/qr-rejected.png`, fullPage: true });
    ok("rejected buyer sees the reason and a Try again button");

    const bad = errors.filter((e) => !/Failed to load resource/.test(e));
    expect(bad.length === 0, `console errors: ${bad.join(" | ")}`);
    ok("no console errors");
    console.log("\nAll QR payment checks passed.");
  } finally {
    for (const pair of oldPrices.split(",")) {
      const [id, v] = pair.split("=");
      sql(`update plans set price_centavos = ${v} where id = '${id}'`);
    }
    sql(`delete from payment_qr_codes`);
    await browser.close();
    mockProc.kill();
  }
})().catch((e) => {
  console.error("✗", e.message);
  process.exit(1);
});
