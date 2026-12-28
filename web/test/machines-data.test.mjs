// The data of a project's services on a connected machine, and the machine agents take for a project: the REAL ChatPane and the REAL row against
// invented machines (fixtures/machines-chat-bench.mjs).
//
//   (a) a start that waits: what is copied with its size, what is not, and that nothing comes back; nothing is sent before a button
//   (b) what is there stays; replacing it is a choice of its own per database: the card names what is deleted, it can be taken back, and an empty
//       replacement asks once more
//   (c) an attempt that failed says why and asks again
//   (d) a server that knows no such question shows nothing
//   (f) what is being copied can be cancelled; users of a database that come along without passwords are named
//   (e) the machine for agents: only with several, sent at once, and a refusal is said
//
// Every case runs once as it is and once with its sabotage (second entry), which a check has to notice.
//
// Run:  node --test web/test/machines-data.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";
import { allowed, at, inCopy } from "./fixtures/machines-chat-bench.mjs";
import { copyOf, machinesWorld } from "./fixtures/machines-world.mjs";

const CARD = "components/machines/MachineData.tsx", ROW = "components/machines/ProjectMachine.tsx", LIB = "lib/machines.ts";
const service = (id, more = {}) => ({ id, name: id, copies: "dump", bytes: 1.2 * 1024 ** 3, there: false, ...more });
const waiting = (services, more = {}) => ({ ...inCopy(), more: (b, w) => { w.data = { waits: true, running: false, error: "", services, ...more }; } });
const choose = (h, id, way) => { const field = h.q(`[data-machine-data-way="${id}"]`); field.value = way; field.dispatchEvent(new h.b.w.Event("change", { bubbles: true })); };
const posts = (h) => JSON.stringify(h.sent("POST", /machine\/data$/).map((x) => x.body));

/** The row of a project's machine alone. */
const row = (check, own) => async (replace) => {
  const w = machinesWorld({ own });
  const b = await bench({ entry: `export { ProjectMachine } from "@/components/machines/ProjectMachine";\nexport { GatewayContext } from "@/lib/gateway-user";`, replace, url: "http://localhost/projects/" });
  try {
    w.serve(b);
    b.render(b.h(b.M.GatewayContext.Provider, { value: { user: { username: "ada", role: "user" }, logout() {}, info: {} } }, b.h(b.M.ProjectMachine, { projectId: "p1" })));
    await check(b, w, async (id) => {
      const field = await b.until(() => b.doc.querySelector("[data-project-machine] select"), "the choice");
      field.value = id;
      field.dispatchEvent(new b.w.Event("change", { bubbles: true }));
      await b.settle();
      return field;
    });
  } finally { await b.close(); }
};
const two = [allowed(), allowed({ id: "m2", name: "Cellar" })];

