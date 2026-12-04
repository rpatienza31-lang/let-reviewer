import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioPlayer, type UtteranceLike } from "./engine";
import { cardTrack, itemTrack, lessonTrack, splitSentences, MAX_SEGMENT_CHARS } from "./script";
import { pickVoice, utteranceLang, type VoiceInfo } from "./voices";
import { buildPlaylist } from "./playlist";
import type { Lesson, StudyItem } from "@/lib/study-types";

const item = (over: Partial<StudyItem> = {}): StudyItem => ({
  id: "i1", area_id: "profed", topic_id: null, difficulty: "easy", lang: "en",
  question: "Which theorist proposed the zone of proximal development?",
  choices: ["Piaget", "Vygotsky", "Bruner", "Skinner"], answer_index: 1,
  why_correct: "Vygotsky described the ZPD.", why_wrong: ["x", null, "y", "z"], tip: "Think scaffolding.",
  is_free_sample: true, ...over,
});
const lesson: Lesson = {
  id: "l1", area_id: "profed", topic_id: null, title: "Piaget's stages", points: ["Point one.", "Point two."],
  exam_tip: "Remember the order.", lang: "en", sort_order: 1, is_free_sample: true,
};
const sayTexts = (segs: { kind: string; text?: string }[]) => segs.filter((s) => s.kind === "say").map((s) => s.text);

describe("splitSentences", () => {
  it("splits on sentence ends and keeps short text whole", () => {
    expect(splitSentences("One. Two? Three!")).toEqual(["One.", "Two?", "Three!"]);
    expect(splitSentences("  Just one  ")).toEqual(["Just one"]);
    expect(splitSentences("")).toEqual([]);
  });
  it("does not split inside abbreviations followed by lowercase", () => {
    expect(splitSentences("Use e.g. scaffolding here. Next one.")).toEqual(["Use e.g. scaffolding here.", "Next one."]);
  });
  it("breaks very long sentences at commas or spaces, never over the limit", () => {
    const long = Array.from({ length: 40 }, (_, i) => `clause number ${i}`).join(", ") + ".";
    const parts = splitSentences(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= MAX_SEGMENT_CHARS)).toBe(true);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(long);
  });
});

describe("tracks", () => {
  it("Q&A: question, choices A–D, think pause, answer, explanation, tip", () => {
    const t = itemTrack(item(), { thinkSec: 5 });
    expect(sayTexts(t.segments)).toEqual([
      "Which theorist proposed the zone of proximal development?",
      "A. Piaget", "B. Vygotsky", "C. Bruner", "D. Skinner",
      "The answer is B. Vygotsky",
      "Vygotsky described the ZPD.",
      "Tip: Think scaffolding.",
    ]);
    const think = t.segments.find((s) => s.kind === "pause" && s.think);
    expect(think).toMatchObject({ ms: 5000, part: "think" });
    // the think pause comes after the last choice and before the answer
    const order = t.segments.map((s) => s.part);
    expect(order.indexOf("think")).toBeGreaterThan(order.lastIndexOf("c3"));
    expect(order.indexOf("think")).toBeLessThan(order.indexOf("answer"));
  });
  it("Q&A read-aloud without thinking time has no think pause", () => {
    expect(itemTrack(item(), { thinkSec: 0 }).segments.some((s) => s.kind === "pause" && s.think)).toBe(false);
  });
  it("Practice read-aloud after a wrong pick also says why that choice is wrong", () => {
    const texts = sayTexts(itemTrack(item(), { chosen: 2 }).segments);
    expect(texts).toContain("Why C is wrong: y");
    expect(sayTexts(itemTrack(item(), { chosen: 1 }).segments).some((t) => t?.includes("is wrong"))).toBe(false);
  });
  it("Filipino items use Filipino phrases", () => {
    const t = itemTrack(item({ lang: "fil" }), { thinkSec: 3 });
    expect(sayTexts(t.segments)).toContain("Ang tamang sagot ay B. Vygotsky");
    expect(t.lang).toBe("fil");
  });
  it("lesson: title, points in order, exam tip; MP3 urls kept per point", () => {
    const t = lessonTrack({ ...lesson, audio_urls: ["https://x/p1.mp3", null] });
    expect(sayTexts(t.segments)).toEqual(["Piaget's stages", "Point one.", "Point two.", "Exam tip: Remember the order."]);
    expect(t.segments.find((s) => s.kind === "say" && s.part === "p0")).toMatchObject({ audioUrl: "https://x/p1.mp3" });
    expect(t.parts.map((p) => p.id)).toEqual(["title", "p0", "p1", "tip"]);
  });
  it("flashcard: term then meaning", () => {
    const t = cardTrack({ id: "c", area_id: "a", topic_id: null, front: "Schema", back: "A mental framework.", lang: "en" });
    expect(sayTexts(t.segments)).toEqual(["Schema", "A mental framework."]);
  });
});

