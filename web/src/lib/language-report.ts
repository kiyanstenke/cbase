// WHICH LANGUAGE THE SERVER WRITES IN. Lines of the history, notifications and refusals come from the server, which holds ONE language and one time zone for
// its person. A person has several clients, and they need not agree: what counts is the client that is being used. So this client says its own
//   · at its start, and when its window comes to the front;
//   · at a key or a click, once another client has said something else meanwhile: a window left in front beside a phone gets no focus back.
// Only the person at this client sets it off. What the server tells (`uiLang` in "init", then `ui_lang`) is only remembered: two clients side by side would
// otherwise answer each other for ever. Nothing is sent while the server holds what this client speaks.
// Several windows of ONE client speak one language: what a person chose in another window is taken over at once, and in any case before this one says
// what it speaks. Otherwise it would put its old one back in the moment it comes to the front.
import { subscribeGlobalEvents } from "@/lib/api";
import { deviceZone, followStoredLang, getLang, syncLangToBackend, takeStoredLang } from "@/lib/i18n";

type Held = { lang: string; zone: string };
const heldIn = (v: unknown): Held | null => { const h = (v ?? {}) as Partial<Held>; return typeof h.lang === "string" ? { lang: h.lang, zone: String(h.zone ?? "") } : null; };

/** Starts it; the answer ends it. */
export function reportLanguageInUse(): () => void {
  let held: Held | null = null; // null: this server does not say (or has not yet)
  let refused = ""; // a zone the server does not know: once is enough
  let sending = "";
  const report = () => {
    takeStoredLang();
    const lang = getLang(), zone = deviceZone(), mine = `${lang} ${zone}`;
    if (sending === mine || (held?.lang === lang && (!zone || zone === held.zone || zone === refused))) return;
    sending = mine;
    // Unheard: nobody chose anything here, and the next time it is used it is sent again.
    void syncLangToBackend().then((a) => { if (a.zoneRejected) refused = zone; }, () => {}).finally(() => { sending = ""; });
  };
  const front = () => { if (document.hasFocus()) report(); };
  const input = () => { if (held) report(); };
  const unfollow = followStoredLang();
  const off = subscribeGlobalEvents((e) => { if (e.type === "init") held = heldIn(e.uiLang); else if (e.type === "ui_lang") held = heldIn(e); });
  front();
  window.addEventListener("focus", report);
  document.addEventListener("visibilitychange", front);
  for (const kind of ["pointerdown", "keydown"]) window.addEventListener(kind, input, true);
  return () => {
    off();
    unfollow();
    window.removeEventListener("focus", report);
    document.removeEventListener("visibilitychange", front);
    for (const kind of ["pointerdown", "keydown"]) window.removeEventListener(kind, input, true);
  };
}
