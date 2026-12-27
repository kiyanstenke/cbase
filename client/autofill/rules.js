// What the filling of forms in the native browser goes by, as pure rules: whose website a page is, which logins count at a place, where the chip
// stands. autofill.js measures and asks here; client/test/autofill.test.mjs holds `candidatesAt` to the gateway's own choice and `sameWebsite` to
// the backend's.
import { forwardKey, localPortsForScope } from "../forwarding-rules.js";
import { registeredName } from "../import/website.js";
import { isLoopback } from "../vault/entry.js";
import { SCOPE_KINDS } from "../vault/sheet.js";

/** Whose browser it is: its key (browser.js) as `{ kind, id }`, null for anything else. */
export function placeOf(scope) {
  const m = /^(ws|proj):(.+)$/.exec(String(scope ?? ""));
  return m ? { kind: m[1] === "ws" ? "workspace" : "project", id: m[2] } : null;
}
/** The same with what lies around it. `workspaces`: `[{ id, projects: [{ id }] }]`, null while nobody knows them.
 *  → `{ projectId, workspaceId, projects }`, `projects`: the ids of the projects that belong to this place. null: unknown, or gone. */
export function surroundings(scope, workspaces) {
  const at = placeOf(scope), w = at && (workspaces ?? []).find((x) => (at.kind === "workspace" ? x.id === at.id : x.projects.some((p) => p.id === at.id)));
  if (!w) return null;
  return at.kind === "workspace" ? { projectId: null, workspaceId: w.id, projects: w.projects.map((p) => p.id) } : { projectId: at.id, workspaceId: w.id, projects: [at.id] };
}

/** The logins that answer at `origin`, by the gateway's rule (server/gateway/vault-grants.js candidatesFor): project before workspace before
 *  everywhere; several of the nearest kind are left to the person. `code`: a one-time code is asked for. */
export function candidatesAt(entries, { origin, projectId, workspaceId, code = false }) {
  const fits = entries.filter((e) => e.sites.includes(origin) && (code ? e.hasTotp : e.hasPassword)), ids = { project: projectId, workspace: workspaceId, all: "" };
  for (const kind of SCOPE_KINDS) {
    const level = ids[kind] === null ? [] : fits.filter((e) => e.scopes.some((s) => s.kind === kind && s.id === ids[kind]));
    if (level.length) return level;
  }
  return [];
}

const LOCAL_NAME = /^(localhost|127\.0\.0\.1)$/;
/** What a page has to be for a login: over https, or on this Mac behind a tunnel of cbase that leads into a project of this place, at the same number as
 *  there. Whatever else listens here is a program nobody knows, and the login of a website at `http://localhost:3000` is one of the project.
 *  → `{ ok, port }`: `port` is set for this Mac, and then the caller asks whether somebody else listens beside the tunnel. */
export function trusted(origin, scope, around, forwards) {
  const no = { ok: false, port: null };
  let u;
  try { u = new URL(origin); } catch { return no; }
  if (u.origin !== origin || u.hostname.endsWith(".")) return no;
  if (!isLoopback(u.hostname)) return { ok: u.protocol === "https:", port: null };
  if (!LOCAL_NAME.test(u.hostname) || u.protocol !== "http:" || !around) return no;
  const port = Number(u.port || 80), projectOf = (instance) => (typeof instance === "string" ? instance.slice(0, instance.lastIndexOf("/")) : null);
  const ours = [...forwards].filter((f) => f.localPort === f.port && around.projects.includes(projectOf(f.instance)));
  return localPortsForScope(ours, scope, null).has(port) ? { ok: true, port } : no;
}

/** The program behind the tunnel that serves `origin` on this Mac now, as the key of the tunnel; null for every other website, and where none does. A document stays when the port changes hands, so
 *  autofill.js notes this with each one that loads and compares it before anything goes in. */
export function tunnelAt(origin, forwards) {
  let u;
  try { u = new URL(origin); } catch { return null; }
  const f = isLoopback(u.hostname) ? [...forwards].find((x) => x.localPort === Number(u.port || 80)) : null;
  return f ? forwardKey(f.instance, f.port) : null;
}

/** One website, as the backend says it (server/backend/electron/server/vault/site.js). */
export function sameWebsite(a, b) {
  if (a === b) return true;
  let x, y;
  try { [x, y] = [new URL(a), new URL(b)]; } catch { return false; }
  const name = registeredName(x.hostname);
  return x.protocol === y.protocol && name !== null && !isLoopback(x.hostname) && name === registeredName(y.hostname);
}
/** Where a form goes, as far as a login may go there: to its own website and never into an address. `sends`: `{ method, action }` of the detector for the button and for the
 *  form itself, null for fields without one. */
export const staysHere = (origin, sends) => sends.every((s) => {
  if (s === null) return true;
  let to;
  try { to = new URL(s.action); } catch { return false; }
  return s.method !== "get" && sameWebsite(origin, to.origin);
});

const GAP = 4;
/** Where the chip stands, in the window: below its field, above it where there is no room, inside the page in any case. `field`: the rectangle in the page's own pixels, null for
 *  what belongs to none and stands at the upper right; `area`: the page in the window. null: the field is out of sight. */
export function chipBounds(field, zoom, area, { width, height }) {
  if (!field) { const w = Math.min(width, area.width), h = Math.min(height, area.height); return { x: area.x + Math.max(0, area.width - w - 3 * GAP), y: area.y + Math.min(3 * GAP, area.height - h), width: w, height: h }; }
  const f = { left: field.x * zoom, top: field.y * zoom, right: (field.x + field.w) * zoom, bottom: (field.y + field.h) * zoom };
  if (f.right <= 0 || f.bottom <= 0 || f.left >= area.width || f.top >= area.height) return null;
  const w = Math.min(width, area.width), h = Math.min(height, area.height);
  const below = f.bottom + GAP, y = below + h <= area.height ? below : f.top - GAP - h;
  const inside = (v, most) => Math.round(Math.max(0, Math.min(v, most)));
  return { x: area.x + inside(f.left, area.width - w), y: area.y + inside(y, area.height - h), width: w, height: h };
}
