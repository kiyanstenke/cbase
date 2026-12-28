// An open merge, rebase, cherry-pick or revert in the git bar: the REAL GitSidebar runs in jsdom (fixtures/component-bench.mjs) against
// answers in the form of the server (server/backend/electron/server/git-operation.js; its own test drives real repositories).
//   (1) ONE list: the web and the app read exactly the fields, kinds and actions the server sends, and know the code of its question; every
//       text is translated on both sides, with the same German words
//   (2) the card hangs on `operation`, not on files in conflict: after the last staged file "Continue" is still there; with open conflicts
//       it waits; a conflict without an operation (stash pop) offers no abort
//   (3) the click sends what the view showed (kind, state); the button of an action that is not offered is not there
//   (4) work would be lost: the question stands with its list, "Cancel" sends nothing more, the yes sends exactly this question's
//       `confirm`; a second question is asked too
//   (5) the text of a failed hook stays below the buttons, with its line breaks, also when the tree is read again; "nothing is open any
//       more" stands at the top, because the card goes
//   (8) more conflicts than the list holds: the group says how many there are and that some are missing, and nothing counts as staged
//   (6) why "Commit" was refused stays while the operation stands where it stood, and goes with it
// Counter-tests (in memory, each red): SABOTAGES.
//
// Run:  node --test web/test/git-operation.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bench } from "./fixtures/component-bench.mjs";
import { OPERATION_ACTIONS, OPERATION_FIELDS, OPERATION_KINDS } from "../../server/backend/electron/server/git-operation.js";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel) => fs.readFileSync(path.join(repoDir, rel), "utf8");
const BAR = "components/GitSidebar.tsx", CARD = "components/git-bar/GitOperationCard.tsx", LEAF = "lib/git-operation.ts";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { GitSidebar } from "@/components/GitSidebar";
export * as leaf from "@/lib/git-operation";
export { DE } from "@/lib/i18n-de";`;

const rebase = (more = {}) => ({ kind: "rebase", state: "s1", step: 2, total: 5, after: 3, branch: "feature", onto: "main", commit: { hash: "abc1234", subject: "Second change" }, pending: true,
  actions: ["continue", "skip", "abort"], away: null, conflicts: 0, ...more });
const change = (p, kind) => (kind === "conflict" ? { path: p, x: "U", y: "U", code: "U", label: "conflict", kind } : { path: p, x: "M", y: " ", code: "M", label: "modified", kind: "modified" });
const tree = (operation, changes = []) => ({ repos: [{ name: "app", relPath: "app", branch: "(detached)", detached: true, upstream: null, ahead: 0, behind: 0, changes, counts: { total: changes.length },
  clean: !changes.length, remote: null, lastCommit: null, operation }] });

/** `answers`: what `POST …/git/operation` answers, one after the other. */
const run = (body) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace });
  try {
    const s = { b, tree: tree(null), answers: [], text: () => b.doc.body.textContent,
      sent: () => b.calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/projects/p1/git/operation")).map((c) => c.body),
      action: (a) => b.doc.querySelector(`[data-git-operation-action="${a}"]`), card: () => b.doc.querySelector("[data-git-operation]"), reread: () => b.w.dispatchEvent(new b.w.Event("focus")), dialog: () => b.doc.querySelector('[role="alertdialog"]') };
    b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
    b.on("GET", /^\/api\/projects\/p1\/git(\?|$)/, () => s.tree);
    b.on("GET", /^\/api\/projects\/p1\/git\/stashes/, () => ({ stashes: [] }));
    b.on("POST", /^\/api\/projects\/p1\/git\/log/, () => ({ commits: [] }));
    b.on("POST", /^\/api\/projects\/p1\/git\/operation/, () => s.answers.shift() ?? { status: 500, json: { error: "one request too many" } });
    s.show = async (t) => { s.tree = t; b.render(b.h(b.M.PromptProvider, null, b.h(b.M.GitSidebar, { apiBase: "/api/projects/p1", projectName: "p" }))); await b.until(() => b.doc.querySelector("[data-git-commit-field]"), "the repo"); };
    await body(s, b);
  } finally { await b.close(); }
};

const refusalGoes = run(async (s, b) => {
  await s.show(tree(rebase(), [change("a.txt", "staged")]));
  b.on("POST", /^\/api\/projects\/p1\/git\/commit/, () => ({ status: 409, json: { code: "OPERATION_MARKERS", error: "Markers in:\n- a.txt" } }));
  const field = b.doc.querySelector("textarea");
  Object.getOwnPropertyDescriptor(b.w.HTMLTextAreaElement.prototype, "value").set.call(field, "try");
  field.dispatchEvent(new b.w.Event("input", { bubbles: true }));
  await b.settle();
  b.click([...b.doc.querySelectorAll("button")].find((x) => x.textContent.trim() === "Commit"));
  await b.until(() => /Markers in:/.test(s.text()), "the refusal");
  s.tree = tree(rebase(), [change("a.txt", "staged"), change("b.txt", "staged")]);
  s.reread();
  await b.until(() => /b\.txt/.test(s.text()), "the tree read again");
  assert.match(s.text(), /Markers in:/, "at the same stop it stays");
  s.tree = tree(null);
  s.reread();
  await b.until(() => !s.card(), "the rebase is over");
  await b.settle();
  assert.doesNotMatch(s.text(), /Markers in:/, "and goes with the stop");
});

const markers = (confirm, action) => ({ status: 409, json: { code: "OPERATION_MARKERS", confirm, action, error: `${action} with conflict markers?\nIn:\nguide.md` } });
const markersAreAsked = run(async (s, b) => {
  await s.show(tree(rebase(), [change("guide.md", "staged")]));
  const press = (name) => b.click([...s.dialog().querySelectorAll("button")].find((x) => x.textContent === name) ?? assert.fail(`no button "${name}": ${s.dialog().textContent}`));
  const commits = () => b.calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/projects/p1/git/commit")).map((c) => c.body);
  const answers = [markers("m1", "Commit"), markers("m2", "Commit"), tree(rebase({ state: "s2" }))];
  b.on("POST", /^\/api\/projects\/p1\/git\/commit/, () => answers.shift());
  const field = b.doc.querySelector("textarea");
  Object.getOwnPropertyDescriptor(b.w.HTMLTextAreaElement.prototype, "value").set.call(field, "a guide");
  field.dispatchEvent(new b.w.Event("input", { bubbles: true }));
  await b.settle();
  const commit = () => [...b.doc.querySelectorAll("button")].find((x) => x.textContent.trim() === "Commit" && !x.disabled);
  b.click(commit());
  await b.until(s.dialog, "the question");
  assert.match(s.dialog().textContent, /Commit with conflict markers\?.*guide\.md/s);
  press("Cancel");
  await b.until(() => !s.dialog() && commit(), "closed");
  assert.deepEqual([commits().length, field.value, !!b.doc.querySelector('[role="alert"]')], [1, "a guide", false], "no: nothing sent, the message stays, no error");
  b.click(commit());
  await b.until(s.dialog, "the question again");
  press("Commit anyway");
  await b.until(() => field.value === "", "committed");
  assert.deepEqual(commits().map((c) => c.confirm), [undefined, undefined, "m2"]);
  s.answers.push(markers("m3", "Continue"), tree(null));
  b.click(s.action("continue"));
  await b.until(s.dialog, "the question of continue");
  press("Continue anyway");
  await b.until(() => !s.card(), "continued");
  assert.deepEqual(s.sent().map((x) => x.confirm), [undefined, "m3"]);
});

const oneList = run(async (_s, b) => {
  const { leaf, DE } = b.M;
  assert.deepEqual([...leaf.GIT_OPERATION_KINDS], [...OPERATION_KINDS]);
  assert.deepEqual([...leaf.GIT_OPERATION_ACTIONS], [...OPERATION_ACTIONS]);
  assert.deepEqual(Object.keys(leaf.normGitOperation(rebase())).sort(), [...OPERATION_FIELDS].sort(), "the web reads exactly what is sent");
  assert.deepEqual(leaf.normGitOperation(rebase()), rebase(), "and changes nothing about it");
  const swift = read("mobile/CbaseMobile/Models/GitOperation.swift");
  const pane = read("mobile/CbaseMobile/Code/GitPane.swift");
  assert.match(pane, /amend: kind == \.amend, confirm: confirm\), report: false,\s*refused: \{ committed = [^}]*\}\) \{ loss in\s*self\.operationQuestion = OperationQuestion\(repo: r, action: "commit", loss: loss, again: again\)/, "the app asks at \"Commit\" too, and sends the yes");
  assert.deepEqual([...new Set([...swift.matchAll(/raw\?\["(\w+)"\]/g)].map((m) => m[1]))].sort(), [...OPERATION_FIELDS].sort(), "the app too");
  const server = read("server/backend/electron/server/git-operation.js");
  assert.ok(server.includes('"OPERATION_LOSES"') && swift.includes('"OPERATION_LOSES"') && read("web/src/lib/git-operation.ts").includes('"OPERATION_LOSES"'), "the code of the question");
  for (const p of ["server/backend/electron/server/git-operation.js", "mobile/CbaseMobile/Models/GitOperation.swift", "web/src/lib/git-operation.ts"]) assert.ok(read(p).includes('"OPERATION_MARKERS"'), `${p}: the code of the question about conflict markers`);
  // Every text the computation can give, translated the same way on both sides.
  const keys = new Set();
  for (const kind of OPERATION_KINDS) for (const conflicts of [0, 1, 2, null]) for (const pending of [true, false]) for (const step of [2, null]) for (const onto of ["main", null]) for (const away of [null, "main"]) {
    const op = leaf.normGitOperation(rebase({ kind, conflicts, pending, step, onto, away }));
    for (const w of [leaf.operationTitle(op), leaf.operationProgress(op), leaf.operationHint(op)]) if (w) keys.add(w.key);
    keys.add(leaf.operationName(op));
  }
  assert.ok(keys.size >= 15, `${keys.size} texts`);
  const tables = fs.readdirSync(path.join(repoDir, "mobile/CbaseMobile/Kit")).filter((f) => /^LocDE\w+\.swift$/.test(f)).map((f) => read(`mobile/CbaseMobile/Kit/${f}`)).join("\n");
  for (const k of [...keys, ...leaf.GIT_OPERATION_ACTIONS.map(leaf.actionLabel), ...["commit", "continue", "abort"].map((a) => leaf.yesLabel(a, { markers: true })), "Abort {operation}", "Whether a merge, rebase, cherry-pick or revert is open could not be read: {reason}"]) {
    assert.ok(DE[k], `no German text on the web: ${k}`);
    assert.ok(tables.includes(`${JSON.stringify(k)}: ${JSON.stringify(DE[k])}`), `no or another German text in the app: ${k}`);
  }
  for (const a of ["commit", ...leaf.GIT_OPERATION_ACTIONS]) for (const markers of [true, false]) {
    assert.notEqual(DE[leaf.yesLabel(a, { markers })], DE.Cancel, `the yes to "${a}" reads like the button that only closes the question`);
  }
});

const manyConflicts = run(async (s, b) => {
  const t = tree(rebase({ conflicts: 5 }), [change("a.txt", "conflict"), change("b.txt", "conflict")]);
  t.repos[0].counts = { staged: 5, unstaged: 5, untracked: 0, total: 5, conflicts: 5 };
  await s.show(t);
  await b.until(() => /Merge Changes\s*5/.test(s.text()), "how many there are");
  assert.match(s.text(), /3 more files/);
  assert.doesNotMatch(s.text(), /Staged Changes/);
});

const hangsOnOperation = run(async (s, b) => {
  await s.show(tree(rebase({ conflicts: 1 }), [change("a.txt", "conflict")]));
  assert.match(s.card().textContent, /Rebase of feature onto main.*Step 2 of 5.*abc1234 Second change/s);
  assert.equal(s.action("continue").disabled, true, "waits for the conflict");
  assert.equal(s.action("abort").disabled, false);
  // Everything staged: the last conflict is gone, the rebase is not.
  s.tree = tree(rebase({ conflicts: 0 }), [change("a.txt", "staged")]);
  s.reread();
  await b.until(() => s.action("continue") && !s.action("continue").disabled, "continue is free");
  // A stash whose files conflict is no operation: nothing to abort.
  s.tree = tree(null, [change("a.txt", "conflict")]);
  s.reread();
  await b.until(() => !s.card(), "the card is gone");
  assert.match(s.text(), /Merge Changes/);
  assert.doesNotMatch(s.text(), /Abort/);
  // Not readable: said so, and nothing is offered. A number of conflicts nobody knows is not "none".
  s.tree = tree(undefined, [change("a.txt", "conflict")]);
  s.tree.repos[0].operationError = "sh: no such file";
  s.reread();
  const unknown = await b.until(() => b.doc.querySelector("[data-git-operation-unknown]"), "the state could not be read");
  assert.match(unknown.textContent, /could not be read: sh: no such file/);
  assert.ok(!s.card());
  assert.doesNotMatch(s.text(), /Abort/);
  s.tree = tree(rebase({ conflicts: null }));
  s.reread();
  await b.until(() => s.card(), "the card");
  assert.match(s.card().textContent, /could not be counted/);
  assert.doesNotMatch(s.card().textContent, /No open conflicts/);
});

const sendsWhatIsShown = run(async (s, b) => {
  await s.show(tree(rebase({ actions: ["continue", "abort"] })));
  assert.ok(!s.action("skip"), "skip is not offered");
  s.answers.push(tree(null));
  b.click(s.action("continue"));
  await b.until(() => !s.card(), "done");
  assert.deepEqual(s.sent(), [{ repo: "app", action: "continue", kind: "rebase", state: "s1" }]);
  // A branch was checked out meanwhile: the head names that one, and the only way out is to end the rebase.
  s.tree = tree(rebase({ actions: ["quit"], away: "side", branch: "feature", pending: false }));
  s.tree.repos[0].branch = "side";
  s.reread();
  await b.until(() => s.action("quit"), "the way out");
  assert.ok(!s.action("abort") && !s.action("continue"));
  assert.match(s.card().textContent, /branch side was checked out/);
  assert.match(b.doc.querySelector("[data-git-operation-mark]").parentElement.textContent, /side/);
});

const loses = (confirm, error) => ({ status: 409, json: { code: "OPERATION_LOSES", confirm, loses: {}, error } });
const asksFirst = run(async (s, b) => {
  await s.show(tree(rebase()));
  s.answers.push(loses("c1", "Abort the rebase?\nLost:\na.txt"));
  b.click(s.action("abort"));
  await b.until(s.dialog, "the question");
  assert.match(s.dialog().textContent, /Abort the rebase\?.*Lost:\na\.txt/s);
  b.click([...s.dialog().querySelectorAll("button")].find((x) => x.textContent === "Cancel"));
  await b.until(() => !s.dialog(), "closed");
  await b.settle();
  assert.equal(s.sent().length, 1, "cancel sends nothing");
  s.answers.push(loses("c2", "Abort?\na.txt"), loses("c3", "Abort?\na.txt\nb.txt"), tree(null));
  b.click(await b.until(() => !s.action("abort").disabled && s.action("abort"), "free again"));
  for (const names of [/a\.txt$/, /b\.txt$/]) {
    await b.until(() => names.test(s.dialog()?.querySelector("p")?.textContent ?? ""), `the question ${names}`);
    b.click([...s.dialog().querySelectorAll("button")].find((x) => x.textContent === "Discard work"));
  }
  await b.until(() => !s.card(), "aborted");
  assert.deepEqual(s.sent().slice(1).map((x) => x.confirm), [undefined, "c2", "c3"]);
});

const errorsStay = run(async (s, b) => {
  await s.show(tree(rebase()));
  s.answers.push({ status: 400, json: { error: "pre-commit:\n  line too long" } });
  b.click(s.action("continue"));
  const error = await b.until(() => b.doc.querySelector("[data-git-operation-error]"), "the error");
  assert.equal(error.textContent, "pre-commit:\n  line too long");
  assert.match(error.className, /whitespace-pre-wrap/);
  s.tree = tree(rebase({ state: "s2" }), [change("b.txt", "staged")]);
  s.reread();
  await b.until(() => /b\.txt/.test(s.text()), "the tree read again");
  assert.ok(b.doc.querySelector("[data-git-operation-error]"), "still there");
  s.tree = tree(null);
  s.answers.push({ status: 409, json: { code: "OPERATION_NONE", error: "Nothing is open any more." } });
  b.click(s.action("abort"));
  await b.until(() => !s.card(), "the card goes");
  await b.until(() => /Nothing is open any more\./.test(s.text()), "the reason stays");
});

test("(1) one list of fields, kinds, actions and texts for server, web and app", () => oneList());
test("(2) the card hangs on the operation, not on files in conflict", () => hangsOnOperation());
test("(3) a click sends the operation the view showed", () => sendsWhatIsShown());
test("(4) before work is lost the question stands, and only its yes goes back", () => asksFirst());
test("(5) the text of a failure stays, and a reason without a card too", () => errorsStay());
test("(6) a refused commit is forgotten when the operation has moved on, not before", () => refusalGoes());

test("(7) conflict markers: commit and continue ask, with their own words on the button", () => markersAreAsked());

test("(8) more conflicts than the list holds are said, and none of them is staged", () => manyConflicts());

const SABOTAGES = [
  ["the rows are taken for all conflicts", /never happened: how many there are/, manyConflicts, { "lib/git-bar.ts": [["Math.max(rows, count(counts?.conflicts))", "rows"]] }],
  ["the rest is cut without a word", /3 more files/, manyConflicts, { [BAR]: [["{allConflicts > conflicts.length && ", "{false && "]] }],
  ["commit does not know the question", /the question/, markersAreAsked, { [LEAF]: [['const markers = o.code === "OPERATION_MARKERS";', "const markers = false;"]] }],
  ["the yes of commit is not sent", /deep-equal|never happened/, markersAreAsked, { [BAR]: [["await act(endpoint, { ...body, confirm });", 'await act(endpoint, endpoint === "commit" ? body : { ...body, confirm });']] }],
  ["a no counts as committed", /the message stays/, markersAreAsked, { [BAR]: [["danger: true }))) return false;", "danger: true }))) return true;"]] }],
  ["the button says the plain word", /no button/, markersAreAsked, { [LEAF]: [['action === "commit" ? "Commit anyway"', 'action === "commit" ? "Skip"']] }],
  ["a refused commit stays for good", /goes with the stop/, refusalGoes, { [BAR]: [["useEffect(() => setError(\"\"), [stop]);", ""]] }],
  ["the yes to an abort is called like the button beside it", /reads like the button/, oneList, { [LEAF]: [[' : action === "abort" ? "Discard work"', ""]] }],
  ["a field is dropped", /exactly what is sent/, oneList, { [LEAF]: [["pending: o.pending === true,", ""]] }],
  ["the card hangs on conflicts", /never happened: continue is free/, hangsOnOperation, { [BAR]: [["{op && <GitOperationCard op={op}", "{op && conflicts.length > 0 && <GitOperationCard op={op}"]] }],
  ["not readable is not said", /could not be read/, hangsOnOperation, { [BAR]: [["{repo.operationError && <div", "{false && <div"]] }],
  ["unknown conflicts count as none", /could not be counted/, hangsOnOperation, { [LEAF]: [["if (op.conflicts === null)", "if (false)"]] }],
  ["continue does not wait", /waits for the conflict/, hangsOnOperation, { [CARD]: [[" || (a === \"continue\" && !canContinue(op))", ""]] }],
  ["the state is not sent", /deep-equal/, sendsWhatIsShown, { [BAR]: [["kind: op.kind, state: op.state });", "kind: op.kind });"]] }],
  ["every action has a button", /skip is not offered/, sendsWhatIsShown, { [LEAF]: [["GIT_OPERATION_ACTIONS.filter((a) => sent.includes(a))", "[...GIT_OPERATION_ACTIONS]"]] }],
  ["the head names the rebased branch", /side/, sendsWhatIsShown, { [BAR]: [["(op && !op.away && op.branch)", "(op && op.branch)"]] }],
  ["no question", /the question/, asksFirst, { [BAR]: [["if (!(await question(q.text", "if (false && !(await question(q.text"]] }],
  ["the yes to the first question holds for all", /deep-equal/, asksFirst, { [BAR]: [["confirm = q.confirm;", "confirm ??= q.confirm;"]] }],
  ["the error goes with the next state", /still there/, errorsStay, { [BAR]: [["<GitOperationCard op={op}", "<GitOperationCard key={op.state} op={op}"]] }],
  ["a reason without a card is lost", /the reason stays/, errorsStay, { [BAR]: [["!== \"OPERATION_NONE\") throw e;\n      setError(String((e as Error).message));", "!== \"OPERATION_NONE\") throw e;"]] }],
];
for (const [name, red, check, replace] of SABOTAGES) test(`counter-test: ${name}`, async () => { await assert.rejects(() => check(replace), red); });