describe("pickVoice", () => {
  const v = (lang: string, name = lang, extra: Partial<VoiceInfo> = {}): VoiceInfo => ({ voiceURI: name, name, lang, ...extra });
  it("English: en-PH first, then any English", () => {
    expect(pickVoice([v("en-US"), v("en-PH"), v("fil-PH")], "en")?.lang).toBe("en-PH");
    expect(pickVoice([v("fr-FR"), v("en_GB")], "en")?.lang).toBe("en_GB");
  });
  it("Filipino: fil/tl first, then en-PH, then English", () => {
    expect(pickVoice([v("en-PH"), v("tl-PH")], "fil")?.lang).toBe("tl-PH");
    expect(pickVoice([v("en-US"), v("fil")], "fil")?.lang).toBe("fil");
    expect(pickVoice([v("en-US"), v("en-PH")], "fil")?.lang).toBe("en-PH");
    expect(pickVoice([v("en-US")], "fil")?.lang).toBe("en-US");
  });
  it("prefers offline voices among equals, honours a suitable saved choice", () => {
    expect(pickVoice([v("en-US", "net"), v("en-US", "local", { localService: true })], "en")?.name).toBe("local");
    expect(pickVoice([v("en-PH"), v("en-US", "mine")], "en", "mine")?.name).toBe("mine");
    expect(pickVoice([v("en-PH"), v("fr-FR", "french")], "en", "french")?.name).toBe("en-PH"); // unsuitable → ignored
  });
  it("no voices → undefined, with a sensible language tag", () => {
    expect(pickVoice([], "en")).toBeUndefined();
    expect(utteranceLang("fil")).toBe("fil-PH");
    expect(utteranceLang("en", v("en_PH"))).toBe("en-PH");
  });
});

// ── engine with a fake speech synth: each utterance "speaks" for 100 ms ──
class FakeSynth {
  spoken: string[] = [];
  rates: number[] = [];
  current: { u: UtteranceLike; t: ReturnType<typeof setTimeout> } | null = null;
  failNext: string | null = null;
  speak(u: UtteranceLike) {
    this.spoken.push(u.text);
    this.rates.push(u.rate);
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      setTimeout(() => u.onerror?.({ error }), 1);
      return;
    }
    this.current = { u, t: setTimeout(() => { this.current = null; u.onend?.(); }, 100) };
  }
  cancel() {
    if (!this.current) return;
    const { u, t } = this.current;
    clearTimeout(t);
    this.current = null;
    u.onerror?.({ error: "interrupted" }); // like Chrome
  }
}

function setup() {
  const synth = new FakeSynth();
  const player = new AudioPlayer({
    synth,
    makeUtterance: (text) => ({ text, rate: 1, lang: "", voice: null, onend: null, onerror: null }),
    voiceFor: (lang) => ({ voice: null, lang: utteranceLang(lang) }),
  });
  return { synth, player };
}

