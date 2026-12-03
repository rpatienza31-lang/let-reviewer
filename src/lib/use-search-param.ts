"use client";
import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/**
 * Reads a query parameter on the client without a Suspense boundary, so the surrounding
 * markup (e.g. a form the user may already be typing in) is never swapped out.
 * Returns null during server rendering.
 */
export function useSearchParam(name: string): string | null {
  return useSyncExternalStore(
    noopSubscribe,
    () => new URLSearchParams(window.location.search).get(name),
    () => null,
  );
}
