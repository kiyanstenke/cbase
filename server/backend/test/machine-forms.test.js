// What the server answers about the machines, read by what reads it: the real sign-in of a machine in the real console of the web (with the real
// parts everywhere, as in machine-whole-web.test.js), and the world the tests of the pages stand on (web/test/fixtures/machines-world.mjs, also behind the
// tests of the iPhone and its fixture) held against the real routes. A page that is only ever shown an answer nobody gives proves nothing.
//
// SABOTAGE (each seen red):
//   machines-world.mjs       a field of a copy left out → "what the tests of the pages …"
//   web AuthLoginConsole     `sess.available !== true` and the route without `available`, as it was in 0.20.0 → "signing in …" (waits for what never comes)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { SHOP, copyOf, grant, machinesWorld, ownMachine } from "../../../web/test/fixtures/machines-world.mjs";
import { newRepo, write } from "./machine-code-bench.mjs";
import { withPage } from "./machine-web-bench.mjs";
import { withAll } from "./machine-whole-bench.mjs";

/** Both CLIs there: nobody is signed in until somebody has typed a code. */
function signedOut(m) {
  for (const what of ["claude", "codex"]) {
    const [dir] = fs.globSync(path.join(m.paths.service, "programs", `${what}-test`, "node_modules", "**", "cli.cjs"));
    fs.writeFileSync(dir, `const fs = require("fs"), done = ${JSON.stringify(path.join(m.home, `${what}-in`))}, said = process.argv.slice(2).join(" ");
if (/status/.test(said)) { const yes = fs.existsSync(done); console.log(${what === "claude" ? "JSON.stringify({ loggedIn: yes, email: yes ? 'person@example.com' : undefined })" : "yes ? 'Logged in using ChatGPT' : 'Not logged in'"}); process.exitCode = yes ? 0 : 1; }
else { fs.writeFileSync(done + ".pid", String(process.pid)); console.log("type the code: " + said); process.stdin.on("data", () => { fs.writeFileSync(done, ""); process.exit(0); }); }`);
  }
}

test("signing in there: the console of the page shows the terminal the server started, takes what is typed, and leaves none running", () => withAll(async (a) => {
  signedOut(a.m);
  assert.equal((await a.as("POST", `/api/machines/${a.machineId}/checks`, {})).status, 200);
  const running = (what) => { try { process.kill(Number(fs.readFileSync(path.join(a.m.home, `${what}-in.pid`), "utf8")), 0); return true; } catch { return false; } };
  await withPage(a, { projects: [] }, async (p) => {
    Object.defineProperty(p.b.w.navigator, "clipboard", { configurable: true, value: { readText: async () => "the code\r" } });
    await p.press(`[data-machine-row="${a.machineId}"]`);
    const button = (within, label) => [...within.querySelectorAll("button")].find((x) => x.textContent === label);
    for (const what of ["claude", "codex"]) {
      await p.press(`[data-machine-signin="${what}"]`);
      await waitForTruthy(() => running(what), `${what} asks there`);
      const console = await p.see("[data-machine-signin-open]");
      await waitForTruthy(() => /type the code/.test(console.textContent), "and the page shows it");
      p.b.click(button(console, "Cancel"));
      await waitForTruthy(() => !running(what), "what nobody sees any more has ended");
      await p.press(`[data-machine-signin="${what}"]`);
      await waitForTruthy(() => /type the code/.test(p.q("[data-machine-signin-open]")?.textContent ?? ""), "once more");
      p.b.click(button(p.q("[data-machine-signin-open]"), "Paste"));
      await p.gone("[data-machine-signin-open]");
      await p.gone(`[data-machine-signin="${what}"]`); // measured again: somebody is signed in
    }
  });
}));

/** Each field with its kind, "a.b[].c" → "string"; an empty list says nothing of what is in it. */
function formOf(value, at = "", into = new Map()) {
  const kind = Array.isArray(value) ? "list" : value === null ? "null" : typeof value;
  if (at) into.set(at, kind);
  if (kind === "list") for (const x of value) formOf(x, `${at}[]`, into);
  if (kind === "object") for (const [k, x] of Object.entries(value)) formOf(x, at ? `${at}.${k}` : k, into);
  return into;
}
/** What is there only sometimes: no matter of the form. The chat itself is made up elsewhere; the terminal and the size of a program are the machine's. */
const SOMETIMES = [/^chat\./, /^machines\[\]\.checks\b/, /^checks\b/, /^copies\[\]\.(notes|missed|branches|step)\b./, /\.notes\[\]\./, /^fetched\.(branches|notes)\[\]\./, /^fetched\.(news|fetchedAt)$/, /^repos\[\]\.(files|commit|reason|text|links)$/,
  // Of the row every service has here too; no page of a chat reads it.
  /^services\[\]\.(holdsStart|mode|pid|chatId|machine)\b/];
