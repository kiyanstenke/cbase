// The work of the tests of the imported websites: the container's routes by the contract, and every promise as a function that takes a sabotage (`replace`). Used by imported-sites.test.mjs, where the
// numbers are said, and by imported-sites-sabotages.test.mjs.
import assert from "node:assert/strict";
import { MORE, PLACE, world } from "./vault-place-works.mjs";
import { PW, vaultUi, withGateway } from "./vault-ui.mjs";

const AT = Date.UTC(2026, 11, 24, 12);
const row = (site, more = {}) => ({ site, browser: "chrome", profile: "Default", profileLabel: "Work", device: "Studio", cookies: 3, storage: 1, at: AT, ...more });
export const LIST = /^\/api\/logins\/imports(\?.*)?$/;
/** The container: `rows` per "kind:id", `answer` instead of the list. */
function container(b, rows) {
  const c = { rows, answer: null, removed: [], waits: 0 };
  b.on("GET", LIST, (m) => { const q = new URLSearchParams(m[1]); const key = `${q.get("scope")}:${q.get("id")}`; return c.answer?.(key) ?? { imports: c.rows[key] ?? [], over: c.over ?? 0 }; });
  b.on("DELETE", LIST, (_m, body) => { c.removed.push(body); const key = `${body.scope.kind}:${body.scope.id}`; c.rows[key] = (c.rows[key] ?? []).filter((r) => r.site !== body.site); return { ok: true, live: 0, waits: c.waits }; });
  return c;
}
const section = (b) => b.doc.querySelector("[data-imported-sites]");
export const sites = (b) => [...b.doc.querySelectorAll("[data-imported-site]")].map((r) => r.dataset.importedSite);
/** The page of a place, drawn anew over this container. */
export const page = (work, options = {}) => world(async (w) => {
  const c = container(w.b, { "project:p1": [row("example.com"), row("example.net", { browser: "other", profileLabel: "", device: 7, at: null })], "workspace:w1": [row("example.org")] });
  await options.before?.(w, c);
  await w.away();
  w.show();
  await work({ ...w, c });
}, options);

const text = (b) => section(b)?.textContent ?? "";

export const listed = (o) => page(async ({ b, show }) => {
  await b.until(() => sites(b).length === 2, "the rows");
  const [first, second] = [...b.doc.querySelectorAll("[data-imported-site]")].map((r) => r.textContent);
  for (const x of ["example.com", "Chrome, Work", "Studio", "2026"]) assert.ok(first.includes(x), `${x}: ${first}`);
  assert.ok(second.includes("other") && !/7|1970|–/.test(second), second);
  show("workspace");
  await b.until(() => sites(b).join() === "example.org", "the list of the workspace");
}, o);

export const noVault = ({ replace } = {}) => withGateway(async (gw) => {
  gw.users.createUser({ username: "ada", password: PW });
  await gw.start();
  const v = await vaultUi({ gw, more: MORE, replace }), { b } = v;
  try {
    assert.equal((await v.pass("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
    container(b, { "project:p1": [row("example.com")] });
    b.render(b.h(b.M.GatewayGate, null, b.h(b.M.PlaceLogins, { place: PLACE.project, name: "front" })));
    await v.see("No vault yet");
    await b.until(() => sites(b).length === 1, "the list without a vault");
  } finally { await v.end(); await gw.end(); }
});

export const unread = (o) => page(async ({ b, v, c }) => {
  await v.see("The imported websites could not be read.");
  assert.ok(!text(b).includes("None yet"), text(b));
  c.answer = null;
  await v.press("[data-imports-again]");
  await b.until(() => sites(b).length === 2, "the list, once it can be read");
  assert.ok(!text(b).includes("could not be read"));
}, { ...o, before: (_w, c) => { c.answer = () => ({ status: 503, json: { code: "STOCK", error: "closed" } }); } });
export const noList = (o) => page(async ({ b, v }) => { await v.see("The imported websites could not be read."); assert.ok(!text(b).includes("None yet")); }, { ...o, before: (_w, c) => { c.answer = () => ({}); } });
export const older = (o) => page(async ({ b, row: login }) => {
  await b.until(() => login("00000000-0000-4000-8000-000000000011"), "the logins");
  await b.settle();
  assert.ok(!section(b), text(b));
}, { ...o, before: (_w, c) => { c.answer = () => ({ status: 404, json: { error: "not found" } }); } });

export const removes = (o) => page(async ({ b, v, c, closed }) => {
  await b.until(() => sites(b).length === 2, "the rows");
  const told = [];
  b.w.cbaseShell = { vault: { open: async () => {}, pages: [], importsChanged: (...a) => { told.push(a); } } };
  c.waits = 1;
  await v.press("Remove", b.doc.querySelector('[data-imported-site="example.com"]'));
  const sheet = await b.until(() => b.doc.querySelector('[role="dialog"]'), "the question");
  assert.ok(sheet.textContent.includes("To be safe, also sign out on example.com itself."), sheet.textContent);
  assert.deepEqual(c.removed, []);
  await v.submit();
  await closed();
  await b.until(() => sites(b).join() === "example.net", "the list without it");
  assert.deepEqual([c.removed, told], [[{ scope: { kind: "project", id: "p1" }, site: "example.com" }], [[]]]);
  assert.ok(text(b).includes("example.com goes as soon as it is done"));
}, o);

export const inApp = (o) => page(async ({ b, v, c }) => {
  const { opened } = b.w.cbaseShell.vault;
  await v.press("[data-import-open]");
  c.rows["project:p1"].push(row("new.example.org"));
  b.w.cbaseShell.vault.close();
  await b.until(() => sites(b).length === 3, "the list once the window is closed");
  await v.press("Refresh", b.doc.querySelector('[data-imported-site="example.net"]'));
  assert.deepEqual(opened, [{ page: "import", place: { kind: "project", id: "p1" } }, { page: "import", place: { kind: "project", id: "p1" }, site: "example.net" }]);
}, { ...o, before: ({ b }) => { const vault = { opened: [], pages: ["logins", "import"], open: (what) => { vault.opened.push(what); return new Promise((r) => { vault.close = r; }); } }; b.w.cbaseShell = { vault }; } });
export const olderApp = (o) => page(async ({ b }) => {
  await b.until(() => sites(b).length === 2, "the rows");
  assert.deepEqual([b.doc.querySelectorAll("[data-import-open], [data-import-again]").length, b.doc.querySelectorAll("[data-import-remove]").length], [0, 2]);
}, { ...o, before: ({ b }) => { b.w.cbaseShell = { vault: { open: async () => {}, pages: ["logins"] } }; } });

export const slow = (o) => page(async ({ b, show }) => { await b.settle(); show("workspace"); await b.until(() => sites(b).join() === "example.org", "the list of the workspace"); assert.ok(!sites(b).includes("example.com")); },
  { ...o, before: (_w, c) => { c.answer = (key) => (key === "project:p1" ? new Promise(() => {}) : null); } });
