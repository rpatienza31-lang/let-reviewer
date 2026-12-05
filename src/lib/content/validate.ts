// Item validation rules (spec §7.3). The database enforces the same rules with
// constraints and a trigger; this copy gives editors and the importer clear messages first.

export type ItemForValidation = {
  ref?: string; // anything that helps a human find the item (legacy id, row number…)
  area_id: string;
  question: string;
  choices: (string | null | undefined)[];
  answer_index: number;
  why_correct: string | null | undefined;
  why_wrong: (string | null | undefined)[];
  tip: string | null | undefined;
  difficulty?: string | null; // checked when present (the DB enum: easy, average, hard)
};

export const DIFFICULTIES = ["easy", "average", "hard"] as const;

export type ValidationIssue = { ref: string; field: string; message: string };

const LETTERS = ["A", "B", "C", "D"] as const;

const blank = (s: string | null | undefined) => s == null || s.trim().length === 0;

/** Normalised question text used for duplicate detection (matches the DB unique index). */
export function normalizeQuestion(q: string): string {
  return q.trim().replace(/\s+/g, " ").toLowerCase();
}

export function validateItem(item: ItemForValidation): ValidationIssue[] {
  const ref = item.ref ?? item.question?.slice(0, 40) ?? "(item)";
  const issues: ValidationIssue[] = [];
  const add = (field: string, message: string) => issues.push({ ref, field, message });

  if (blank(item.area_id)) add("area_id", "Area is required.");
  if (blank(item.question)) add("question", "Question is required.");

  if (!Array.isArray(item.choices) || item.choices.length !== 4) {
    add("choices", `Must have exactly 4 choices (found ${Array.isArray(item.choices) ? item.choices.length : 0}).`);
  } else {
    item.choices.forEach((c, i) => {
      if (blank(c)) add("choices", `Choice ${LETTERS[i]} is empty.`);
    });
  }

  const answerOk = Number.isInteger(item.answer_index) && item.answer_index >= 0 && item.answer_index <= 3;
  if (!answerOk) add("answer_index", `Answer must be 0–3 (A–D); got ${String(item.answer_index)}.`);

  if (blank(item.why_correct)) add("why_correct", "Explanation of why the answer is right is required.");
  if (blank(item.tip)) add("tip", "Tip is required.");
  if (item.difficulty != null && !(DIFFICULTIES as readonly string[]).includes(item.difficulty)) {
    add("difficulty", `Difficulty must be easy, average or hard; got "${item.difficulty}".`);
  }

  if (!Array.isArray(item.why_wrong) || item.why_wrong.length !== 4) {
    add("why_wrong", `Must have 4 entries, one per choice (found ${Array.isArray(item.why_wrong) ? item.why_wrong.length : 0}).`);
  } else if (answerOk) {
    item.why_wrong.forEach((w, i) => {
      if (i === item.answer_index) {
        if (w != null) add("why_wrong", `Must be empty for the correct answer (${LETTERS[i]}).`);
      } else if (blank(w)) {
        add("why_wrong", `Missing explanation of why ${LETTERS[i]} is wrong.`);
      }
    });
  }

  return issues;
}

/** Validates a batch, adding duplicate-question checks within each area. */
export function validateItems(items: ItemForValidation[]): ValidationIssue[] {
  const issues = items.flatMap(validateItem);
  const seen = new Map<string, string>();
  for (const item of items) {
    if (blank(item.question)) continue;
    const key = `${item.area_id}\u0000${normalizeQuestion(item.question)}`;
    const ref = item.ref ?? item.question.slice(0, 40);
    const first = seen.get(key);
    if (first) {
      issues.push({ ref, field: "question", message: `Duplicate question in ${item.area_id} (same as ${first}).` });
    } else {
      seen.set(key, ref);
    }
  }
  return issues;
}

export function formatIssues(issues: ValidationIssue[]): string {
  return issues.map((i) => `  ${i.ref} · ${i.field}: ${i.message}`).join("\n");
}
