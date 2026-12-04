"use client";
import { useEffect } from "react";

const TICK_MS = 5_000;
const IDLE_MS = 120_000; // no tap/scroll/key for 2 minutes → not counted
const FLUSH_SECONDS = 60;

/** Counts active study time on study screens and reports it about once a minute. */
export function StudyTimer() {
  useEffect(() => {
    let pending = 0;
    let lastActive = Date.now();
    let lastAudio = 0;
    const markActive = (e: Event) => {
      lastActive = Date.now();
      if (e.type === "let:study-active") lastAudio = lastActive;
    };
    // "let:study-active" is sent every 15 s while audio plays (hands-free listening counts too).
    const events = ["pointerdown", "keydown", "scroll", "touchstart", "let:study-active"] as const;
    events.forEach((e) => window.addEventListener(e, markActive, { passive: true }));

    const send = (useBeacon: boolean) => {
      if (pending < 5) return;
      const body = JSON.stringify({ seconds: Math.round(pending) });
      pending = 0;
      if (useBeacon && navigator.sendBeacon) {
        navigator.sendBeacon("/api/study-time", new Blob([body], { type: "application/json" }));
      } else {
        void fetch("/api/study-time", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
      }
    };
    const tick = setInterval(() => {
      if (Date.now() - lastActive < IDLE_MS && (document.visibilityState === "visible" || Date.now() - lastAudio < 20_000)) pending += TICK_MS / 1000;
      if (pending >= FLUSH_SECONDS) send(false);
    }, TICK_MS);
    const onHide = () => document.visibilityState === "hidden" && send(true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", () => send(true));

    return () => {
      clearInterval(tick);
      events.forEach((e) => window.removeEventListener(e, markActive));
      document.removeEventListener("visibilitychange", onHide);
      send(true);
    };
  }, []);
  return null;
}
