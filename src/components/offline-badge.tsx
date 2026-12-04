"use client";
import { useSyncExternalStore } from "react";

function subscribe(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function useOnline() {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

export function OfflineBadge() {
  const online = useOnline();
  if (online) return null;
  return (
    <span role="status" className="rounded-full bg-sun px-3 py-1 text-xs font-semibold text-[#121a33]">
      Offline
    </span>
  );
}
