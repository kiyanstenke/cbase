"use client";

import { useSyncExternalStore } from "react";

// ── Appearance: the chat's font ──────────────────────────────────────────────────────────────
//
// A device preference like colour scheme, text size and accent: it lives in localStorage, never goes to the server and takes
// effect before the first paint (init script). It applies to the TEXT of the chat (`.cb-chat-text`: history, reports, the
// preview) and the input field (`.cb-chat-font`); code stays monospaced, the rest of the app keeps `--font-sans`. The iOS app
// offers the same three bundled fonts (mobile/CbaseMobile/Kit/ChatTypeface.swift).
//
// Applied as `data-chat-font` on <html>; globals.css maps it to `--font-chat`. The fonts are the unmodified variable files from
// google/fonts (SIL Open Font License 1.1) under web/public/fonts, declared with their own family names ("cbase Inter" …):
// `--font-sans` already names "Inter" first, and a face called "Inter" would switch the WHOLE app. A browser fetches a file only
// once a text uses its face, so the default costs nothing.

export const CHAT_FONT_KEY = "cbase-chat-font";

export type ChatFont = "default" | "inter" | "geist" | "manrope";

/** The choices; `label` and `hint` are English i18n keys. */
export const CHAT_FONTS: { value: ChatFont; label: string; hint: string; family: string }[] = [
  { value: "default", label: "Default", hint: "The app's font.", family: "var(--font-sans)" },
  { value: "inter", label: "Inter", hint: "Made for screens: neutral, very legible, the font of many modern apps.", family: '"cbase Inter", var(--font-sans)' },
  { value: "geist", label: "Geist", hint: "Crisp and technical, with a precise, modern look.", family: '"cbase Geist", var(--font-sans)' },
  { value: "manrope", label: "Manrope", hint: "Modern and slightly rounded, open and friendly.", family: '"cbase Manrope", var(--font-sans)' },
];

const VALID = new Set<string>(CHAT_FONTS.map((f) => f.value));

/** A stored value or `default` for anything else. */
export function normChatFont(input: unknown): ChatFont {
  return typeof input === "string" && VALID.has(input) ? (input as ChatFont) : "default";
}

// Inline script for layout.tsx: sets the attribute BEFORE the first paint. The default sets nothing.
export const CHAT_FONT_INIT_SCRIPT =
  "(function(){try{var v=localStorage.getItem('" + CHAT_FONT_KEY + "');" +
  "if(v==='inter'||v==='geist'||v==='manrope')document.documentElement.setAttribute('data-chat-font',v);}catch(e){}})();";

export function getChatFont(): ChatFont {
  if (typeof localStorage === "undefined") return "default";
  try {
    return normChatFont(localStorage.getItem(CHAT_FONT_KEY));
  } catch {
    return "default";
  }
}

export function applyChatFont(font: ChatFont) {
  if (typeof document === "undefined") return;
  if (font === "default") document.documentElement.removeAttribute("data-chat-font");
  else document.documentElement.setAttribute("data-chat-font", font);
}

const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Store + apply. `default` removes the stored value. */
export function setChatFont(input: unknown) {
  const font = normChatFont(input);
  try {
    if (font === "default") localStorage.removeItem(CHAT_FONT_KEY);
    else localStorage.setItem(CHAT_FONT_KEY, font);
  } catch {
    /* private mode or similar — then only for this session */
  }
  applyChatFont(font);
  listeners.forEach((fn) => fn());
}

/** Reactive choice. The server snapshot is the default (like the prerendered HTML). */
export function useChatFont(): ChatFont {
  return useSyncExternalStore(subscribe, getChatFont, () => "default");
}
