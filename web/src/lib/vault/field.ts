// What a person at the streamed browser is offered beside the picture: a login for the field they stepped into, a password for a website that does not know one yet, "Save this login?", and what
// stands there while the browser is locked. Pure: the events of the stream (server/backend/electron/server/vault/wire.js VIEWER_EVENTS) in one form, what the vault has for them, and where the
// chip stands. Drawn by components/vault/BrowserLogins.tsx. Guard: web/test/browser-field.test.mjs.
import type { Display } from "../browser-display.js";
import { LIMITS } from "./contract.js";
import { candidatesAt } from "./place.js";
import type { VaultView } from "./vault.js";

export type Rect = { x: number; y: number; w: number; h: number };
/** Whose browser it is: where a login is looked for first, and where a new one is allowed. */
export type Around = { workspaceId: string | null; projectId: string | null };
/** `requestId`: an agent waits for this very sign-in, and taking the offer answers it. `topOrigin`: of the page, where the form stands in a frame. */
export type FieldSeen = Around & { id: string; kind: "login" | "code" | "new"; origin: string; topOrigin: string; rect: Rect; requestId: string | null };
export type OfferSeen = Around & { id: string; kind: "login" | "new"; origin: string; username: string };
/** State `code`: the website asks for a one-time code now, for the same request. `code`: it has asked for one. */
export type LoginSeen = { requestId: string; state: "filling" | "code"; code: boolean };
/** What came of a sign-in begun here. `code`: the last that was sent was a code. */
export type Ended = { requestId: string; status: string | null; code: boolean };
/** An agent has begun to work here, and a password was taken out of the page. */
export type Cleared = { readonly by: "agent" };
/** `ended` and `cleared` are one object for each time it happened: what a person has read is that one, not the next. `coded`: the request that has asked for a code; it outlives a connection. */
export type Beside = { locked: boolean; field: FieldSeen | null; offer: OfferSeen | null; login: LoginSeen | null; ended: Ended | null; cleared: Cleared | null; coded: string | null };
export const NOTHING_BESIDE: Beside = { locked: false, field: null, offer: null, login: null, ended: null, cleared: null, coded: null };