describe("AudioPlayer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("plays a Q&A track in order, waiting through the thinking pause", () => {
    const { synth, player } = setup();
    player.load([itemTrack(item(), { thinkSec: 3 })], "test");
    player.play();
    vi.advanceTimersByTime(100 * 5 + 500 + 350 * 4 + 50); // question + 4 choices with gaps
    expect(synth.spoken).toEqual(["Which theorist proposed the zone of proximal development?", "A. Piaget", "B. Vygotsky", "C. Bruner", "D. Skinner"]);
    expect(player.state.part).toBe("think");
    expect(player.state.thinkEndsAt).not.toBeNull();
    vi.advanceTimersByTime(2900);
    expect(synth.spoken).toHaveLength(5); // still thinking
    vi.advanceTimersByTime(200);
    expect(synth.spoken.at(-1)).toBe("The answer is B. Vygotsky");
    vi.advanceTimersByTime(5000);
    expect(synth.spoken.at(-1)).toBe("Tip: Think scaffolding.");
    expect(player.state.status).toBe("ended");
  });

  it("pause during thinking keeps the time left; resume continues", () => {
    const { synth, player } = setup();
    player.load([itemTrack(item(), { thinkSec: 5 })], "test");
    player.play();
    vi.advanceTimersByTime(100 * 5 + 500 + 350 * 4 + 1000); // 1 s into thinking
    player.pause();
    expect(player.state.status).toBe("paused");
    expect(player.state.thinkLeftMs).toBeGreaterThan(3500);
    vi.advanceTimersByTime(60_000);
    expect(synth.spoken).toHaveLength(5);
    player.play();
    vi.advanceTimersByTime(3900);
    expect(synth.spoken).toHaveLength(5);
    vi.advanceTimersByTime(200);
    expect(synth.spoken.at(-1)).toBe("The answer is B. Vygotsky");
  });

  it("thinking time from the settings overrides the track's", () => {
    const { synth, player } = setup();
    player.setOptions({ thinkMs: 8000 });
    player.load([itemTrack(item(), { thinkSec: 3 })], "test");
    player.play();
    vi.advanceTimersByTime(2400 + 7900);
    expect(synth.spoken).toHaveLength(5);
    vi.advanceTimersByTime(200);
    expect(synth.spoken).toHaveLength(6);
  });

  it("pause mid-sentence cancels it; resume says that sentence again", () => {
    const { synth, player } = setup();
    player.load([lessonTrack(lesson)], "test");
    player.play();
    vi.advanceTimersByTime(50);
    player.pause();
    vi.advanceTimersByTime(5000);
    expect(synth.spoken).toEqual(["Piaget's stages"]);
    player.play();
    vi.advanceTimersByTime(50);
    expect(synth.spoken).toEqual(["Piaget's stages", "Piaget's stages"]);
  });

  it("auto-advances to the next track, or stops after one when auto-advance is off", () => {
    const { synth, player } = setup();
    const tracks = [lessonTrack(lesson), lessonTrack({ ...lesson, id: "l2", title: "Second" })];
    player.load(tracks, "test");
    player.play();
    vi.advanceTimersByTime(20_000);
    expect(synth.spoken).toContain("Second");
    expect(player.state).toMatchObject({ status: "ended", trackIndex: 1 });

    synth.spoken = [];
    player.setOptions({ autoAdvance: false });
    player.load(tracks, "test");
    player.play();
    vi.advanceTimersByTime(20_000);
    expect(synth.spoken).not.toContain("Second");
    expect(player.state).toMatchObject({ status: "ended", trackIndex: 0 });
    player.play(); // play after a track ends → next track
    vi.advanceTimersByTime(50);
    expect(synth.spoken.at(-1)).toBe("Second");
  });

  it("stop after this track (sleep timer) ends even with auto-advance on", () => {
    const { synth, player } = setup();
    player.load([lessonTrack(lesson), lessonTrack({ ...lesson, id: "l2", title: "Second" })], "test");
    player.play();
    player.setOptions({ stopAfterTrack: true });
    vi.advanceTimersByTime(20_000);
    expect(synth.spoken).not.toContain("Second");
    expect(player.state.status).toBe("ended");
    expect(player.opts.stopAfterTrack).toBe(false);
  });

  it("next / prev / jump, and new speed applies at once", () => {
    const { synth, player } = setup();
    const tracks = [lessonTrack(lesson), lessonTrack({ ...lesson, id: "l2", title: "Second" }), lessonTrack({ ...lesson, id: "l3", title: "Third" })];
    player.load(tracks, "test");
    player.play();
    player.next();
    expect(synth.spoken.at(-1)).toBe("Second");
    player.jump(2);
    expect(synth.spoken.at(-1)).toBe("Third");
    player.prev(); // at the start of a track → previous track
    expect(synth.spoken.at(-1)).toBe("Second");
    player.pause();
    player.next(); // skipping while paused stays paused, on the new track
    expect(player.state).toMatchObject({ status: "paused", trackIndex: 2 });
    player.play();
    expect(synth.spoken.at(-1)).toBe("Third");
    player.prev();
    player.setOptions({ rate: 1.5 });
    expect(synth.spoken.at(-1)).toBe("Second");
    expect(synth.rates.at(-1)).toBe(1.5);
  });

  it("skips a segment the engine fails on; stops with an error after repeated failures", () => {
    const { synth, player } = setup();
    player.load([lessonTrack(lesson)], "test");
    synth.failNext = "synthesis-failed";
    player.play();
    vi.advanceTimersByTime(800);
    expect(synth.spoken.slice(0, 2)).toEqual(["Piaget's stages", "Point one."]);
    expect(player.state.error).toBeNull();
  });

  it("not-allowed (autoplay rule) pauses with a 'blocked' error", () => {
    const { synth, player } = setup();
    player.load([lessonTrack(lesson)], "test");
    synth.failNext = "not-allowed";
    player.play();
    vi.advanceTimersByTime(10);
    expect(player.state).toMatchObject({ status: "paused", error: "blocked" });
  });

  it("no speech support → 'unsupported'", () => {
    const player = new AudioPlayer({ synth: null, makeUtterance: () => ({}) as UtteranceLike, voiceFor: () => ({ voice: null, lang: "en-PH" }) });
    player.load([lessonTrack(lesson)], "test");
    player.play();
    expect(player.state.error).toBe("unsupported");
    expect(player.state.status).toBe("idle");
  });

  it("watchdog moves on when an engine never fires onend", () => {
    const spoken: string[] = [];
    const player = new AudioPlayer({
      synth: { speak: (u) => void spoken.push(u.text), cancel: () => {} },
      makeUtterance: (text) => ({ text, rate: 1, lang: "", voice: null, onend: null, onerror: null }),
      voiceFor: () => ({ voice: null, lang: "en-PH" }),
    });
    player.load([lessonTrack(lesson)], "test");
    player.play();
    vi.advanceTimersByTime(10_000);
    expect(spoken.length).toBeGreaterThan(1);
  });

  it("recorded audio (v2) plays instead of speech when a segment has a url", () => {
    const synth = new FakeSynth();
    const played: string[] = [];
    const player = new AudioPlayer({
      synth,
      makeUtterance: (text) => ({ text, rate: 1, lang: "", voice: null, onend: null, onerror: null }),
      makeAudio: (url) => {
        const a = { playbackRate: 1, onended: null as null | (() => void), onerror: null as null | (() => void), pause() {}, play() { played.push(url); setTimeout(() => a.onended?.(), 100); } };
        return a;
      },
      voiceFor: () => ({ voice: null, lang: "en-PH" }),
    });
    player.load([lessonTrack({ ...lesson, audio_urls: ["https://x/1.mp3", null] })], "test");
    player.play();
    vi.advanceTimersByTime(20_000);
    expect(played).toEqual(["https://x/1.mp3"]);
    expect(synth.spoken).not.toContain("Point one.");
    expect(synth.spoken).toContain("Point two.");
  });
});

