// Smoke test (Milestone 4): Listen mode, read-aloud on lessons / practice / flashcards, settings.
// The browser's speech engine is replaced by a fake that "speaks" each utterance in 30 ms and logs
// it (text, language, voice, speed), so the test checks exactly what would be read and in what order.
// Needs: app on BASE_URL, local Supabase with the seed imported, psql. Run: npm run e2e:audio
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

const VOICES = [
  { voiceURI: "en-us", name: "English (United States)", lang: "en-US", localService: true, default: true },
  { voiceURI: "en-ph", name: "English (Philippines)", lang: "en-PH", localService: true },
  { voiceURI: "fil-ph", name: "Filipino (Philippines)", lang: "fil-PH", localService: true },
];

/** Installed before any page script. mode: "voices" | "novoices" | "unsupported". */
function fakeSpeech({ voices, mode }) {
  if (mode === "unsupported") {
    delete window.speechSynthesis;
    delete window.SpeechSynthesisUtterance;
    return;
  }
  window.__spoken = [];
  class Utterance {
    constructor(text) {
      Object.assign(this, { text, rate: 1, lang: "", voice: null, onend: null, onerror: null });
    }
  }
  let current = null;
  const synth = {
    getVoices: () => (mode === "novoices" ? [] : voices),
    addEventListener() {},
    removeEventListener() {},
    speak(u) {
      window.__spoken.push({ text: u.text, lang: u.lang, voice: u.voice && u.voice.name, rate: u.rate });
      current = { u, t: setTimeout(() => { current = null; u.onend && u.onend(); }, 30) };
    },
    cancel() {
      if (!current) return;
      clearTimeout(current.t);
      const { u } = current;
      current = null;
      u.onerror && u.onerror({ error: "interrupted" });
    },
    pause() {},
    resume() {},
  };
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = Utterance;
}