const text = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const ID = /^[A-Za-z0-9_-]{16,64}$/;
const named = (x: unknown): x is string => typeof x === "string" && ID.test(x);
const nameOrNone = (x: unknown): string | null | undefined => (x === null || x === undefined ? null : text(x, 200) && x ? x : undefined);
const isOrigin = (x: unknown): x is string => { try { const u = new URL(text(x, LIMITS.site) ? x : ""); return /^https?:$/.test(u.protocol) && u.origin === x; } catch { return false; } };
const one = <T extends string>(x: unknown, all: readonly T[]): x is T => all.includes(x as T);
/** null for anything that is not in the agreed form: then nothing is offered. */
function readField(d: Record<string, unknown>): FieldSeen | null {
  const r = (d.rect ?? {}) as Record<string, unknown>, workspaceId = nameOrNone(d.workspaceId), projectId = nameOrNone(d.projectId), requestId = d.requestId ?? null;
  if (!named(d.id) || !one(d.kind, ["login", "code", "new"] as const) || !isOrigin(d.origin) || !isOrigin(d.topOrigin) || workspaceId === undefined || projectId === undefined || (requestId !== null && !named(requestId))) return null;
  if (![r.x, r.y, r.w, r.h].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return { id: d.id, kind: d.kind, origin: d.origin, topOrigin: d.topOrigin, workspaceId, projectId, requestId, rect: { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number } };
}
function readOffer(d: Record<string, unknown>): OfferSeen | null {
  const workspaceId = nameOrNone(d.workspaceId), projectId = nameOrNone(d.projectId);
  if (!named(d.id) || !one(d.kind, ["login", "new"] as const) || !isOrigin(d.origin) || !text(d.username, LIMITS.username) || workspaceId === undefined || projectId === undefined) return null;
  return { id: d.id, kind: d.kind, origin: d.origin, username: d.username, workspaceId, projectId };
}

/** What stands beside the picture after an event; the same object where it says nothing new. A new connection says in `hello` whether the browser is locked, and sends anew what stands. */
export function heard(b: Beside, event: string, d: Record<string, unknown>): Beside {
  switch (event) {
    case "hello": return { ...NOTHING_BESIDE, locked: d.locked === true, ended: b.ended, cleared: b.cleared, coded: b.coded };
    case "locked": return { ...b, locked: d.locked === true };
    // Whoever steps into the next field has read what came of the last one.
    case "field": { const field = readField(d); return field ? { ...b, field, ended: null, cleared: null } : b.field ? { ...b, field: null } : b; }
    case "offer": { const offer = readOffer(d); return offer || b.offer ? { ...b, offer } : b; }
    case "login": {
      if (!named(d.requestId)) return b;
      const code = d.state === "code" || b.coded === d.requestId;
      if (d.state === "filling" || d.state === "code") return { ...b, login: { requestId: d.requestId, state: d.state, code }, ended: null, coded: code ? d.requestId : b.coded };
      // A new connection says it once more.
      if (d.state === "over" && b.ended?.requestId === d.requestId) return { ...b, login: null };
      return d.state === "over" ? { ...b, login: null, ended: { requestId: d.requestId, status: text(d.status, 40) ? d.status : null, code } } : b;
    }
    case "cleared": return { ...b, cleared: { by: "agent" } };
    case "gone": return NOTHING_BESIDE;
    default: return b;
  }
}

/** What this device can do with the vault: the window of the desktop app, a passkey of this address (or the vault is open). Without either nothing is offered. */
export type Means = { app: boolean; passkey: boolean };
/** A vault nobody here has doubts about, and something to open it with. */
function usable({ state }: VaultView, means: Means) {
  return state?.is === "there" && state.judgement !== "other" && state.judgement !== "oldKey" && (means.app || means.passkey) ? state : null;
}
export type Chip = { what: "one"; name: string } | { what: "many" } | { what: "new" };
/** What stands on the chip, or null: there is none. A login goes by the rule of the gateway; a password is suggested only where it can be set aside before it goes in. */
export function chipFor(f: FieldSeen | null, view: VaultView, means: Means): Chip | null {
  const state = f && usable(view, means);
  if (!f || !state) return null;
  if (f.kind === "new") return state.aside ? { what: "new" } : null;
  const all = candidatesAt(state.entries, { ...f, code: f.kind === "code" });
  return all.length > 1 ? { what: "many" } : all.length ? { what: "one", name: all[0].username } : null;
}
/** Whether the person is asked to save. Not without a vault, and not for a website they do not want to be asked about; a server that keeps no such list is asked nothing. */
export function asksToSave(o: OfferSeen | null, view: VaultView, means: Means): boolean {
  const state = o && usable(view, means);
  return !!o && !!state?.never && !state.never.includes(o.origin);
}

const GAP = 4;
/** Where the chip stands in the pane: below its field, above it where there is no room, inside the pane in any case. The field is measured in the window (`display`), the picture is that window
 *  drawn at `picture`, from the upper left (lib/browser-display.ts `toWindow` goes the other way). null: the field lies outside of the picture. */
export function chipAt(rect: Rect, display: Display, picture: { w: number; h: number }, box: { w: number; h: number }, chip: { w: number; h: number }): { left: number; top: number } | null {
  const kx = picture.w / display.w, ky = picture.h / display.h, room = { w: Math.min(picture.w, box.w), h: Math.min(picture.h, box.h) };
  const f = { left: rect.x * kx, top: rect.y * ky, right: (rect.x + rect.w) * kx, bottom: (rect.y + rect.h) * ky };
  if (f.right <= 0 || f.bottom <= 0 || f.left >= room.w || f.top >= room.h) return null;
  const inside = (v: number, most: number) => Math.round(Math.max(0, Math.min(v, most))), below = f.bottom + GAP;
  return { left: inside(f.left, room.w - chip.w), top: inside(below + chip.h <= room.h ? below : f.top - GAP - chip.h, room.h - chip.h) };
}
