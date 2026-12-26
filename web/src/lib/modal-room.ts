// What a sheet over the page takes for itself. There is ONE stack of open sheets, kept here, and one of them has the page: the top one and
// what was opened from it (a menu, a tooltip, the hosts marked `data-over-modal`). Everything else on the body is `inert` — no click, no
// Tab, no script puts the focus there — whether it stood there before, was mounted in the same moment or arrives later. The focus goes into
// the sheet, stays in it, and goes back to where it came from. Without that a page that redraws itself behind a password sheet takes the
// focus, and the next letters of the password stand in a message or a shell.
//
// WHICH SHEET OPENS WHEN. A person who presses something in the top sheet gets the next one at once, and so does a sheet that belongs to the
// top one (`RoomContext`: it is drawn inside it). Every other sheet opens by itself — an answer of a server, a timer, a sign-in — and nobody
// expects it under their hands: it waits, not drawn at all, until the open ones are closed, in the order they came. It never lies over or
// under one that is in use.
//
// WHAT THE APP DID NOT MAKE is left alone: an element of its own kind on the body (`my-menu`) is how a browser extension draws the list of a
// password manager over the field that has the focus. The app has none there but the one of its router.
//
// Used by the kit's `Modal`, the settings, the workflow sheet, the questions (Prompts.tsx), the artifact window and the lightboxes. A field
// that takes the focus UNASKED (because it has just appeared, or a connection stands) does it with `takeFocus`: refused while a sheet is
// open, it gets the focus when the last one closes without a place to go back to. Guard: web/test/modal-room.test.mjs.
import { createContext, useCallback, useContext, useLayoutEffect, useState, type KeyboardEvent, type RefObject } from "react";

export type Room = {
  /** The sheet this one is drawn in. */
  readonly from: Room | null;
  open: boolean;
  root: HTMLElement | null;
  panel: HTMLElement | null;
  /** Where the focus goes afterwards, the first that is still there. */
  back: HTMLElement[];
  /** What had the focus in it last. */
  last: HTMLElement | null;
};
type Waiting = { room: Room; show: () => void };

/** The sheet around a component; null on the page. */
export const RoomContext = createContext<Room | null>(null);

const rooms: Room[] = [];
const waiting: Waiting[] = [];
export const isTopRoom = (room: Room): boolean => rooms.at(-1) === room;

// ── Who is behind ──
/** Which sheet was on top when a node came to the body: a menu belongs to that one. */
const born = new WeakMap<Element, Room | null>();
/** What is `inert` because of us. */
const ours = new WeakSet<Element>();
const SILENT = new Set(["SCRIPT", "STYLE", "LINK", "TEMPLATE"]);
/** A menu, a list, a tooltip on the body: the sheet itself or a bare wrapper around it (CbKit `popSurface`). */
const isPopup = (x: Element): boolean => x.matches(".cb-pop") || !!x.firstElementChild?.matches(".cb-pop");
const isForeign = (x: Element): boolean => x.tagName.includes("-") && x.tagName !== "NEXT-ROUTE-ANNOUNCER";
const onBody = (el: Element): Element | null => { let x: Element | null = el; while (x && x.parentElement !== document.body) x = x.parentElement; return x; };
const reaches = (x: Element, top: Room): boolean => (!!top.root && x.contains(top.root)) || x.hasAttribute("data-over-modal") || isForeign(x) || (isPopup(x) && born.get(x) === top);
const inside = (el: Element, top: Room): boolean => { if (top.root?.contains(el)) return true; const x = onBody(el); return !!x && x !== onBody(top.root ?? document.body) && reaches(x, top); };

let watcher: MutationObserver | null = null;
/** Notes for everything new on the body under which sheet it came. */
const note = (records: MutationRecord[]): void => { for (const r of records) for (const x of r.addedNodes) if (x instanceof Element) born.set(x, rooms.at(-1) ?? null); };
const height = (el: Element): number => Number(getComputedStyle(el).zIndex) || 0;
function settle(): void {
  const top = rooms.at(-1);
  // A later sheet lies on top, whatever layer it was written for.
  let below: HTMLElement | null = null;
  for (const { root } of rooms) {
    if (!root) continue;
    if (below) {
      const under = height(below), mine = height(root);
      if (mine < under || (mine === under && !(below.compareDocumentPosition(root) & Node.DOCUMENT_POSITION_FOLLOWING))) root.style.zIndex = String(under + 1);
    }
    below = root;
  }
  for (const x of document.body.children) {
    if (SILENT.has(x.tagName)) continue;
    if (!top || reaches(x, top)) { if (ours.delete(x)) x.removeAttribute("inert"); } else if (!x.hasAttribute("inert")) { ours.add(x); x.setAttribute("inert", ""); }
  }
}