cases(test, assert, {
  "machines, data: a start that waits asks with the size, and says what is not copied": [at(async (s, w, h) => {
    await s.go("A");
    const card = await h.see('[data-machine-data="open"]');
    assert.match(card.textContent, /Data for Workbench: db.*cache is not copied and starts empty\..*Data changed on Workbench does not come back\./);
    assert.match(h.q("[data-machine-data-copy]").textContent, /Copy 1[.,]2 GB from the server/);
    assert.equal(posts(h), "[]");
    await h.press("[data-machine-data-copy]");
    assert.match((await h.see('[data-machine-data="running"]')).textContent, /Data is copied to Workbench/);
    assert.equal(posts(h), JSON.stringify([{ services: [{ id: "db", way: "copy" }, { id: "cache", way: "empty" }] }]));
    w.data = { ...w.data, running: false };
    h.event({ type: "machine_data", chatId: "A" });
    await h.gone("[data-machine-data]");
  }, waiting([service("db"), service("cache", { copies: "none", bytes: null })])), { [CARD]: [["{empty.map((s) =>", "{[].map((s) =>"]] }],

  "machines, data: starting empty copies nothing": [at(async (s, w, h) => {
    await s.go("A");
    await h.press("[data-machine-data-empty]");
    await h.gone("[data-machine-data]");
    assert.equal(posts(h), JSON.stringify([{ services: [{ id: "db", way: "empty" }] }]));
  }, waiting([service("db")])), { [CARD]: [['[single.id]: "empty" }', '[single.id]: "copy" }']] }],

  "machines, data: cancel says so to whoever asked": [at(async (s, w, h) => {
    await s.go("A");
    await h.press("[data-machine-data-cancel]");
    await h.gone("[data-machine-data]");
    assert.equal(posts(h), JSON.stringify([{ services: [], cancel: true }]));
  }, waiting([service("db")])), { [CARD]: [["services: [], cancel: true", "services: []"]] }],

  "machines, data: what is there stays until somebody replaces it": [at(async (s, w, h) => {
    await s.go("A");
    const card = await h.see('[data-machine-data="open"]');
    assert.match(card.textContent, /files is there already and stays\./);
    assert.equal(h.q('[data-machine-data-way="db"]').value, "keep");
    assert.equal(h.q("[data-machine-data-start]").textContent, "Start");
    choose(h, "db", "copy");
    assert.match((await h.see("[data-machine-data-lost]")).textContent, /The data of db on Workbench is deleted\. It cannot be brought back\./);
    choose(h, "db", "keep");
    await h.gone("[data-machine-data-lost]");
    choose(h, "db", "copy");
    await h.see("[data-machine-data-lost]");
    assert.equal(h.q("[data-machine-data-start]").textContent, "Replace db and start");
    await h.press("[data-machine-data-start]");
    await h.b.settle();
    assert.equal(posts(h), JSON.stringify([{ services: [{ id: "db", way: "copy", replace: true }] }]));
  }, waiting([service("db", { there: true }), service("files", { there: true, copies: "files" })])), { [LIB]: [['s.there ? "keep" :', ""]] }],

  "machines, data: what is there is only emptied after another yes, and each database goes its own way": [at(async (s, w, h) => {
    await s.go("A");
    await h.see('[data-machine-data="open"]');
    choose(h, "db", "empty");
    choose(h, "fresh", "empty");
    choose(h, "other", "copy");
    await h.press("[data-machine-data-start]");
    await h.b.until(() => /The data of db on Workbench is deleted, and nothing takes its place\./.test(h.q('[role="alertdialog"]')?.textContent ?? ""), "the question");
    assert.equal(posts(h), "[]");
    h.b.click(h.b.button("Delete and start empty"));
    await h.b.until(() => posts(h) !== "[]", "it is sent");
    assert.equal(posts(h), JSON.stringify([{ services: [{ id: "db", way: "empty", replace: true }, { id: "fresh", way: "empty" }, { id: "other", way: "copy" }] }]));
  }, waiting([service("db", { there: true }), service("fresh"), service("other")])), { [CARD]: [["if (gone.length && !(await question(", "if (false && !(await question("]] }],

  "machines, data: an attempt that failed says why and asks again": [at(async (s, w, h) => {
    await s.go("A");
    assert.match((await h.see('[data-machine-data="open"]')).textContent, /The database could not be restored\./);
    w.refuse = (method, p) => (method === "POST" && /data$/.test(p) ? { status: 409, json: { error: "Workbench has only 8 GB left." } } : null);
    await h.press("[data-machine-data-copy]");
    await h.b.until(() => /only 8 GB left/.test(h.q("[data-machine-data]").textContent), "the refusal");
  }, waiting([service("db")], { error: "The database could not be restored." })), { [CARD]: [["{wrong && <p", "{false && <p"]] }],

  "machines, data: what is being copied can be cancelled": [at(async (s, w, h) => {
    await s.go("A");
    await h.see('[data-machine-data="running"]');
    assert.equal(Boolean(h.q("[data-machine-data-copy]")), false);
    await h.press("[data-machine-data-cancel]");
    await h.b.until(() => posts(h) !== "[]", "it is sent");
    assert.equal(posts(h), JSON.stringify([{ services: [], cancel: true }]));
  }, waiting([service("db")], { waits: false, running: true })), { [CARD]: [["{data.running ? null : single ? (", "{single ? ("]] }],

  "machines, data: users that come along without their passwords are named, and not where nothing is copied": [at(async (s, w, h) => {
    await s.go("A");
    assert.equal((await h.see("[data-machine-data-users]")).textContent, "These database users come along without their passwords and rights: web, od");
    choose(h, "db", "empty");
    await h.b.until(() => h.q("[data-machine-data-users]").textContent.endsWith(": od"), "only of the one that is copied");
  }, waiting([service("db", { roles: ["web"] }), service("other", { roles: ["od"] })])), { [CARD]: [['ways[s.id] === "copy" || single', "true"]] }],

  "machines, data: nothing is shown where nothing waits": [at(async (s, w, h) => {
    await s.go("A");
    await h.b.settle();
    assert.equal(h.sent("GET", /machine\/data$/).length > 0, true);
    assert.equal(Boolean(h.q("[data-machine-data]")), false);
  }, waiting([service("db")], { waits: false })), { [CARD]: [["if (!data || !(data.waits || data.running)) return null;", "if (!data) return null;"]] }],

  "machines, project: its removal names what stays on the machines": [async (replace) => {
    const w = machinesWorld({ copies: [copyOf("c1", "m1", { root: "/m/shop", data: ["db", "cache"] }), copyOf("c2", "m1", { projectId: "p2", root: "/m/orders" })] });
    const b = await bench({ entry: `export { ProjectsPane } from "@/components/projects/ProjectsPane";\nexport { PromptProvider } from "@/components/Prompts";`, replace, url: "http://localhost/projects/" });
    try {
      w.serve(b);
      const project = { id: "p1", name: "front", path: "/w/f", createdAt: 1 };
      b.render(b.h(b.M.PromptProvider, null, b.h(b.M.ProjectsPane, { workspaceId: "w1", projects: [project], portConflicts: [], gw: true, openProject: null, setOpenProject() {}, onEnter() {}, onCode() {}, onChanged: async () => {} })));
      b.click(await b.until(() => b.doc.querySelector('[aria-label="More"], [title="More"]'), "the menu of the project"));
      b.click(await b.until(() => b.button("Remove"), "its removal"));
      const text = await b.until(() => b.doc.querySelector('[role="alertdialog"]')?.textContent, "the question");
      assert.match(text, /This stays on your machines, and cbase can no longer open or delete it: \/m\/shop \(with databases in Docker: db, cache\)/);
      assert.ok(!text.includes("/m/orders"));
    } finally { await b.close(); }
  }, { "lib/machines.ts": [["c.projectId === projectId && c.state !== \"error\"", "c.state !== \"error\""]] }],

  "machines, project: agents take the chosen one": [row(async (b, w, pick) => {
    const field = await pick("m2");
    assert.equal(w.defaults.p1, "m2");
    assert.equal(field.value, "m2");
    await pick("");
    assert.equal(w.defaults.p1, null);
  }, two), { [ROW]: [["defaultMachine: id || null", "defaultMachine: null"]] }],

  "machines, project: a refusal is said and the choice stays": [row(async (b, w, pick) => {
    w.refuse = (method) => (method === "PUT" ? { status: 409, json: { error: "This machine is not connected any more." } } : null);
    const field = await pick("m2");
    assert.match(b.doc.body.textContent, /not connected any more/);
    assert.equal(field.value, "");
  }, two), { [ROW]: [["{error && <div", "{false && <div"]] }],

  "machines, project: with one machine there is nothing to choose": [row(async (b) => {
    await b.until(() => b.doc.querySelector("[data-project-machine-away]"), "only what happens when it is away");
    assert.doesNotMatch(b.doc.body.textContent, /Machine for agents/);
  }, [allowed()]), { [ROW]: [["(here.length > 1 || chosen) &&", "(here.length > 0 || chosen) &&"]] }],

  "machines, project: what a new chat does when its machine is away, and after how long": [row(async (b, w) => {
    const set = async (sel, value) => { const f = await b.until(() => b.doc.querySelector(sel), sel); f.value = value; f.dispatchEvent(new b.w.Event("change", { bubbles: true })); await b.settle(); return f; };
    assert.equal((await b.until(() => b.doc.querySelector("[data-project-machine-away]"), "the choice")).value, "wait");
    assert.equal((await set("[data-project-machine-away]", "server")).value, "server");
    assert.equal((await set('[data-project-machine-minutes="awayMinutes"]', "15")).value, "15");
    await set('[data-project-machine-minutes="backMinutes"]', "1");
    await set('[data-project-machine-minutes="backMinutes"]', "");
    assert.deepEqual(w.project, { whenAway: "server", awayMinutes: 15, backMinutes: null });
  }, [allowed()]), { [ROW]: [["e.target.value ? Number(e.target.value) : null", "null"]] }],
});
