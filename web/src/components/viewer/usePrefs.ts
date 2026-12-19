"use client";
// The viewer's settings per device (lib/viewer/prefs.ts) as ONE store for the page: the file window, a tab "View" and the code tab's
// preview read and change the same values, and a change in one is seen by the others at once.
import { useCallback, useSyncExternalStore } from "react";
import { DEFAULT_PREFS, readPrefs, writePrefs, type ViewerPrefs } from "@/lib/viewer/prefs";

let current: ViewerPrefs | null = null;
const listeners = new Set<() => void>();

const storage = () => { try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; } };
const snapshot = () => (current ??= readPrefs(storage()));
const serverSnapshot = () => DEFAULT_PREFS;
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function useViewerPrefs(): [ViewerPrefs, (change: Partial<ViewerPrefs>) => void] {
  const prefs = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const set = useCallback((change: Partial<ViewerPrefs>) => {
    current = { ...snapshot(), ...change };
    writePrefs(storage(), current);
    listeners.forEach((fn) => fn());
  }, []);
  return [prefs, set];
}