// ── Whose wish it was ──
/** The sheet in which something was pressed that is being answered right now. Letters are none: whoever types asks for nothing. */
let press: Room | null = null;
const PRESSES = ["pointerdown", "mousedown", "click", "dblclick", "contextmenu", "submit", "change", "drop", "keydown"] as const;
function pressed(e: Event): void {
  if (e.type === "keydown") { const k = e as globalThis.KeyboardEvent; if (k.key.length === 1 && k.key !== " " && !k.metaKey && !k.ctrlKey) return; }
  const top = rooms.at(-1);
  if (!top) { refused = null; return; }
  if (watcher) note(watcher.takeRecords());
  // A key while nothing has the focus (the button that had it is gone, or cannot be pressed right now) arrives at the body: everything but the
  // top sheet is out of reach, so it can only be meant for that one.
  const nowhere = e.type === "keydown" && (e.target === document.body || e.target === document.documentElement);
  press = nowhere || (e.target instanceof Element && inside(e.target, top)) ? top : null;
  setTimeout(() => { press = null; }, 0); // React draws the answer before the next task
}
const within = (room: Room, outer: Room): boolean => { for (let r = room.from; r; r = r.from) if (r === outer) return true; return false; };
function mayOpen(room: Room, asked = true): boolean {
  const top = rooms.at(-1);
  if (!top) return true;
  let from = room.from;
  while (from && !from.open) from = from.from;
  return from === top || within(top, room) || (asked && press === top);
}

// ── The focus ──
/** A menu's sheet is gone by the time what it opened closes: the focus goes to its button then. */
const buttons = new WeakMap<Element, HTMLElement>();
export const menuOf = (sheet: Element, button: HTMLElement): void => { buttons.set(sheet, button); };

const REACHABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, video[controls], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
const reachable = (box: Element): HTMLElement[] => [...box.querySelectorAll<HTMLElement>(REACHABLE)].filter((el) => el.tabIndex >= 0 && !el.closest("[inert], [hidden]") && el.checkVisibility?.() !== false);
const usable = (el: HTMLElement | null | undefined): el is HTMLElement => !!el && el.isConnected && !el.closest("[inert]");

/** Where the focus stands, and where to go if that is gone by then: the button of its menu, or what the sheet around it came from. */
function wayBack(): HTMLElement[] {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || at === document.body) return [];
  const menu = at.closest("[data-kit-pop]"), button = menu && buttons.get(menu);
  return [at, ...(button ? [button] : []), ...(rooms.find((r) => r.root?.contains(at))?.back ?? [])];
}
const hold = (top: Room): void => { (usable(top.last) ? top.last : top.panel)?.focus({ preventScroll: true }); };
/** `inert` keeps the focus out by itself; a node that has only just come to the body is not marked yet. */
function focused(e: FocusEvent): void {
  const top = rooms.at(-1), el = e.target;
  if (!top?.root || !(el instanceof HTMLElement)) return;
  if (watcher) note(watcher.takeRecords());
  if (inside(el, top)) { if (top.root.contains(el)) top.last = el; return; }
  // A field of a sheet that is just being drawn: whether it opens is decided in a moment (`useModalRoom`).
  const modal = el.closest('[aria-modal="true"]');
  if (modal && !rooms.some((r) => r.root && (r.root.contains(modal) || modal.contains(r.root)))) return;
  settle();
  hold(top);
}

type Refused = { el: HTMLElement; go: () => void };
let refused: Refused | null = null;
const FIELD = 'input, textarea, select, [contenteditable="true"]';
/** For everything that takes the focus UNASKED. Refused while a sheet is open that it does not stand in; `yields`: also while somebody is
 *  typing in another field. → whether it has the focus now. */
export function takeFocus<E extends HTMLElement>(el: E | null | undefined, { yields = false, go = () => el?.focus({ preventScroll: true }) }: { yields?: boolean; go?: () => void } = {}): el is E {
  if (!el) return false;
  listen();
  const top = rooms.at(-1), at = document.activeElement;
  if (top && !inside(el, top)) { refused = { el, go }; return false; }
  if (yields && at && at !== el && at.closest(FIELD)) return false;
  // A sheet that is drawn in the same moment takes it away again: until something is pressed the wish stands.
  if (!top) refused = { el, go };
  go();
  return true;
}

