"use client";
// The vault in React: the view, read once when the page comes and again when the window comes back to the front.
import { useEffect, useSyncExternalStore } from "react";
import { vault, type VaultView } from "./vault.js";

const EMPTY: VaultView = { state: null, failure: null, open: false };
export const useVault = (): VaultView => useSyncExternalStore(vault.subscribe, vault.snapshot, () => EMPTY);

/** For the page of the logins: reads, stays open while somebody works on it, and closes the vault when it goes. */
export function useVaultPage(): VaultView {
  const view = useVault();
  useEffect(() => {
    void vault.load();
    const back = () => { if (!document.hidden) void vault.load(); };
    document.addEventListener("visibilitychange", back);
    for (const kind of ["pointerdown", "keydown"]) document.addEventListener(kind, vault.touch, true);
    window.addEventListener("pagehide", vault.lock);
    return () => {
      document.removeEventListener("visibilitychange", back);
      for (const kind of ["pointerdown", "keydown"]) document.removeEventListener(kind, vault.touch, true);
      window.removeEventListener("pagehide", vault.lock);
      vault.lock();
    };
  }, []);
  return view;
}