/** What differs between an answer of the server and the one a test gives in its place; null and "nobody knows yet" fit everything. */
function differs(real, fake) {
  const [r, f] = [formOf(real), formOf(fake)], says = [];
  const parent = (k) => k.replace(/(\[\]|\.[^.[\]]+)$/, "");
  const silent = (form, k) => { for (let p = parent(k); p && p !== k; p = p === parent(p) ? "" : parent(p)) if (form.get(p) === "null" || (form.get(p) === "list" && !form.has(`${p}[]`))) return true; return false; };
  for (const k of new Set([...r.keys(), ...f.keys()])) {
    if (SOMETIMES.some((x) => x.test(k)) || silent(r, k) || silent(f, k)) continue;
    if (!f.has(k)) says.push(`the test leaves out ${k}`);
    else if (!r.has(k)) says.push(`the server does not know ${k}`);
    else if (r.get(k) !== f.get(k) && ![r.get(k), f.get(k)].includes("null")) says.push(`${k}: ${r.get(k)} at the server, ${f.get(k)} in the test`);
  }
  return says;
}

test("what the tests of the pages answer about machines has the form of what the gateway and the server answer", () => withAll(async (a) => {
  const { as } = a, root = path.join(fs.realpathSync(a.ctx.root), "shop"), w = machinesWorld({ own: [ownMachine({ approvers: [{ id: "a1", name: "Phone", known: true, createdAt: 1 }], grants: [grant("workspace", "w1", "Shop")] })] });
  newRepo(root, { "a.txt": "one\n", ".gitignore": ".env\n" });
  write(root, ".env", "KEY=1\n");
  const project = await a.ctx.projectWithoutInstance({ name: "Shop", path: root });
  await a.phone("Phone");
  await a.allow({ kind: "workspace", ref: a.ctx.ws.id, name: "Shop" });
  const chat = await a.chat("claude"), loose = await a.chat("codex");
  assert.equal((await as("PATCH", `/api/chats/${chat.id}`, { projectId: project.id })).status, 200);
  const made = await as("POST", "/api/project-services", { projectId: project.id, name: "web", kind: "web", startCommand: "echo ready; exec sleep 1000" });
  assert.equal(made.status, 201);
  const folder = path.join(a.m.home, "work");
  fs.mkdirSync(path.join(folder, "inner"), { recursive: true });
  // The same names for the same things: here the ids of the server, there those of the world.
  const real = { m: a.machineId, w: a.ctx.ws.id, p: project.id, chat: chat.id, loose: loose.id, s: made.json.id, at: encodeURIComponent(folder) };
  const fake = { m: "m1", w: SHOP.id, p: "p1", chat: "A", loose: "B", s: 7, at: "x" };
  const wrong = [];
  const ask = async (method, way, body, { asReal = body, asFake = body } = {}) => {
    const put = (ids) => way.replace(/\{(\w+)\}/g, (_, k) => ids[k]);
    const r = await as(method, put(real), asReal), f = w.answer(method, put(fake), asFake ?? {});
    const says = [...(r.status === f.status ? [] : [`${r.status} at the server, ${f.status} in the test: ${JSON.stringify(r.json)}`]), ...differs(r.json, f.json)];
    if (r.json?.code !== f.json?.code) says.push(`code ${r.json?.code} at the server, ${f.json?.code} in the test`);
    if (says.length) wrong.push(`${method} ${way}: ${says.join("; ")}`);
    return r;
  };
  const copies = async () => (await as("GET", "/api/machines/copies")).json.copies;

  await ask("GET", "/gw/machines");
  for (const of of ["", "?workspaceId={w}", "?projectId={p}", "?chatId={loose}"]) await ask("GET", `/api/machines${of}`);
  await ask("POST", "/api/machines/{m}/checks", {});
  for (const of of ["workspaceId={w}", "projectId={p}", "chatId={loose}"]) await ask("GET", `/api/machines/{m}/folders?path={at}&${of}`);
  await ask("GET", "/api/machines/{m}/folders");
  const { terminal } = (await ask("POST", "/api/machines/{m}/signin", { provider: "codex", remote: true })).json;
  await as("DELETE", `/api/terminal/${terminal.id}`);
  await ask("POST", "/api/machines/{m}/setup", { what: "lsp" });
  await ask("DELETE", "/api/machines/{m}/setup", {});
  w.files = [{ path: ".env", size: 6, secret: true, chosen: true }];
  await ask("GET", "/api/projects/{p}/machine-files");
  await ask("PUT", "/api/projects/{p}/machine", null, { asReal: { defaultMachine: real.m, extraFiles: [".env"] }, asFake: { defaultMachine: "m1", extraFiles: [".env"] } });

  // A folder that is there, then a copy: one is listed as the other.
  await ask("POST", "/api/chats/{loose}/place", null, { asReal: { place: real.m, folder, when: "afterTurn" }, asFake: { place: "m1", folder: "/x", when: "afterTurn" } });
  await ask("GET", "/api/machines/copies?machineId={m}");
  w.moved = "building";
  await ask("POST", "/api/chats/{chat}/place", null, { asReal: { place: real.m, when: "afterTurn" }, asFake: { place: "m1", when: "afterTurn" } });
  const copy = await waitForTruthy(async () => (await copies()).find((c) => c.kind === "copy" && c.state === "ready" && c.chats.length), "the copy stands");
  Object.assign(real, { copy: copy.id });
  Object.assign(fake, { copy: "c1" });
  w.moved = "now";
  w.copies = [copyOf("c1", "m1", { chats: [{ id: "A", title: "" }], chatId: "A", step: null })];
  await ask("GET", "/api/machines/copies");
  w.services = [{ id: 7, name: "web", kind: "web", port: null, startCommand: true, running: false, since: null, hasLog: false, away: false, address: null, exposed: [], waits: null, data: false }];
  await ask("GET", "/api/chats/{chat}/machine/services");
  Object.assign(real, { in: encodeURIComponent(`${project.id}/machine-${copy.id}`) });
  Object.assign(fake, { in: encodeURIComponent("p1/machine-c1") });
  await ask("POST", "/api/projects/{p}/services/{s}/start?instance={in}", { mode: "simple" });
  await ask("GET", "/api/chats/{chat}/machine/services");
  await ask("GET", "/api/projects/{p}/services/{s}/log?instance={in}");
  await ask("POST", "/api/projects/{p}/services/{s}/stop?instance={in}", {});
  await ask("GET", "/api/chats/{chat}/machine/data");
  write(copy.root, "made.txt", "there\n");
  await ask("POST", "/api/machines/copies/{copy}/fetch", {});
  w.came = [{ repo: "", branch: "machine/x", commits: 1, open: false, state: "new" }];
  await ask("POST", "/api/chats/{chat}/place", { place: "server", when: "afterTurn" });
  await ask("POST", "/api/machines/copies/{copy}/bring", { as: "open" });
  await ask("DELETE", "/api/machines/copies/{copy}/trust", {});
  w.copies = w.copies.map((c) => ({ ...c, fetchedAt: 1, chats: [] }));
  await ask("DELETE", "/api/machines/copies/{copy}", { force: false });
  // Last: each of these cuts the connection, so that the machine hears of it.
  await ask("PATCH", "/gw/machines/{m}", null, { asReal: { rev: (await a.machine()).rev, maxChats: 3 }, asFake: { rev: w.own[0].rev, maxChats: 3 } });
  const wish = (ref) => [{ kind: "workspace", ref, name: "Shop" }];
  await ask("PUT", "/gw/machines/{m}/grants", null, { asReal: { rev: (await a.machine()).rev, grants: wish(real.w) }, asFake: { rev: w.own[0].rev, grants: wish(fake.w) } });
  await ask("POST", "/gw/machines/{m}/stop", {});
  Object.assign(real, { a: (await a.machine()).approvers[0].id });
  Object.assign(fake, { a: "a1" });
  await ask("DELETE", "/gw/machines/{m}/approvers/{a}", {});
  await ask("DELETE", "/gw/machines/{m}", {});
  await ask("GET", "/gw/machines/pairings/none");
  assert.deepEqual(wrong, []);
}));