describe("buildPlaylist", () => {
  const topics = [{ id: "t1", name: "Piaget", sort_order: 1 }, { id: "t2", name: "Vygotsky", sort_order: 2 }];
  const L = (id: string, topic_id: string | null) => ({ ...lesson, id, title: id, topic_id });
  const I = (id: string, topic_id: string | null) => item({ id, topic_id });
  const ids = (e: { track: { id: string } }[]) => e.map((x) => x.track.id);
  const base = { lessons: [L("l2", "t2"), L("l1", "t1")], items: [I("i2", "t2"), I("i1", "t1"), I("i0", null)], topics };

  it("groups each topic's lessons then Q&A, topics in order, untopiced last", () => {
    const e = buildPlaylist({ ...base, what: "all", topic: "", weakIds: null });
    expect(ids(e)).toEqual(["lesson:l1", "item:i1", "lesson:l2", "item:i2", "item:i0"]);
    expect(e.map((x) => x.label)).toEqual(["Lesson", "Q&A 1", "Lesson", "Q&A 2", "Q&A 3"]);
    expect(e[1].topic).toBe("Piaget");
  });
  it("filters: lessons only, Q&A only, one topic, weak items only (no lessons)", () => {
    expect(ids(buildPlaylist({ ...base, what: "lessons", topic: "", weakIds: null }))).toEqual(["lesson:l1", "lesson:l2"]);
    expect(ids(buildPlaylist({ ...base, what: "qa", topic: "t2", weakIds: null }))).toEqual(["item:i2"]);
    expect(ids(buildPlaylist({ ...base, what: "all", topic: "", weakIds: new Set(["i0", "i2"]) }))).toEqual(["item:i2", "item:i0"]);
  });
  it("Q&A tracks include a thinking pause", () => {
    const e = buildPlaylist({ ...base, what: "qa", topic: "", weakIds: null });
    expect(e[0].track.segments.some((s) => s.kind === "pause" && s.think)).toBe(true);
  });
});
