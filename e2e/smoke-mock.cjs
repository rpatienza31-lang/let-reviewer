// Smoke test (Milestone 3): mock exam (answer, flag, clear, resume after refresh, submit, review,
// auto-submit when time is up) and the stats page.
// Needs: app on BASE_URL, local Supabase with the seed imported, psql. Run: npm run e2e:mock
const { chromium, devices } = require("playwright");
const { execFileSync } = require("child_process");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const SHOTS = process.env.SHOTS_DIR || "/tmp";
const sql = (q) => execFileSync("psql", [DB, "-tAc", q]).toString().trim();

// Content counts come from the database, so these tests keep working as questions are added.
const count = (area, extra = "") => Number(sql(`select count(*) from items where area_id = '${area}' and status = 'published' ${extra}`));
const lockedItems = (area) => count(area) - count(area, "and is_free_sample");
const lockedLessons = (area) => Number(sql(`select count(*) from lessons where area_id = '${area}' and status = 'published' and not is_free_sample`));
const ok = (m) => console.log("✓", m);
const expect = (cond, m) => {
  if (!cond) throw new Error(m);
};
const choices = (page) => page.getByRole("group", { name: "Answer choices" }).getByRole("button");
const answerFor = (question) => Number(sql(`select answer_index from items where question = $q$${question}$q$`));

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));

  // Visitors are asked to sign up.
  await page.goto(BASE + "/study/profed/mock");
  await page.getByText("Create a free account to save your results.").waitFor();
  ok("visitor: mock exam asks to create an account");

  // Member with a BEEd plan.
  const email = `mock${Date.now()}@example.com`;
  await page.goto(BASE + "/signup");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("goodpassword123");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding");
  await page.getByRole("radio", { name: /BEEd/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL("**/home");
  sql(`insert into entitlements (user_id, plan_id, exam_id, ends_at, source, reason)
       select id, 'beed-full', 'beed', now() + interval '30 days', 'manual', 'e2e test' from auth.users where email = '${email}'`);

  await page.goto(BASE + "/study/profed/mock");
  const full = Math.min(count("profed"), 150);
  for (const t of ["20 items", "50 items", full >= 150 ? "Full-length simulation" : `All ${full} items`]) await page.getByText(t, { exact: true }).waitFor();
  await page.getByText("20 minutes").waitFor();
  ok(`start page: 20 / 50 / ${full} items, ~1 minute per item`);

  await page.getByRole("link", { name: /^20 items/ }).click();
  await page.waitForURL("**/mock/take?n=20");
  await page.getByText("Question 1 of 20").waitFor();
  await page.getByText(/⏱ (20:00|19:5\d)/).waitFor();
  ok("exam starts with a 20-minute timer");

  // Q1 right, Q2 wrong, Q3 flagged + blank, Q4 answered then cleared.
  const q = async () => page.locator("article p[id^=mq-]").innerText();
  const a1 = answerFor(await q());
  await choices(page).nth(a1).click();
  await page.getByRole("button", { name: "Next →" }).click();
  const a2 = answerFor(await q());
  await choices(page).nth((a2 + 1) % 4).click();
  expect((await page.getByText("Tama!").count()) === 0, "no feedback during a mock exam");
  await page.getByRole("button", { name: "Next →" }).click();
  await page.getByRole("button", { name: "Flag for review" }).click();
  await page.getByRole("button", { name: "Next →" }).click();
  await choices(page).nth(0).click();
  await choices(page).nth(0).click(); // tap again → cleared
  await page.getByText(/^2\/20/).first().waitFor();
  await page.screenshot({ path: `${SHOTS}/m3-exam.png`, fullPage: true });
  ok("answer, change, flag and clear; no feedback before submit");

  await page.reload();
  await page.getByText("Welcome back — we kept your unfinished exam.").waitFor();
  await page.getByText(/^2\/20/).first().waitFor();
  await page.getByText("Question 4 of 20").waitFor();
  ok("refresh mid-exam resumes on the same question with answers kept");

  await page.getByRole("button", { name: "Questions" }).click();
  await page.getByRole("button", { name: /^Question 1, answered/ }).waitFor();
  await page.getByRole("button", { name: "Question 3, blank, flagged" }).waitFor();
  await page.screenshot({ path: `${SHOTS}/m3-navigator.png`, fullPage: true });
  await page.getByRole("button", { name: "Question 20, blank" }).click();
  await page.getByText("Question 20 of 20").waitFor();
  ok("question navigator shows answered / flagged and jumps");

  await page.getByRole("button", { name: "Finish →" }).click();
  const dialog = page.getByRole("dialog", { name: "Submit your exam?" });
  await dialog.getByText("18 still blank").waitFor();
  await dialog.getByText("1 flagged for review").waitFor();
  await dialog.getByRole("button", { name: "Submit now" }).click();
  await page.waitForURL(/\/study\/profed\/mock\/[0-9a-f-]{36}$/);
  await page.getByText("5%", { exact: true }).waitFor();
  await page.getByText("1 of 20 correct").waitFor();
  await page.getByText(/Below the 75% passing mark/).waitFor();
  expect(sql(`select score || '/' || total from mock_attempts m join auth.users u on u.id = m.user_id where u.email = '${email}'`) === "1/20", "server score should be 1/20");
  await page.screenshot({ path: `${SHOTS}/m3-results.png`, fullPage: true });
  ok("submit: scored 1/20 (5%) on the server, below 75% shown");
  await page.getByText("The 1 item you got wrong was added to").waitFor();
  expect(sql(`select count(*) from progress p join auth.users u on u.id = p.user_id where u.email = '${email}' and p.is_weak and p.attempts = 0`) === "1", "wrong mock answer should be a weak item");
  ok("wrong mock answer added to weak items (blanks not added)");

  await page.getByRole("link", { name: "Wrong (1)" }).click();
  await page.waitForURL("**?show=wrong");
  expect((await page.getByRole("article").count()) === 1, "one wrong item in review");
  await page.getByRole("heading", { name: /^Why [ABCD] is wrong/ }).waitFor();
  await page.getByRole("link", { name: "Blank (18)" }).click();
  await page.waitForURL("**?show=blank");
  expect((await page.getByRole("article").count()) === 18, "18 blank items in review");
  await page.getByRole("link", { name: "Flagged (1)" }).click();
  await page.waitForURL("**?show=flagged");
  expect((await page.getByRole("article").count()) === 1, "1 flagged item");
  ok("answer review filters: wrong (with why-wrong) / blank / flagged");

  // Time runs out while away: the exam is submitted on return.
  await page.goto(BASE + "/study/profed/mock/take?n=20");
  await page.getByText("Question 1 of 20").waitFor();
  await choices(page).nth(answerFor(await q())).click();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith("let:mock:"));
    const e = JSON.parse(localStorage.getItem(key));
    e.startedAt = new Date(Date.now() - (e.timeLimitSec + 30) * 1000).toISOString();
    localStorage.setItem(key, JSON.stringify(e));
  });
  await page.goto(BASE + "/study/profed/mock");
  await page.getByText("Resume your unfinished mock exam").click();
  await page.waitForURL(/\/study\/profed\/mock\/[0-9a-f-]{36}$/, { timeout: 15000 });
  await page.getByText("1 of 20 correct").waitFor();
  ok("time up while away → exam auto-submits on return");

  await page.goto(BASE + "/study/profed/mock");
  await page.getByRole("heading", { name: "Your mock scores" }).waitFor();
  expect((await page.locator("figure svg circle").count()) >= 4, "two points (hit area + dot each)");
  ok("start page shows score history chart and attempts");

  // Practice one item, report study time, then check stats.
  await page.goto(BASE + "/study/profed/practice");
  await choices(page).nth(0).click();
  await page.waitForTimeout(800);
  const res = await page.request.post(BASE + "/api/study-time", { data: { seconds: 120 } });
  expect(res.status() === 204, "study time accepted");
  await page.goto(BASE + "/stats");
  await page.getByText("days in a row 🔥").waitFor();
  const streak = await page.locator("li", { hasText: "Day streak" }).locator("p").nth(1).innerText();
  expect(streak === "1", `streak should be 1, got ${streak}`);
  await page.locator("li", { hasText: "Mock exams" }).getByText("2", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "Practice accuracy by subject" }).waitFor();
  await page.getByText("Topics, weakest first").waitFor();
  const studied = Number(sql(`select seconds from study_activity s join auth.users u on u.id = s.user_id where u.email = '${email}'`));
  expect(studied >= 120, `study seconds should include the report, got ${studied}`);
  await page.screenshot({ path: `${SHOTS}/m3-stats.png`, fullPage: true });
  ok(`stats: streak 1, 2 mock exams, accuracy, topics; study time recorded (${studied}s)`);

  const dark = await browser.newContext({ ...devices["Pixel 7"], colorScheme: "dark", storageState: await ctx.storageState() });
  const dp = await dark.newPage();
  await dp.goto(BASE + "/study/profed/mock");
  await dp.getByRole("heading", { name: "Your mock scores" }).waitFor();
  await dp.screenshot({ path: `${SHOTS}/m3-history-dark.png`, fullPage: true });

  sql(`delete from auth.users where email = '${email}'`);
  console.log("console errors:", errors.length ? errors : "none");
  await browser.close();
  if (errors.length) process.exit(1);
})().catch((e) => {
  console.error("✗", e.message);
  process.exit(1);
});