// ── In and out ──
function listen(): void {
  if (watcher) return;
  watcher = new MutationObserver((records) => { note(records); settle(); });
  for (const kind of PRESSES) window.addEventListener(kind, pressed, true);
}
function enter(room: Room): void {
  listen();
  note(watcher!.takeRecords());
  if (!rooms.length) { watcher!.observe(document.body, { childList: true }); document.addEventListener("focusin", focused, true); }
  room.open = true;
  // A sheet that is mounted together with one drawn in it comes second, and lies under it.
  const inner = rooms.findIndex((r) => within(r, room));
  rooms.splice(inner < 0 ? rooms.length : inner, 0, room);
}
function settleIn(room: Room, root: HTMLElement, panel: HTMLElement | null): void {
  room.root = root; room.panel = panel;
  settle();
  if (!isTopRoom(room)) return;
  const at = document.activeElement;
  if (at instanceof HTMLElement && root.contains(at)) room.last = at; else panel?.focus({ preventScroll: true });
}
function leave(room: Room): void {
  const w = waiting.findIndex((x) => x.room === room);
  if (w >= 0) waiting.splice(w, 1);
  if (!room.open) return;
  const wasTop = isTopRoom(room), { root } = room;
  room.open = false;
  rooms.splice(rooms.indexOf(room), 1);
  if (press === room) press = rooms.at(-1) ?? null; // what follows from the press belongs to the sheet below
  if (watcher) note(watcher.takeRecords());
  settle();
  const top = rooms.at(-1), at = document.activeElement;
  if (!top) { watcher?.disconnect(); document.removeEventListener("focusin", focused, true); }
  // Somewhere else by now (a toast, the next sheet): the person put it there.
  if (wasTop && (!at || at === document.body || root?.contains(at))) {
    const to = room.back.find((el) => usable(el) && !root?.contains(el));
    if (to) to.focus({ preventScroll: true }); else if (top) hold(top); else if (refused && usable(refused.el)) refused.go();
  }
  if (!top) refused = null;
  // After this turn: a sheet that takes the place of the one that closes comes first.
  if (waiting.length) queueMicrotask(next);
}
function next(): void {
  const w = waiting.find((x) => mayOpen(x.room, false));
  if (!w) return;
  waiting.splice(waiting.indexOf(w), 1);
  w.room.back = wayBack();
  enter(w.room);
  w.show();
}

/** `root`: the sheet's node on the body. `panel`: what takes the focus if no field in it does. `active` false: not a sheet right now.
 *  `from`: the sheet it belongs to, if that is not the one it is drawn in (a question asked from there).
 *  → `shown` false = it waits, nothing of it is drawn; `room` goes to `RoomContext` around the content, `onKeyDown` to the root. */
export function useModalRoom(root: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>, { active = true, from }: { active?: boolean; from?: Room | null } = {}): { shown: boolean; room: Room; onKeyDown: (e: KeyboardEvent) => void } {
  const around = useContext(RoomContext);
  // The way back is read while the sheet is drawn for the first time: once it stands, a field in it has the focus already.
  const [room] = useState<Room>(() => ({ from: from === undefined ? around : from, open: false, root: null, panel: null, last: null, back: typeof document === "undefined" ? [] : wayBack() }));
  const [shown, setShown] = useState(() => typeof document !== "undefined" && mayOpen(room));
  useLayoutEffect(() => {
    if (!active) return;
    if (mayOpen(room)) { enter(room); setShown(true); } else {
      waiting.push({ room, show: () => setShown(true) });
      setShown(false);
      const top = rooms.at(-1), at = document.activeElement;
      if (top && at && !inside(at, top)) hold(top);
    }
    return () => leave(room);
  }, [active, room]);
  useLayoutEffect(() => { if (active && shown && room.open && root.current) settleIn(room, root.current, panel.current); }, [active, shown, room, root, panel]);
  const onKeyDown = useCallback((e: KeyboardEvent) => {
    const box = panel.current;
    // Events of a menu or sheet opened from here arrive too (React passes them on along the components): not ours.
    if (e.key !== "Tab" || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !box?.contains(e.target as Node)) return;
    const all = reachable(box), at = document.activeElement, edge = e.shiftKey ? all[0] : all.at(-1);
    if (all.length && at !== edge && at !== box) return;
    if (at === box && !e.shiftKey && all.length) return; // from the sheet itself Tab goes to the first field by itself
    e.preventDefault();
    (e.shiftKey ? all.at(-1) : all[0])?.focus();
  }, [panel]);
  return { shown, room, onKeyDown };
}
