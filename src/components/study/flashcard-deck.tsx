"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useStoredString } from "@/lib/browser-store";
import type { Flashcard } from "@/lib/study-types";
import { ReadAloudButton } from "@/components/audio/read-aloud";
import { cardTrack } from "@/lib/audio/script";

/** Flashcards: tap to flip, shuffle, mark "I know this" (remembered on this device). */
export function FlashcardDeck({ cards, storageKey }: { cards: Flashcard[]; storageKey: string }) {
  const [rawKnown, setKnown] = useStoredString(storageKey);
  const known = useMemo(() => {
    try {
      return new Set<string>(rawKnown ? JSON.parse(rawKnown) : []);
    } catch {
      return new Set<string>();
    }
  }, [rawKnown]);

  const [order, setOrder] = useState<string[] | null>(null);
  const [hideKnown, setHideKnown] = useState(false);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const deck = useMemo(() => {
    const pos = order ? new Map(order.map((id, n) => [id, n])) : null;
    const list = hideKnown ? cards.filter((c) => !known.has(c.id)) : cards;
    return pos ? [...list].sort((a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0)) : list;
  }, [cards, order, hideKnown, known]);

  const i = Math.min(index, Math.max(deck.length - 1, 0));
  const card = deck[i];

  const move = (delta: number) => {
    setFlipped(false);
    setIndex(Math.min(Math.max(i + delta, 0), Math.max(deck.length - 1, 0)));
  };
  const toggleKnown = () => {
    if (!card) return;
    const next = new Set(known);
    if (next.has(card.id)) next.delete(card.id);
    else next.add(card.id);
    setKnown([...next]);
    if (!next.has(card.id) || !hideKnown) move(1);
    else setFlipped(false); // card leaves the deck; the next one slides into this position
  };

  const keys = useRef({ move, flip: () => setFlipped((f) => !f) });
  useEffect(() => {
    keys.current = { move, flip: () => setFlipped((f) => !f) };
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.target as HTMLElement).closest("input, textarea, select, button")) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        keys.current.flip();
      } else if (e.key === "ArrowRight") keys.current.move(1);
      else if (e.key === "ArrowLeft") keys.current.move(-1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          aria-pressed={Boolean(order)}
          onClick={() => {
            setOrder(order ? null : cards.map((c) => c.id).sort(() => Math.random() - 0.5));
            setIndex(0);
            setFlipped(false);
          }}
          className="min-h-11 rounded-xl border border-border bg-surface px-4 text-sm font-medium aria-pressed:border-brand aria-pressed:bg-brand-soft"
        >
          {order ? "Shuffled" : "Shuffle"}
        </button>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={hideKnown}
            onChange={(e) => {
              setHideKnown(e.target.checked);
              setIndex(0);
              setFlipped(false);
            }}
            className="size-5 accent-brand"
          />
          Hide cards I know
        </label>
        <span className="ml-auto text-sm text-muted">{known.size} of {cards.length} known</span>
      </div>

      {!card ? (
        <p className="rounded-2xl border border-border bg-surface p-5 text-center">
          {hideKnown ? "You know every card here. Galing! 🎉" : "No flashcards yet."}
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            aria-label={flipped ? `Meaning: ${card.back}. Tap to show the term.` : `Term: ${card.front}. Tap to show the meaning.`}
            className={`relative flex min-h-64 w-full select-none flex-col items-center justify-center gap-3 rounded-2xl border-2 p-6 text-center shadow-sm transition ${
              flipped ? "border-brand bg-brand-soft" : "border-border bg-surface"
            }`}
          >
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">{flipped ? "Meaning" : "Term"}</span>
            <span lang={card.lang === "fil" ? "fil" : "en"} className={flipped ? "text-lg leading-relaxed" : "text-2xl font-bold"}>
              {flipped ? card.back : card.front}
            </span>
            <span className="absolute bottom-3 text-xs text-muted">Tap to flip</span>
            {known.has(card.id) && <span className="absolute right-3 top-3 rounded-full bg-right/15 px-2 py-0.5 text-xs font-semibold text-right">Known</span>}
          </button>
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted" aria-live="polite">Card {i + 1} of {deck.length}</p>
            <ReadAloudButton key={card.id} build={() => [cardTrack(card)]} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <button type="button" onClick={() => move(-1)} disabled={i === 0} className="min-h-12 rounded-xl border border-border bg-surface font-semibold disabled:opacity-50">
              ← Prev
            </button>
            <button
              type="button"
              onClick={toggleKnown}
              aria-pressed={known.has(card.id)}
              className="min-h-12 rounded-xl border-2 border-right px-2 text-sm font-semibold text-right aria-pressed:bg-right aria-pressed:text-white"
            >
              {known.has(card.id) ? "✓ I know this" : "I know this"}
            </button>
            <button type="button" onClick={() => move(1)} disabled={i >= deck.length - 1} className="min-h-12 rounded-xl bg-brand font-semibold text-brand-ink disabled:opacity-50">
              Next →
            </button>
          </div>
        </>
      )}
    </div>
  );
}
