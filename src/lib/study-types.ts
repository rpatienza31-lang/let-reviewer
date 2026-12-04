// Shapes passed from server components to client study components.

export type Lang = "en" | "fil";
export type Difficulty = "easy" | "average" | "hard";

export type Topic = { id: string; name: string; sort_order: number };

export type StudyItem = {
  id: string;
  area_id: string;
  topic_id: string | null;
  difficulty: Difficulty;
  lang: Lang;
  question: string;
  choices: string[];
  answer_index: number;
  why_correct: string;
  why_wrong: (string | null)[];
  tip: string;
  is_free_sample: boolean;
};

export type ItemProgress = { item_id: string; last_answer: number | null; correct: boolean; is_weak: boolean };

export type Lesson = {
  id: string;
  area_id: string;
  topic_id: string | null;
  title: string;
  points: string[];
  exam_tip: string | null;
  lang: Lang;
  sort_order: number;
  is_free_sample: boolean;
  /** Optional recorded audio per point (audio v2); played instead of the device voice. */
  audio_urls?: (string | null)[] | null;
};

export type Flashcard = { id: string; area_id: string; topic_id: string | null; front: string; back: string; lang: Lang };

export type AreaCounts = {
  area_id: string;
  items: number;
  free_items: number;
  lessons: number;
  free_lessons: number;
  flashcards: number;
  free_flashcards: number;
};

export const LETTERS = ["A", "B", "C", "D"] as const;
