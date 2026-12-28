// Uploading and dropping files into the explorer (components/code/explorer/useExplorer.ts `performUpload`), the REAL hook mounted
// (fixtures/component-bench.mjs) against a small file server with the contract of `/upload` (`append`), `/files/present`, `/files/tree`, `/files/rename`
// (refuses an occupied name) and `DELETE /files`.
//   (1) a name that is there is asked about before anything is sent; No skips it, the others go; new names ask nothing
//   (2) a folder merges: one question that counts the files it would replace; No skips the folder; what the tree hides (`.git`) counts, and of many
//       files every one is asked about
//   (3) a large file that replaces one leaves the old one when the connection breaks, and takes its place when it is complete
//   (4) a folder that cannot be read: whether something would be overwritten is unknown, so nothing is sent
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/explorer-upload.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const HOOK = "components/code/explorer/useExplorer.ts";
const ENTRY = `import { useExplorer } from "@/components/code/explorer/useExplorer";
import { api } from "@/lib/api";
export { PromptProvider } from "@/components/Prompts";
const nothing = () => {};
const calls = (rest: string, opts?: RequestInit) => api("/api/projects/p1" + rest, opts);
export function Harness({ use }: { use: (ex: unknown) => void }) {
  use(useExplorer({ apiBase: "/api/projects/p1", instance: null, calls: calls as never, active: true, gitKey: "", onOpen: nothing, onRenamed: nothing, onDeleted: nothing, onChanged: nothing }));
  return null;
}`;
const CHUNK = 3 * 1024 * 1024;

const run = (files, check) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace });
  try {
    const disk = { ...files }, s = { disk, breaks: null, unreadable: false, said: [] };
    b.w.alert = globalThis.alert = (m) => s.said.push(m);
    b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
    b.on("GET", /^\/api\/projects\/p1\/files\/tree\?path=(.*)$/, (m) => {
      const dir = decodeURIComponent(m[1]), under = dir ? `${dir}/` : "", out = new Map();
      for (const p of Object.keys(disk)) if (!p.split("/").includes(".git") && p.startsWith(under)) { const [name, more] = p.slice(under.length).split("/"); out.set(name, { name, path: under + name, type: more === undefined ? "file" : "dir" }); }
      return { path: dir, entries: [...out.values()] };
    });
    b.on("POST", /^\/api\/projects\/p1\/files\/present$/, (_m, q) => (s.unreadable ? { status: 400, json: { error: "no permission" } } : { present: q.paths.filter((p) => (q.dir ? `${q.dir}/${p}` : p) in disk) }));
    b.on("POST", /^\/api\/projects\/p1\/upload$/, (_m, q) => {
      const f = q.files[0], at = q.dir ? `${q.dir}/${f.path}` : f.path, bytes = Buffer.from(f.dataB64, "base64").toString("latin1");
      if (f.append && s.breaks) return { status: 502, json: { error: s.breaks } };
      disk[at] = f.append ? disk[at] + bytes : bytes;
      return { written: 1 };
    });
    b.on("POST", /^\/api\/projects\/p1\/files\/rename$/, (_m, q) => {
      if (q.to in disk) return { status: 400, json: { error: "Target already exists" } };
      disk[q.to] = disk[q.from]; delete disk[q.from];
      return { ok: true };
    });
    b.on("DELETE", /^\/api\/projects\/p1\/files\?path=(.*)$/, (m) => { delete disk[decodeURIComponent(m[1])]; return { ok: true }; });
    let ex = null;
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.Harness, { use: (x) => { ex = x; } })));
    await b.until(() => ex, "the explorer");
    s.upload = (dir, items) => ex.uploadIn(dir, Object.entries(items).map(([rel, text]) => ({ rel, file: new File([text], rel.split("/").at(-1)) })));
    s.sent = () => b.calls.filter((c) => /\/upload$/.test(c.path)).map((c) => c.body.files[0].path);
    s.answer = async (words, yes) => {
      const box = await b.until(() => b.doc.querySelector('[role="alertdialog"]'), "the question");
      assert.match(box.textContent, words);
      b.click([...box.querySelectorAll("button")].find((x) => x.textContent.trim() === (yes ? "Replace" : "Cancel")));
      await b.until(() => b.doc.querySelector('[role="alertdialog"]') !== box, "answered");
    };
    await check(s, b);
  } finally { await b.close(); }
};

