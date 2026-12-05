// Smoke test (Milestone 2): free sample as a visitor, practice + weak items as a free member,
// full access + flashcards + report as a paid member.
// Needs: app on BASE_URL, local Supabase with the seed imported, psql. Run: npm run e2e:study
const { chromium, devices } = require("playwright");
const { execFileSync } = require("child_process");

const BASE = process.env.BASE_URL || "http://localhost:3000";
const DB = process.env.DATABASE_URL || "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q) => execFileSync("psql", [DB, "-tAc", q]).toString().trim();

// Content counts come from the database, so these tests keep working as questions are added.
const count = (area, extra = "") => Number(sql(`select count(*) from items where area_id = '${area}' and status = 'published' ${extra}`));
const lockedItems = (area) => count(area) - count(area, "and is_free_sample");
const lockedLessons = (area) => Number(sql(`select count(*) from lessons where area_id = '${area}' and status = 'published' and not is_free_sample`));
const ok = (m) => console.log("✓", m);
const expect = (cond, m) => {
  if (!cond) throw new Error(m);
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

const answerOf = (legacyId) => Number(sql(`select answer_index from items where legacy_id = '${legacyId}'`));
const choice = (page, n) => page.getByRole("group", { name: "Answer choices" }).getByRole("button").nth(n);

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (opts = {}) => {
    const ctx = await browser.newContext({ ...devices["Pixel 7"], ...opts });
    const page = await ctx.newPage();
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    return page;
  };

  // ── 1. Visitor: free sample ──
  let page = await newPage();
  await page.goto(BASE + "/");
  await page.getByRole("link", { name: "Try free questions" }).click();
  await page.waitForURL("**/study/profed/practice");
  await page.getByText("Question 1 of 20").waitFor();
  await page.getByText(`${lockedItems("profed")} more items`).waitFor();
  ok(`visitor: Prof Ed free sample has 20 questions, ${lockedItems("profed")} more locked`);

  const a1 = answerOf("pe001");
  const wrong1 = (a1 + 1) % 4;
  await choice(page, wrong1).click();
  await page.getByText("Not quite.").waitFor();
  await page.getByRole("heading", { name: `Why ${"ABCD"[wrong1]} is wrong` }).waitFor();
  await page.getByRole("heading", { name: new RegExp(`^Correct answer: ${"ABCD"[a1]}\\.`) }).waitFor();
  await page.getByRole("heading", { name: "How to get it right next time" }).waitFor();
  ok("visitor: wrong answer shows why-wrong, correct answer and tip");
  await page.screenshot({ path: `${process.env.SHOTS_DIR || "/tmp"}/m2-practice-wrong.png`, fullPage: true });

  await page.getByRole("button", { name: "Next →" }).click();
  await page.keyboard.press("abcd"[answerOf("pe002")]);
  await page.getByText("Tama! You got it.").waitFor();
  ok("visitor: keyboard answer (A–D) works; right answer shows no why-wrong");

  await page.getByLabel("Topic").selectOption({ label: "Vygotsky" });
  await page.getByText("Question 1 of 2").waitFor();
  ok("topic filter narrows the set");

  await page.goto(BASE + "/study/gened/practice");
  await page.getByText("Question 1 of 20").waitFor();
  await page.goto(BASE + "/study/major-english/practice");
  await page.getByText(`Question 1 of ${count("major-english", "and is_free_sample")}`).waitFor(); // the free sample of every area
  await page.goto(BASE + "/study/profed/learn");
  await page.getByText(`${lockedLessons("profed")} more lessons`).waitFor();
  expect((await page.getByRole("link", { name: /points$/ }).count()) === 2, "expected 2 free lessons");
  await page.getByRole("link", { name: /Piaget/ }).click();
  await page.getByRole("complementary", { name: "Exam tip" }).waitFor();
  await page.screenshot({ path: `${process.env.SHOTS_DIR || "/tmp"}/m2-lesson.png`, fullPage: true });
  ok("visitor: free sample in Gen Ed (20) and English (10); 2 free Prof Ed lessons with exam tip, 5 locked");

  await page.goto(BASE + "/study/weak");
  await page.waitForURL("**/login?next=%2Fstudy%2Fweak");
  ok("visitor: weak items need sign-in");
  await page.context().close();

  // ── 2. Free member (BEEd): progress + weak items ──
  page = await newPage();
  const free = `free${Date.now()}@example.com`;
  await signUp(page, free, "BEEd");
  await page.getByText("You’re on the free sample").waitFor();
  await page.getByRole("link", { name: "Practice" }).nth(1).click(); // Prof Ed card
  await page.waitForURL("**/study/profed/practice");
  await choice(page, (answerOf("pe001") + 1) % 4).click();
  await page.getByText("Not quite.").waitFor();
  await page.getByRole("button", { name: "Next →" }).click();
  await choice(page, answerOf("pe002")).click();
  await page.getByText("Tama! You got it.").waitFor();
  await page.waitForTimeout(800); // let the saves finish
  await page.goto(BASE + "/home");
  await page.getByText("2 of 20 items answered").waitFor();
  await page.getByText("50% correct").waitFor();
  await page.getByText("1 item to retake").waitFor();
  await page.getByText("Continue where you left off").waitFor();
  await page.screenshot({ path: `${process.env.SHOTS_DIR || "/tmp"}/m2-home-free.png`, fullPage: true });
  ok("free member: answers saved; home shows 2/20, 50% correct, 1 weak, Continue");

  await page.getByRole("link", { name: "Retake my mistakes" }).click();
  await page.waitForURL("**/study/weak");
  await page.getByText("1 weak item left").waitFor();
  await choice(page, answerOf("pe001")).click();
  await page.getByText("No weak items left").waitFor();
  await page.waitForTimeout(800);
  await page.goto(BASE + "/home");
  await page.getByText("Nothing to retake").waitFor();
  expect(sql(`select attempts from progress p join items i on i.id = p.item_id join auth.users u on u.id = p.user_id where u.email = '${free}' and i.legacy_id = 'pe001'`) === "2", "pe001 should have 2 attempts");
  ok("free member: retaking a weak item correctly clears it (2 attempts recorded)");
  await page.context().close();

  // ── 3. Paid member (BSEd English, granted manually) ──
  page = await newPage({ colorScheme: "dark" });
  const paid = `paid${Date.now()}@example.com`;
  await signUp(page, paid, "BSEd", "English");
  sql(`insert into entitlements (user_id, plan_id, exam_id, majors, ends_at, source, reason)
       select id, 'bsed-full', 'bsed', '{english}', now() + interval '30 days', 'manual', 'e2e test' from auth.users where email = '${paid}'`);
  await page.reload();
  expect((await page.getByText("You’re on the free sample").count()) === 0, "paid member should not see the free-sample banner");
  for (const t of [`0 of ${count("gened")} items answered`, `0 of ${count("profed")} items answered`, `0 of ${count("major-english")} items answered`]) await page.getByText(t).first().waitFor();
  await page.screenshot({ path: `${process.env.SHOTS_DIR || "/tmp"}/m2-home-paid-dark.png`, fullPage: true });
  ok(`paid member: full Gen Ed (${count("gened")}), Prof Ed (${count("profed")}), English (${count("major-english")})`);

  await page.goto(BASE + "/study/major-english/practice");
  await page.getByText("Question 1 of 10").waitFor();
  expect((await page.locator("article [aria-hidden=true]").filter({ hasText: paid }).count()) > 0, "watermark with email expected");
  await choice(page, 0).click();
  await page.getByRole("button", { name: "Report a problem with this item" }).click();
  await page.getByLabel("What’s wrong with this item?").fill("Test report: typo in choice C");
  await page.getByRole("button", { name: "Send report" }).click();
  await page.getByText("Salamat! Our editors will check this item.").waitFor();
  expect(sql(`select count(*) from item_reports r join auth.users u on u.id = r.user_id where u.email = '${paid}'`) === "1", "report should be stored");
  ok("paid member: English practice, email watermark, report saved");

  await page.goto(BASE + "/study/profed/flashcards");
  await page.getByText("Card 1 of 26").waitFor();
  const card = page.getByRole("button", { name: /^Term:/ });
  await card.click();
  await page.getByRole("button", { name: /^Meaning:/ }).waitFor();
  await page.getByRole("button", { name: "I know this" }).click();
  await page.getByText("1 of 26 known").waitFor();
  await page.getByLabel("Hide cards I know").check();
  await page.getByText("Card 1 of 25").waitFor();
  await page.screenshot({ path: `${process.env.SHOTS_DIR || "/tmp"}/m2-flashcards-dark.png`, fullPage: true });
  ok("flashcards: flip, I know this, hide known");

  sql(`delete from auth.users where email in ('${free}', '${paid}')`);
  console.log("console errors:", errors.length ? errors : "none");
  await browser.close();
  if (errors.length) process.exit(1);
})().catch((e) => {
  console.error("✗", e.message);
  process.exit(1);
});