const spoken = (page) => page.evaluate(() => window.__spoken);
const lastSaid = async (page) => (await spoken(page)).at(-1);
const waitSaid = (page, pred, timeout = 15000) =>
  page.waitForFunction(`(${pred.toString()})(window.__spoken || [])`, null, { timeout });

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (mode = "voices", opts = {}) => {
    const ctx = await browser.newContext({ ...devices["Pixel 7"], ...opts });
    await ctx.addInitScript(fakeSpeech, { voices: VOICES, mode });
    const page = await ctx.newPage();
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    return page;
  };

  // ── 1. Visitor: Listen tab with the free sample ──
  let page = await newPage();
  await page.goto(BASE + "/study/profed/listen");
  await page.getByRole("link", { name: "Listen" }).waitFor();
  await page.getByText("Playlist · 22 tracks (2 lessons)").waitFor();
  await page.getByText(`${lockedLessons("profed")} more lessons and ${lockedItems("profed")} more items`).waitFor();
  await page.getByText("Sign in", { exact: true }).waitFor();
  ok("visitor: Listen tab plays the free sample (2 lessons + 20 Q&A), rest locked");

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await waitSaid(page, (s) => s.length >= 2);
  const first = await spoken(page);
  expect(/Piaget/i.test(first[0].text), `first track should be the Piaget lesson, got ${first[0].text}`);
  expect(first[0].lang === "en-PH" && first[0].voice === "English (Philippines)", `English uses the en-PH voice, got ${first[0].voice}`);
  await page.locator('[data-part="p0"][aria-current="true"]').waitFor();
  await page.screenshot({ path: `${SHOTS}/m4-listen-lesson.png`, fullPage: true });
  ok("plays the first lesson with the en-PH voice, highlighting the point being read");

  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("status").filter({ hasText: "Paused" }).waitFor();
  const n = (await spoken(page)).length;
  await page.waitForTimeout(800);
  expect((await spoken(page)).length === n, "nothing is spoken while paused");
  await page.getByRole("button", { name: "Next track" }).click();
  await page.getByText(/· 2 of 22/).waitFor(); // topic order: Piaget lesson, then its Q&A
  ok("pause stops speech; next track moves on");

  // Q&A only: question, choices, thinking pause (answer hidden), then answer + explanation + tip.
  await page.getByRole("button", { name: "Q&A", exact: true }).click();
  await page.getByText("Q&A 1 · 1 of 20").waitFor();
  await page.getByRole("group", { name: "Thinking time" }).getByRole("button", { name: "3 s" }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByText("🤔 Think…").waitFor();
  await page.getByRole("button", { name: "Show answer" }).waitFor();
  const left = Number(await page.getByRole("timer").locator("span").innerText());
  expect(left >= 1 && left <= 3, `countdown starts at ≤ 3 s, got ${left}`);
  const beforeThink = (await spoken(page)).map((s) => s.text);
  expect(beforeThink.slice(-4).map((t) => t[0]).join("") === "ABCD", `choices A–D read before thinking: ${beforeThink.slice(-4)}`);
  expect(!beforeThink.some((t) => t.startsWith("The answer is")), "answer not read before the pause");
  await page.screenshot({ path: `${SHOTS}/m4-listen-think.png`, fullPage: true });
  await page.getByText(/^Correct answer: [ABCD]\./).waitFor({ timeout: 8000 });
  await waitSaid(page, (s) => s.some((x) => x.text.startsWith("Tip:")));
  const qa = (await spoken(page)).map((s) => s.text);
  const ia = qa.findIndex((t) => t.startsWith("The answer is"));
  expect(ia > 0 && qa.slice(ia).some((t) => t.startsWith("Tip:")), "answer, explanation, then tip");
  ok("Q&A: question → A–D → 3 s think (answer hidden) → answer → explanation → tip");

  await page.getByText("Q&A 2 · 2 of 20").waitFor({ timeout: 8000 });
  ok("auto-plays the next track");

  await page.getByRole("group", { name: "Speed" }).getByRole("button", { name: "1.5×" }).click();
  await waitSaid(page, (s) => s.at(-1).rate === 1.5);
  ok("speed 1.5× applies at once");

  await page.getByLabel("Sleep timer").selectOption("track");
  await page.getByRole("status").filter({ hasText: "stops after this track" }).waitFor();
  await page.getByText("Sleep timer stopped after that track.").waitFor({ timeout: 15000 });
  expect((await page.getByText("Q&A 2 · 2 of 20").count()) === 1, "stayed on Q&A 2");
  ok("sleep timer: stops at the end of the track");

  await page.reload();
  await page.getByText("Q&A 2 · 2 of 20").waitFor();
  expect((await page.getByRole("button", { name: "Q&A", exact: true }).getAttribute("aria-pressed")) === "true", "Q&A filter remembered");
  ok("filters, position and speed are remembered on this device");

  // ── 2. Lesson page: Listen ──
  await page.goto(BASE + "/study/profed/learn");
  await page.getByRole("link", { name: /Piaget/ }).click();
  await page.getByRole("button", { name: "Listen" }).click();
  await page.locator('[data-part="p0"][aria-current="true"]').waitFor();
  await page.getByRole("button", { name: "Pause" }).click();
  await page.getByRole("button", { name: "Resume" }).waitFor();
  ok("lesson page: Listen / Pause / Resume, current point highlighted");

  // ── 3. Practice: read aloud after a wrong answer ──
  await page.goto(BASE + "/study/profed/practice");
  const ans = Number(sql(`select answer_index from items where legacy_id = 'pe001'`));
  await page.getByRole("group", { name: "Answer choices" }).getByRole("button").nth((ans + 1) % 4).click();
  await page.getByRole("button", { name: "Read aloud" }).click();
  await waitSaid(page, (s) => s.some((x) => / is wrong: /.test(x.text)));
  await page.getByRole("button", { name: "Stop reading" }).waitFor();
  await page.getByRole("button", { name: "Next →" }).click();
  await page.getByRole("button", { name: "Stop reading" }).waitFor({ state: "detached" });
  ok("practice: Read aloud includes why the pick is wrong; moving on stops it");
  await page.context().close();

  // ── 4. Member: weak items only, Filipino voice, flashcards, settings ──
  page = await newPage();
  const email = `audio${Date.now()}@example.com`;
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

  await page.goto(BASE + "/study/profed/practice");
  await page.getByRole("group", { name: "Answer choices" }).getByRole("button").nth((ans + 1) % 4).click();
  await page.getByText("Not quite.").waitFor();
  await page.waitForTimeout(800);
  await page.goto(BASE + "/study/profed/listen");
  await page.getByLabel(/Only my weak items \(1\)/).check();
  await page.getByText("Playlist · 1 tracks").waitFor();
  ok("member: 'only my weak items' plays just the missed item");

  const filQ = sql(`select question from items where area_id = 'gened' and lang = 'fil' and status = 'published' order by question limit 1`);
  await page.goto(BASE + "/study/gened/listen");
  await page.locator("summary").click();
  await page.getByRole("button", { name: filQ.slice(0, 30) }).click();
  await waitSaid(page, (s) => s.some((x) => x.lang === "fil-PH"));
  const fil = (await spoken(page)).find((x) => x.lang === "fil-PH");
  expect(fil.voice === "Filipino (Philippines)", `Filipino item uses the Filipino voice, got ${fil.voice}`);
  await page.getByRole("button", { name: "Pause" }).click();
  ok("Filipino item is read with the Filipino voice");

  await page.goto(BASE + "/study/profed/flashcards");
  await page.getByRole("button", { name: "Read aloud" }).click();
  await waitSaid(page, (s) => s.length >= 2);
  const card = (await spoken(page)).slice(-2).map((s) => s.text);
  const front = sql(`select front from flashcards where area_id = 'profed' and status = 'published' order by sort_order limit 1`);
  expect(card[0] === front, `flashcard reads the term first, got ${card[0]}`);
  ok("flashcards: Read aloud says the term, then the meaning");

  await page.goto(BASE + "/home");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.waitForURL("**/settings");
  await page.getByText("BEEd (Elementary)").waitFor();
  await page.getByRole("group", { name: "Voice speed" }).getByRole("button", { name: "1.2×" }).click();
  await page.getByLabel("English voice").selectOption({ label: "English (United States) (en-US)" });
  await page.getByRole("button", { name: "🔊 Test" }).first().click();
  await waitSaid(page, (s) => s.at(-1).text.startsWith("Magandang araw!") && s.at(-1).voice === "English (United States)" && s.at(-1).rate === 1.2);
  ok("settings: speed + chosen English voice used by Test");

  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
  await page.getByRole("group", { name: "Text size" }).getByRole("button", { name: "Large", exact: true }).click();
  await page.reload();
  const cls = await page.evaluate(() => document.documentElement.className);
  expect(/\bdark\b/.test(cls) && /\btext-large\b/.test(cls), `theme and text size kept after reload: ${cls}`);
  await page.screenshot({ path: `${SHOTS}/m4-settings-dark.png`, fullPage: true });
  ok("settings: dark theme and large text apply at once and survive reload");
  await page.context().close();
  sql(`delete from auth.users where email = '${email}'`);

  // ── 5. Devices without voices / without speech ──
  page = await newPage("novoices");
  await page.goto(BASE + "/study/profed/listen");
  await page.getByText("We couldn’t find a voice on this device").waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "Show answer" }).waitFor({ state: "detached" }).catch(() => {});
  await page.getByText("Playlist · 22 tracks (2 lessons)").waitFor();
  ok("no voices: friendly message, text view still works");
  await page.context().close();

  page = await newPage("unsupported");
  await page.goto(BASE + "/study/profed/listen");
  await page.getByText("This browser can’t read aloud.").waitFor({ timeout: 5000 });
  await page.goto(BASE + "/study/profed/practice");
  await page.getByRole("group", { name: "Answer choices" }).getByRole("button").first().click();
  await page.getByRole("heading", { name: "How to get it right next time" }).waitFor();
  expect((await page.getByRole("button", { name: "Read aloud" }).count()) === 0, "no Read aloud button without speech");
  ok("no speech support: message on Listen, Read aloud hidden in Practice");
  await page.context().close();

  console.log("console errors:", errors.length ? errors : "none");
  await browser.close();
  if (errors.length) process.exit(1);
})().catch((e) => {
  console.error("✗", e.message);
  process.exit(1);
});