const asked = run({ "conf/a.json": "old a", "conf/b.json": "old b" }, async (s) => {
  const done = s.upload("conf", { "a.json": "new a", "b.json": "new b", "c.json": "new c" });
  await s.answer(/“a\.json” already exists/, false);
  assert.deepEqual(s.sent(), [], "nothing before the last answer");
  await s.answer(/“b\.json” already exists/, true);
  await done;
  assert.deepEqual(s.disk, { "conf/a.json": "old a", "conf/b.json": "new b", "conf/c.json": "new c" });
  await s.upload("conf", { "d.json": "new d" });
  assert.equal(s.disk["conf/d.json"], "new d", "a new name asks nothing");
});
const folder = run({ "app/x.js": "old", "app/lib/y.js": "old", "app/keep.js": "old" }, async (s) => {
  const items = { "app/x.js": "1", "app/lib/y.js": "2", "app/new/z.js": "3", "other/n.js": "4" };
  let done = s.upload("", items);
  await s.answer(/The folder “app” already exists.*would be replaced: 2\./, false);
  await done;
  assert.deepEqual(s.disk, { "app/x.js": "old", "app/lib/y.js": "old", "app/keep.js": "old", "other/n.js": "4" });
  done = s.upload("", items);
  await s.answer(/“app”/, true);
  await s.answer(/“other”.*replaced: 1\./, true);
  await done;
  assert.deepEqual(s.disk, { "app/x.js": "1", "app/lib/y.js": "2", "app/keep.js": "old", "app/new/z.js": "3", "other/n.js": "4" });
});
const hidden = run({ "app/.git/HEAD": "mine" }, async (s) => {
  let done = s.upload("", { "app/.git/HEAD": "other", "b.js": "1" });
  await s.answer(/The folder “app” already exists.*would be replaced: 1\./, false);
  await done;
  assert.deepEqual(s.disk, { "app/.git/HEAD": "mine", "b.js": "1" });
  const sent = s.sent().length;
  s.disk["many/5000.txt"] = "old";
  done = s.upload("", Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`many/${i}.txt`, "1"])));
  await s.answer(/“many”.*would be replaced: 1\./, false);
  await done;
  assert.equal(s.sent().length, sent);
});
const large = run({ "db.bin": "old" }, async (s) => {
  const text = "n".repeat(CHUNK + 5);
  s.breaks = "the connection broke";
  let done = s.upload("", { "db.bin": text });
  await s.answer(/“db\.bin”/, true);
  await done;
  assert.deepEqual([s.disk, s.said.length], [{ "db.bin": "old" }, 1], "the old one stands, nothing lies beside it, and it is said");
  s.breaks = null;
  done = s.upload("", { "db.bin": text });
  await s.answer(/“db\.bin”/, true);
  await done;
  assert.deepEqual([Object.keys(s.disk), s.disk["db.bin"].length], [["db.bin"], text.length]);
});
const unknown = run({ "a.json": "old" }, async (s) => {
  s.unreadable = true;
  await s.upload("", { "a.json": "new" });
  assert.deepEqual([s.sent(), s.disk["a.json"], s.said.length], [[], "old", 1]);
});

cases(test, assert, {
  "(1) an existing name is asked about first": [asked, { [HOOK]: [["for (const rel of present) {", "for (const rel of [] as string[]) {"]] }],
  "(2) a folder asks once and counts": [folder, { [HOOK]: [["perName.set(name, (perName.get(name) ?? 0) + 1)", "perName.set(name, 1)"]] }],
  "(2) hidden files and many files": [hidden, { [HOOK]: [["i < list.length; i += UPLOAD_ASKED", "i < 1; i += UPLOAD_ASKED"]] }],
  "(3) a large file replaces only when it is complete": [large, { [HOOK]: [["parts > 1 && present.has(rel) ?", "false ?"]] }],
  "(4) unknown is not free": [unknown, { [HOOK]: [["body: JSON.stringify({ dir, paths }) })).present", "body: JSON.stringify({ dir, paths }) }).catch(() => ({ present: [] }))).present"]] }],
});
