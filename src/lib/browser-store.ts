"use client";
import { useCallback, useSyncExternalStore } from "react";

// Tiny localStorage-backed state that stays in sync across components and tabs.
// (Milestone 6 moves study data to IndexedDB; small UI preferences stay here.)

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

export function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeStore<T>(key: string, value: T) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: preferences are best-effort
  }
  notify();
}

/** Returns the stored raw JSON string (stable for React) plus a setter. Parse with useMemo in the caller. */
export function useStoredString(key: string): [string | null, (value: unknown) => void] {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
  const set = useCallback((value: unknown) => writeStore(key, value), [key]);
  return [raw, set];
}
