// The access modal of the git bar (GitSidebar.tsx GitAuthModal): the REAL GitSidebar in jsdom (fixtures/component-bench.mjs). What the
// server says about a commit whose push was refused is held by server/backend/test/git-file-actions.test.js (5).
//   (1) Commit & Push, the push wants a login: "Save & retry" pushes; it does not commit a second time. The view shows the commit at once
//   (2) Sync (pull, then push): after the login both happen, in this order; a step that went through is not repeated when a later one fails
//   (2b) the pull after the login stops at a conflict: nothing is pushed
//   (3) any other action is repeated as it was
//   (1b) the push is refused for another reason: the reason stands there and the message is used up, pressed again nothing is committed with
//       it a second time (web; the app by source)
//   (5) an access that is stored and was refused: the modal says what is wrong with it, before and after another try; for GitHub the form asks for a
//       token and says what it needs, elsewhere for a token or password; what the host itself wrote stands below, quietly
//   (4) what is typed while a commit runs is the next message, and stays (web; the app by source)
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/git-login.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench, held } from "./fixtures/component-bench.mjs";

const BAR = "components/GitSidebar.tsx", FORM = "components/projects/GitAccessForm.tsx";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { GitSidebar } from "@/components/GitSidebar";`;
const tree = (more = {}) => ({ repos: [{ name: "app", relPath: "app", branch: "main", detached: false, upstream: "origin/main", ahead: 0, behind: 0, changes: [], counts: { total: 0 }, clean: true,
  remote: "https://git.example.com/shop.git", lastCommit: null, operation: null, ...more }] });
const changed = { changes: [{ path: "a.txt", x: " ", y: "M", code: "M", label: "modified", kind: "modified" }], counts: { total: 1 }, clean: false };
const login = (more = {}) => ({ status: 400, json: { error: "could not read Username", authRequired: true, host: "git.example.com", ssh: false, ...more } });

const run = (first, check) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace });
  try {
    const s = { tree: tree(first), access: false, sent: [], answer: () => tree() };
    b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
    b.on("GET", /^\/api\/projects\/p1\/git(\?|$)/, () => s.tree);
    b.on("GET", /^\/api\/projects\/p1\/git\/stashes/, () => ({ stashes: [] }));
    b.on("POST", /^\/api\/projects\/p1\/git\/log/, () => ({ commits: [] }));
    b.on("PUT", /^\/api\/projects\/p1\/git\/creds/, () => { s.access = true; return { ok: true }; });
    b.on("POST", /^\/api\/projects\/p1\/git\/(commit|push|pull|fetch)/, (m, body) => { s.sent.push([m[1], body]); return s.answer(m[1], body); });
    s.names = () => s.sent.map(([k]) => k);
    s.modal = () => b.doc.querySelector("[data-git-access-form]");
    s.message = () => b.doc.querySelector("[data-git-commit-field]");
    s.primary = () => b.doc.querySelector("[data-git-primary]");
    s.save = async () => {
      const [name, secret] = s.modal().querySelectorAll("input");
      b.type(name, "tester"); b.type(secret, "placeholder");
      await b.until(() => !b.doc.querySelector("[data-git-access-save]").disabled, "ready");
      b.click(b.doc.querySelector("[data-git-access-save]"));
    };
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.GitSidebar, { apiBase: "/api/projects/p1", projectName: "p" })));
    await b.until(() => s.message() && s.primary(), "the repo");
    Object.defineProperty(b.doc, "hidden", { value: true }); // the view's own clock rests: what it shows from here on, the action fetched
    await check(s, b);
  } finally { await b.close(); }
};

const commitAndPush = run(changed, async (s, b) => {
  s.answer = (what) => {
    if (what === "commit" && s.sent.length === 1) { s.tree = tree({ ahead: 1 }); return login({ committed: true }); }
    if (what === "commit") return { status: 400, json: { error: "git command failed" } };
    return (s.tree = tree());
  };
  b.type(s.message(), "First");
  await b.settle();
  b.click(b.doc.querySelector("[data-git-commit-menu]"));
  b.click(await b.until(() => [...b.doc.querySelectorAll('[role="menuitem"]')].find((x) => /^Commit & Push/.test(x.textContent.trim())), "the menu"));
  await b.until(s.modal, "the modal");
  await b.until(() => s.primary().dataset.gitPrimary === "synchronize", "the view shows the commit");
  await s.save();
  await b.until(() => !s.modal() || /git command failed/.test(s.modal().textContent), "the answer");
  assert.deepEqual([s.names(), s.sent.at(-1)[1], !!s.modal()], [["commit", "push"], { repo: "app" }, false]);
});
const refused = run(changed, async (s, b) => {
  s.answer = () => { s.tree = tree({ ahead: 1, ...changed }); return { status: 400, json: { error: "rejected: fetch first", committed: true } }; };
  b.type(s.message(), "First");
  await b.settle();
  b.click(b.doc.querySelector("[data-git-commit-menu]"));
  b.click(await b.until(() => [...b.doc.querySelectorAll('[role="menuitem"]')].find((x) => /^Commit & Push/.test(x.textContent.trim())), "the menu"));
  await b.until(() => /rejected: fetch first/.test(b.doc.body.textContent), "the reason");
  await b.settle();
  assert.equal(s.message().value, "");
  s.answer = () => ({ status: 400, json: { error: "the hook says no" } });
  b.type(s.message(), "Second");
  await b.settle();
  b.click(s.primary());
  await b.until(() => /the hook says no/.test(b.doc.body.textContent), "no commit");
  await b.settle();
  assert.equal(s.message().value, "Second", "without a commit the message stays");
});
const sync = run({ ahead: 1, behind: 1 }, async (s, b) => {
  let refuse = true;
  s.answer = (what) => (!s.access ? login() : what === "push" && refuse ? { status: 400, json: { error: "the remote says no" } } : tree());
  b.click(s.primary());
  await b.until(s.modal, "the modal");
  await b.settle();
  assert.deepEqual(s.names(), ["pull"]);
  await s.save();
  await b.until(() => !s.modal() || /the remote says no/.test(s.modal().textContent), "the answer");
  assert.deepEqual(s.names(), ["pull", "pull", "push"], "both steps");
  refuse = false;
  await s.save();
  await b.until(() => !s.modal(), "through");
  assert.deepEqual(s.names(), ["pull", "pull", "push", "push"], "only what is left");
});
const conflict = run({ ahead: 1, behind: 1 }, async (s, b) => {
  s.answer = (what) => (!s.access ? login() : what === "pull" ? { ...tree(), conflicts: true } : tree());
  b.click(s.primary());
  await b.until(s.modal, "the modal");
  await s.save();
  await b.until(() => !s.modal(), "the modal is done");
  await b.settle();
  assert.deepEqual(s.names(), ["pull", "pull"], "pushed over a conflict");
});
const unchangedStep = run({ ahead: 0 }, async (s, b) => {
  s.answer = () => (s.access ? tree() : login());
  b.click(s.primary().dataset.gitPrimary === "off" ? await b.until(() => b.doc.querySelector('button[title^="Fetch"], button[aria-label^="Fetch"], button[title^="Sync"]'), "fetch") : s.primary());
  await b.until(s.modal, "the modal");
  await s.save();
  await b.until(() => !s.modal(), "through");
  assert.equal(s.sent.length, 2);
  assert.deepEqual(s.sent[1], s.sent[0]);
});
const refusedAccess = run({ ahead: 0 }, async (s, b) => {
  const why = (host, text, said) => login({ error: text, reason: "right", host, said }), words = () => [...b.doc.querySelectorAll("[data-host-said]")].map((x) => x.textContent);
  s.answer = () => (s.access ? why("github.com", "GitHub takes no password here, only a personal access token.", "Second words.") : why("github.com", "This token has no right to ada/shop.", "First words.\nOf the host."));
  b.click(s.primary().dataset.gitPrimary === "off" ? await b.until(() => b.doc.querySelector('button[title^="Fetch"], button[aria-label^="Fetch"], button[title^="Sync"]'), "fetch") : s.primary());
  await b.until(s.modal, "the modal");
  assert.equal(b.doc.querySelector("[data-git-access-why]")?.textContent, "This token has no right to ada/shop.");
  assert.deepEqual(words(), ["First words.\nOf the host."], "what the host wrote stands below it");
  const label = b.doc.querySelector("[data-git-access-secret]").closest("label").textContent;
  assert.equal(label, "Token");
  assert.match(s.modal().textContent, /this repository chosen and Contents allowed: read is enough to clone, read and write if agents are to push/);
  await s.save();
  await b.until(() => /takes no password here/.test(s.modal().textContent), "what is wrong with the new one");
  await b.settle();
  assert.deepEqual(words(), ["First words.\nOf the host.", "Second words."]);
});
const elsewhere = run({ ahead: 0 }, async (s, b) => {
  s.answer = () => login();
  b.click(s.primary().dataset.gitPrimary === "off" ? await b.until(() => b.doc.querySelector('button[title^="Fetch"], button[aria-label^="Fetch"], button[title^="Sync"]'), "fetch") : s.primary());
  await b.until(s.modal, "the modal");
  assert.equal(b.doc.querySelector("[data-git-access-why]"), null, "none is stored: nothing is wrong with it");
  assert.equal(b.doc.querySelector("[data-git-access-secret]").closest("label").textContent, "Token / password");
  assert.match(s.modal().textContent, /A personal access token works best as the password\./);
});
const nextMessage = run(changed, async (s, b) => {
  const slow = held();
  s.answer = () => slow.promise;
  b.type(s.message(), "First");
  await b.settle();
  b.click(s.primary());
  await b.until(() => s.sent.length, "the commit");
  b.type(s.message(), "Second");
  await b.settle();
  slow.give(tree(changed));
  await b.until(() => !s.primary().disabled, "the answer");
  assert.equal(s.message().value, "Second");
  s.answer = () => tree();
  b.click(s.primary());
  await b.until(() => s.message().value === "", "cleared");
});

cases(test, assert, {
  "(1) after the login the push follows, not a second commit": [commitAndPush, { [BAR]: [["err.committed ?", "false ?"]] }],
  "(1) the view shows the commit behind the modal": [commitAndPush, { [BAR]: [["if (err.committed) refresh().catch(() => {});", ""]] }],
  "(1b) a commit that stands has used its message": [refused, { [BAR]: [["if ((e as { committed?: boolean }).committed) used();", ""]] }],
  "(2) Sync goes on with the push": [sync, { [BAR]: [["steps: [...ask.steps, ...steps.slice(i + 1)]", "steps: ask.steps"]] }],
  "(2) a step that went through is not repeated": [sync, { [BAR]: [["for (; done.current <", "for (done.current = 0; done.current <"]] }],
  "(2b) a conflict stops the push": [conflict, { [BAR]: [[" && !result?.conflicts; done", "; done"]] }],
  "(3) another action is repeated as it was": [unchangedStep, { [BAR]: [["{ endpoint, body }] });", "{ endpoint, body: {} }] });"]] }],
  "(5) a refused access says why": [refusedAccess, { [BAR]: [["why: err.reason ? err.message : \"\"", 'why: ""']] }],
  "(5) and what the host wrote": [refusedAccess, { [BAR]: [['said: err.said ?? ""', 'said: ""']] }],
  "(5) … to the new access as well": [refusedAccess, { [BAR]: [['setSaid((e as { said?: string }).said ?? "");', ""]] }],
  "(5) GitHub is asked for a token": [refusedAccess, { [FORM]: [['host.trim().toLowerCase() === "github.com"', "false"]] }],
  "(5) other hosts as before": [elsewhere, { [FORM]: [['host.trim().toLowerCase() === "github.com"', "true"]] }],
  "(4) the next message stays": [nextMessage, { [BAR]: [['if ((DRAFTS.get(ek) ?? "").trim() === text) {', "{"]] }],
});

test("(5) the app: the words of the host stand below its message, at the top and at the commit field", () => {
  const swift = fs.readFileSync(new URL("../../mobile/CbaseMobile/Code/GitPane.swift", import.meta.url), "utf8");
  assert.match(swift, /words = \(refusal\.localizedDescription, refusal\.body\?\["said"\]\?\.stringValue \?\? ""\)/);
  assert.match(swift, /InlineError\(message: model\.error\)\s+HostSaid\(text: model\.said\(of: model\.error\)\)/);
  assert.match(swift, /git-commit-error[^\n]*\n\s+HostSaid\(text: model\.said\(of: error\)\)/);
});

test("(1b) (4) the app: a commit that stands has used its message, the next one stays", () => {
  const swift = fs.readFileSync(new URL("../../mobile/CbaseMobile/Code/GitPane.swift", import.meta.url), "utf8");
  const line = swift.split("\n").filter((l) => /if error == nil\b.*messages\[r\.id\] = nil/.test(l));
  assert.equal(line.length, 1, "the place where the app clears its message; adjust this anchor");
  assert.match(line[0], /if error == nil \|\| committed, /);
  assert.match(swift, /refused: \{ committed = \$0\.body\?\["committed"\] == \.bool\(true\) \}/);
  assert.match(swift, /if committed \{ await load\(quiet: true\) \}/, "the view shows the commit");
  assert.match(line[0], /\.trimmingCharacters\(in: \.whitespacesAndNewlines\) == text \{/);
});
