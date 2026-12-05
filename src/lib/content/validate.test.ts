import { describe, expect, it } from "vitest";
import { normalizeQuestion, validateItem, validateItems, type ItemForValidation } from "./validate";

const good = (over: Partial<ItemForValidation> = {}): ItemForValidation => ({
  ref: "t1",
  area_id: "profed",
  question: "Which stage shows animism?",
  choices: ["Sensorimotor", "Preoperational", "Concrete", "Formal"],
  answer_index: 1,
  why_correct: "Animism is a preoperational marker.",
  why_wrong: ["Too early.", null, "Too late.", "Much too late."],
  tip: "Animism = 2–7 years.",
  ...over,
});

const fields = (item: ItemForValidation) => validateItem(item).map((i) => i.field);

describe("validateItem", () => {
  it("accepts a complete item", () => {
    expect(validateItem(good())).toEqual([]);
  });

  it("accepts only the database's difficulty values", () => {
    expect(fields(good({ difficulty: "hard" }))).toEqual([]);
    expect(fields(good({ difficulty: "difficult" }))).toEqual(["difficulty"]);
  });

  it("requires exactly 4 choices", () => {
    expect(fields(good({ choices: ["a", "b", "c"] }))).toContain("choices");
    expect(fields(good({ choices: ["a", "b", "c", "d", "e"] }))).toContain("choices");
  });

  it("rejects an empty choice", () => {
    const issues = validateItem(good({ choices: ["a", "  ", "c", "d"] }));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/Choice B/);
  });

  it.each([-1, 4, 1.5, NaN])("rejects answer_index %s", (a) => {
    expect(fields(good({ answer_index: a }))).toContain("answer_index");
  });

  it("requires a why_wrong for every wrong choice", () => {
    const issues = validateItem(good({ why_wrong: ["x", null, "", "y"] }));
    expect(issues.map((i) => i.message)).toEqual(["Missing explanation of why C is wrong."]);
  });

  it("requires why_wrong to be null at the answer", () => {
    expect(validateItem(good({ why_wrong: ["x", "should be null", "y", "z"] }))[0].message).toMatch(/correct answer \(B\)/);
  });

  it("requires why_wrong to have 4 entries", () => {
    expect(fields(good({ why_wrong: ["x", null, "y"] }))).toContain("why_wrong");
  });

  it("requires why_correct and tip", () => {
    expect(fields(good({ why_correct: "" }))).toEqual(["why_correct"]);
    expect(fields(good({ tip: null }))).toEqual(["tip"]);
  });
});

describe("validateItems", () => {
  it("flags duplicate questions within an area, ignoring case and spacing", () => {
    const issues = validateItems([good({ ref: "a" }), good({ ref: "b", question: "  which STAGE   shows animism? " })]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ ref: "b", field: "question" });
    expect(issues[0].message).toMatch(/same as a/);
  });

  it("allows the same question in different areas", () => {
    expect(validateItems([good({ ref: "a" }), good({ ref: "b", area_id: "gened" })])).toEqual([]);
  });
});

describe("normalizeQuestion", () => {
  it("collapses whitespace and lowercases", () => {
    expect(normalizeQuestion("  A \n b\tC ")).toBe("a b c");
  });
});
