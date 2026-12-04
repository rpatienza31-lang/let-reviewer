import { describe, expect, it } from "vitest";
import { detectLang, mapSeedFile, matchLessonTopic, type SeedFile } from "./seed-format";

const file: SeedFile = {
  area: "gened",
  lessons: [
    { id: "L1", t: "The 1987 Constitution: quick facts", pts: ["Point one.", "Point two.", "Exam tip: Remember six years."] },
    { id: "L2", t: "Something unrelated", pts: ["Only point."] },
  ],
  cards: [
    ["Front A", "Back A"],
    ["Front A", "Duplicate"],
    ["Bad card"] as unknown as [string, string],
  ],
  items: [
    { id: "ge001", t: "Constitution", q: "Q1?", c: ["a", "b", "c", "d"], a: 0, r: "r", w: [null, "w", "w", "w"], tip: "t" },
    { id: "ge002", t: "Panitikan", q: "Q2?", c: ["a", "b", "c", "d"], a: 2, r: "r", w: ["w", "w", null, "w"], tip: "t" },
  ],
};

describe("mapSeedFile", () => {
  const m = mapSeedFile(file);

  it("maps t → topic, r → why_correct, w → why_wrong, and publishes", () => {
    expect(m.items[0]).toMatchObject({
      legacy_id: "ge001",
      area_id: "gened",
      topic: "Constitution",
      why_correct: "r",
      why_wrong: [null, "w", "w", "w"],
      answer_index: 0,
      status: "published",
    });
    expect(m.topics).toEqual(["Constitution", "Panitikan"]);
  });

  it("marks Filipino-subject items as fil", () => {
    expect(m.items.map((i) => i.lang)).toEqual(["en", "fil"]);
  });

  it("splits the closing exam tip off lesson points and matches a topic", () => {
    expect(m.lessons[0]).toMatchObject({ topic: "Constitution", points: ["Point one.", "Point two."], exam_tip: "Remember six years." });
    expect(m.lessons[1]).toMatchObject({ topic: null, exam_tip: null, points: ["Only point."] });
  });

  it("keeps valid cards once and warns about the rest", () => {
    expect(m.cards.map((c) => c.front)).toEqual(["Front A"]);
    expect(m.warnings.some((w) => w.includes("twice"))).toBe(true);
    expect(m.warnings.some((w) => w.includes("Card #3"))).toBe(true);
    expect(m.warnings.some((w) => w.includes("L2") && w.includes("no topic"))).toBe(true);
  });

  it("uses the override area when given", () => {
    expect(mapSeedFile({ ...file, area: "" }, "major-filipino").items.every((i) => i.lang === "fil")).toBe(true);
  });
});

describe("matchLessonTopic", () => {
  it("prefers the longest topic found in the title", () => {
    expect(matchLessonTopic("Item analysis and basic statistics", ["Statistics", "Item analysis"])).toBe("Item analysis");
  });
  it("tolerates plural endings", () => {
    expect(matchLessonTopic("Philosophies of education", ["Philosophy"])).toBe("Philosophy");
  });
});

describe("detectLang", () => {
  it("honours an explicit language", () => {
    expect(detectLang("gened", "Filipino", "en")).toBe("en");
  });
});

describe("free sample: first N per area", () => {
  const file = {
    area: "major-test",
    items: Array.from({ length: 4 }, (_, i) => ({ id: `t00${i + 1}`, t: "Topic", q: `Question ${i + 1}?`, c: ["a", "b", "c", "d"], a: 0, r: "r", w: [null, "w", "w", "w"] })),
    lessons: [1, 2, 3].map((n) => ({ id: `L-t${n}`, t: `Topic ${n}`, pts: ["p", "Exam tip: x"] })),
  };
  it("marks the first N items and lessons, plus listed ids", () => {
    const m = mapSeedFile(file as never, undefined, { firstPerArea: { items: 2, lessons: 1 }, items: ["t004"] });
    expect(m.items.filter((i) => i.is_free_sample).map((i) => i.legacy_id)).toEqual(["t001", "t002", "t004"]);
    expect(m.lessons.filter((l) => l.is_free_sample).map((l) => l.legacy_id)).toEqual(["L-t1"]);
  });
  it("frees nothing without a rule", () => {
    expect(mapSeedFile(file as never).items.some((i) => i.is_free_sample)).toBe(false);
  });
});
