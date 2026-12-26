// Filing a text into a project ("dumpster", cbase_context_dump) loses nothing, and an answer with a code block is read.
//
// Sabotages these tests were seen red with:
//   - claude.js classifyProjectDump: the model's `body` also for a text the prompt cut (`seenWhole` always true) → the end of a long paste is gone;
//   - claude.js mergeFits always true (and the slices back in the merge prompt) → a one-line addition deletes the end of a long entry;
//   - claude.js jsonIn: the first ``` fence of the answer first → filed under "overview" without title, or as a duplicate;
//   - claude.js mergeProjectContext without "no merged body" → "updated", and the new text is nowhere;
//   - projects/routes.js: adoptedWorkspaceContext with `q` only → outdated and foreign entries in a filtered list.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { curateContext } from "../electron/server/claude.js";
import { getConnector, registerConnector } from "../electron/server/providers/index.js";
import * as store from "../electron/server/store.js";
import { fakeClaude, withAgentsServer } from "./agent-harness.mjs";

// The fake model: `answer.json` holds what it says to the sorting and to the merge prompt; "ECHO" as the body gives back exactly what
// the prompt showed it — so a cut in the prompt becomes a cut in the answer, as with a real model.
const oneshot = `
  const plan = fs.existsSync(path.join(LOCATION, "answer.json")) ? JSON.parse(fs.readFileSync(path.join(LOCATION, "answer.json"), "utf8")) : {};
  const wrap = (o) => (plan.wrap || "@").replace("@", () => JSON.stringify(o));
  if (prompt.includes("You sort a pasted text into the structured project context")) {
    const shown = prompt.split('"""')[1].trim();
    return respond(wrap({ category: "setup", title: "Start the stack", summary: "How it starts.", tags: ["dev"], body: plan.body === "ECHO" ? shown : plan.body }));
  }
  if (prompt.includes("You merge NEWLY pasted knowledge")) {
    fs.appendFileSync(path.join(LOCATION, "merges"), "x");
    const entry = prompt.split("Content:\\n")[1].split("\\n\\nNEWLY pasted")[0];
    return respond(wrap({ category: "setup", title: "Start the stack", summary: "s", tags: [], body: plan.merged === "ECHO" ? entry + "\\n" + prompt.split('"""')[1].trim() : plan.merged }));
  }
  return respond("Title");
`;
const F = "```";

async function withDump(fn) {
  await withAgentsServer(async (ctx) => {
    const call = async (method, url, body) => {
      const r = await fetch(ctx.base + url, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const out = await r.json();
      assert.ok(r.status < 400, `${method} ${url} → ${r.status} ${JSON.stringify(out)}`);
      return out;
    };
    await fn({
      ...ctx, call,
      answer: (o) => fs.writeFileSync(path.join(ctx.root, "answer.json"), JSON.stringify(o)),
      merges: () => (fs.existsSync(path.join(ctx.root, "merges")) ? fs.readFileSync(path.join(ctx.root, "merges"), "utf8").length : 0),
      project: (name) => ctx.projectWithoutInstance({ name, path: path.join(ctx.root, "workspace", name) }),
    });
  }, { claude: fakeClaude({ oneshot }) });
}
const rules = (n) => Array.from({ length: n }, (_, i) => `Rule ${i + 1}: exports of kind${i + 1} go to folder${i + 1}.`);

test("a paste longer than the prompt carries is stored in full; a short one gets the model's body", async () => {
  await withDump(async ({ call, answer, project }) => {
    answer({ body: "ECHO" });
    const p = await project("long");
    const text = [...rules(500), "LAST LINE"].join("\n");
    const r = await call("POST", `/api/projects/${p.id}/context/dump`, { text });
    assert.equal(r.status, "created");
    assert.equal(r.item.title, "Start the stack", "the model still names and sorts it");
    assert.equal(r.item.category, "setup");
    assert.equal(r.item.body, text);

    answer({ body: "# Prepared\n\nshort" });
    const s = await call("POST", `/api/projects/${(await project("short")).id}/context/dump`, { text: "a short text about the build" });
    assert.equal(s.item.body, "# Prepared\n\nshort");
  });
});

test("a dump that hits an entry longer than the merge prompt leaves the entry alone and stands linked next to it", async () => {
  await withDump(async ({ call, answer, merges, project }) => {
    answer({ body: "ECHO", merged: "ECHO" });
    const p = await project("entry");
    const old = [...rules(400), "LAST RULE"].join("\n");
    const entry = await call("POST", `/api/projects/${p.id}/context`, { category: "setup", title: "Start the stack", body: old });
    const add = rules(40).join("\n");
    const r = await call("POST", `/api/projects/${p.id}/context/dump`, { text: add });
    assert.equal(store.getProjectContext(p.id, entry.id).body, old, "the long entry is untouched");
    assert.equal(r.status, "created");
    assert.equal(r.item.body, add);
    assert.deepEqual(r.item.links?.related, [entry.slug], "it was recognised as belonging to that entry");
    assert.equal(merges(), 0);

    // Counter-check: an entry that fits is merged, with nothing lost of either.
    const q = await project("fits");
    const small = await call("POST", `/api/projects/${q.id}/context`, { category: "setup", title: "Start the stack", body: rules(40).join("\n") });
    const m = await call("POST", `/api/projects/${q.id}/context/dump`, { text: rules(41).join("\n") });
    assert.equal(m.status, "updated");
    assert.equal(m.mergedInto, small.id);
    assert.match(m.item.body, /Rule 41:/);

    // An answer without a merged body is no merge: the text is filed as an entry instead of "updated" with nothing new in it.
    answer({ body: "ECHO" });
    const n = await call("POST", `/api/projects/${q.id}/context/dump`, { text: rules(42).join("\n") });
    assert.equal(n.status, "created");
    assert.match(n.item.body, /Rule 42:/);
  });
});

test("an answer whose body carries a code block is read, bare, fenced and with prose around it", async () => {
  await withDump(async ({ call, answer, project }) => {
    const body = `# Start\n\n${F}js\nconst cfg = {};\n${F}\n\n${F}bash\nnpm run dev\n${F}`;
    const wraps = { bare: "@", fenced: `${F}json\n@\n${F}`, prose: `Sorted into {setup}:\n${F}json\n@\n${F}\nDone {ok}.` };
    for (const [name, wrap] of Object.entries(wraps)) {
      answer({ body, wrap });
      const { item } = await call("POST", `/api/projects/${(await project(name)).id}/context/dump`, { text: "our config lives in cfg.js" });
      assert.deepEqual([item.category, item.title, item.summary, item.body], ["setup", "Start the stack", "How it starts.", body], name);
    }
    // The merge reads its answer the same way — otherwise the text became a duplicate.
    const p = await project("merge");
    const base = rules(12).join("\n");
    await call("POST", `/api/projects/${p.id}/context`, { category: "setup", title: "Start the stack", body: base });
    answer({ body: base, merged: body });
    const r = await call("POST", `/api/projects/${p.id}/context/dump`, { text: base });
    assert.equal(r.status, "updated");
    assert.equal(r.item.body, body);
    // An answer that is no usable object: the first line is the title, not an empty one.
    answer({ body, wrap: "{}" });
    const { item } = await call("POST", `/api/projects/${(await project("empty")).id}/context/dump`, { text: "first line\nsecond" });
    assert.deepEqual([item.title, item.body], ["first line", "first line\nsecond"]);
  });
});

test("a list of the curator with a code block inside, and one behind prose with brackets, is read", async () => {
  const real = getConnector("claude");
  const op = { op: "create", category: "setup", title: "T", body: `${F}js\nconst a = [];\n${F}`, summary: "s" };
  try {
    for (const out of [JSON.stringify([op]), `See [1]:\n${F}json\n${JSON.stringify([op])}\n${F}`]) {
      registerConnector({ ...real, runOnce: async () => out });
      const list = await curateContext({ userText: "u", assistantText: "a", existing: [], categories: [{ slug: "setup", label: "Setup" }], model: "claude::claude-sonnet-5-5" });
      assert.deepEqual(list.map((s) => [s.title, s.body]), [["T", op.body]], out.slice(0, 20));
    }
  } finally { registerConnector(real); }
});

test("status, tag and path of the list also filter the knowledge adopted from the workspace; reading one entry does not", async () => {
  await withDump(async ({ call, ws, project }) => {
    const p = await project("adopted");
    const old = store.insertContext(ws.id, { category: "ops", title: "OLD", body: "x", tags: "deploy", createdAt: 1 });
    store.updateContext(ws.id, old.id, { status: "deprecated" });
    store.insertContext(ws.id, { category: "ops", title: "NEW", body: "x", tags: "deploy", createdAt: 2 });
    store.insertContext(ws.id, { category: "ops", title: "OTHER", body: "x", tags: "design", createdAt: 3 });
    store.setContextCategoryAdopted(p.id, "ops", true);
    const titles = async (query) => (await call("GET", `/api/projects/${p.id}/context?meta=1${query}`)).map((e) => e.title).sort();
    assert.deepEqual(await titles("&status=active"), ["NEW", "OTHER"]);
    assert.deepEqual(await titles("&status=active&tag=deploy"), ["NEW"]);
    assert.deepEqual(await titles("&status=deprecated"), ["OLD"]);
    assert.deepEqual(await titles("&path=src/a.js"), [], "workspace knowledge covers no path");
    assert.deepEqual(await titles(""), ["NEW", "OLD", "OTHER"], "without a filter as before");
    assert.equal((await call("GET", `/api/projects/${p.id}/context/${-old.id}`)).title, "OLD", "an outdated one stays readable by its id");
  });
});
