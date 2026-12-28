// The settings of a workspace and its deletion, mounted: the works, and what each of them has to notice. Used by workspace-settings.test.mjs, which
// says what they are about, and by the files that run the sabotages beside it (sabotage-parts.mjs).
import assert from "node:assert/strict";
import { bench, chooseWorkspace } from "./component-bench.mjs";
import { sabotageList } from "./sabotage-parts.mjs";

const PAGE = "app/workspaces/page.tsx", PLACES = "components/vault/places.tsx", SHEET = "components/WorkspaceSettings.tsx", TOASTS = "components/ServiceToasts.tsx", GONE = "lib/workspace-gone.ts",
  RAIL = "components/SymbolRail.tsx", API = "lib/api/workspace-deletion.ts", SCOPE = "lib/active-scope.ts";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { ServiceToasts } from "@/components/ServiceToasts";
export { placesText } from "@/components/vault/places";
export { default as Page } from "@/app/workspaces/page";`;
const A = { id: "w1", name: "Alpha", path: "/srv/alpha", projects: [] }, B = { id: "w2", name: "Beta", path: "/srv/beta", projects: [] };
const DELETION = {
  counts: { projects: 2, chats: 12, archivedChats: 4, scheduledJobs: 1, workflows: 0, credentials: 3, importedWebsites: 2 }, running: [], stops: [], terminals: 0, copies: [],
  files: { path: "/srv/alpha", exists: true, deletable: true, code: null, reason: null, containers: true, outside: [] },
};

const REPO = { path: "", branch: "main", remote: true, commits: 0, changes: 0, stashes: 0, ignored: [] }, NOTHING = { unreadable: false, repos: [], loose: [], closed: [] };
const project = (n, projectName, over = {}) => ({ projectId: `p${n}`, projectName, missing: false, ...NOTHING, ...over });

const run = (check, { list = [A, B], url = "http://localhost/workspaces/", before = () => {}, open = "w1" } = {}) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace, url });
  const timer = globalThis.setTimeout, clear = globalThis.clearTimeout, delays = [], notices = new Set();
  globalThis.setTimeout = (f, ms, ...rest) => { const id = timer(f, ms, ...rest); delays.push(ms); if (ms === 9000) notices.add(id); return id; };
  globalThis.clearTimeout = (id) => { notices.delete(id); return clear(id); };
  const s = { list, deletion: structuredClone(DELETION), unsaved: { seen: "s1", projects: [], beside: NOTHING }, answer: null };
  b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
  b.on("GET", /^\/api\/workspaces$/, () => s.list);
  b.on("GET", /^\/api\/workspaces\/(w\d)\/overview$/, (m) => ({ ...s.list.find((w) => w.id === m[1]), projects: [], exists: true, hasClaudeMd: false, agents: [], categories: [], contextCount: 0, varsCount: 0 }));
  b.on("GET", /^\/api\/(chats\?|chat-folders)|\/context\?/, () => []);
  b.on("GET", /^\/api\/workspaces\/(w\d)\/deletion$/, (m) => ({ id: m[1], name: s.list.find((w) => w.id === m[1])?.name, ...s.deletion }));
  b.on("GET", /^\/api\/workspaces\/w\d\/deletion\/files$/, () => s.unsaved);
  b.on("PATCH", /^\/api\/workspaces\/w\d$/, () => ({ ok: true }));
  b.on("DELETE", /^\/api\/workspaces\/(w\d)$/, (m) => { if (s.answer) return s.answer(); s.list = s.list.filter((w) => w.id !== m[1]); return { ok: true }; });
  s.q = (sel) => b.doc.querySelector(sel);
  s.name = () => s.q("[data-workspace-switch]")?.textContent ?? "";
  s.sent = (method) => b.calls.filter((c) => c.method === method && /^\/api\/workspaces\/w\d$/.test(c.path)).map((c) => [c.path, c.body]);
  s.asked = () => b.calls.filter((c) => c.path.endsWith("/deletion")).length;
  s.emit = (evt) => b.stream("/api/events").emit(evt);
  s.closesItself = () => delays.includes(9000); // AUTO_DISMISS_MS of the notices
  s.stopped = () => delays.includes(9000) && notices.size === 0;
  s.toast = () => s.q('[data-toast="workspace"]')?.textContent ?? "";
  s.gear = () => b.until(() => s.q("[data-workspace-settings]"), "the gear");
  s.ask = async () => {
    b.click(await s.gear());
    b.click(await b.until(() => s.q("[data-workspace-delete]"), "the settings"));
    await b.until(() => s.q("[data-workspace-confirm]"), "the question");
  };
  s.now = () => s.q("[data-workspace-delete-now]");
  s.confirm = async (text = "Alpha") => { b.type(s.q("[data-workspace-confirm]"), text); await b.until(() => !s.now().disabled, "the button"); s.now().form.requestSubmit(); };
  b.doc.body.append(Object.assign(b.doc.createElement("div"), { id: "cbase-rail" })); // the frame's column (app/layout.tsx)
  try {
    before(b);
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.Page), b.h(b.M.ServiceToasts)));
    if (open) { await chooseWorkspace(b, open); await b.until(() => s.name().includes(list.find((w) => w.id === open).name), "the workspace"); }
    await check(s, b);
  } finally { globalThis.setTimeout = timer; globalThis.clearTimeout = clear; await b.close(); }
};

const settings = run(async (s, b) => {
  const gear = await s.gear();
  assert.deepEqual([gear.getAttribute("aria-label"), gear.getAttribute("aria-haspopup"), gear.hasAttribute("data-rail")], ["Workspace settings", "dialog", true]);
  b.click(gear);
  await b.until(() => /2 projects · 12 chats/.test(s.q("[data-workspace-contents]")?.textContent ?? ""), "what is in it");
  const field = s.q("[data-workspace-name]"), save = b.button("Save");
  assert.deepEqual([field.value, save.disabled], ["Alpha", true]);
  b.type(field, "  Gamma ");
  await b.until(() => !save.disabled, "a name to save");
  field.form.requestSubmit();
  await b.until(() => /Gamma/.test(s.name()), "the new name in the header");
  assert.deepEqual(s.sent("PATCH"), [["/api/workspaces/w1", { name: "Gamma" }]]);
});
const always = run(async (s, b) => {
  await s.gear();
  b.click(s.q("[data-workspace-settings]"));
  await b.until(() => s.q("[data-workspace-name]"), "the settings");
}, { before: (b) => b.on("GET", /\/overview$/, () => ({ status: 500, json: { error: "disk" } })) });
const byKey = run(async (s, b) => {
  const gear = await s.gear();
  const first = await b.until(() => s.q('[data-rail-key="chats"]'), "the rail");
  first.focus();
  b.key(first, "End");
  assert.equal(b.doc.activeElement?.getAttribute("aria-label"), gear.getAttribute("aria-label"));
});

const deletion = run(async (s, b) => {
  await s.ask();
  assert.deepEqual([...s.q("[data-workspace-losses]").querySelectorAll("li")].map((x) => x.textContent), ["2 projects", "12 chats, 4 of them archived", "1 scheduled job", "3 credentials", "2 imported websites"]);
  assert.match(s.q("[data-workspace-files]").textContent, /stay on the server\.\/srv\/alpha$/);
  assert.deepEqual([s.q('[data-workspace-files] input').checked, s.now().disabled], [false, true]);
  b.type(s.q("[data-workspace-confirm]"), "Alph");
  await b.settle();
  assert.equal(s.now().disabled, true, "another name was enough");
  assert.equal(s.q("[data-workspace-confirm]").closest("label").querySelector('[class*="uppercase"]'), null, "capitals show another name than the one to type");
  await s.confirm();
  await b.until(() => /Beta/.test(s.name()), "another workspace is open");
  assert.deepEqual(s.sent("DELETE"), [["/api/workspaces/w1", { name: "Alpha", machineCopies: false, files: false }]]);
  assert.equal(b.calls.some((c) => c.path.endsWith("/deletion/files")), false, "asked about files nobody wants to delete");
  await b.until(() => !s.q('[role="dialog"]'), "the question closes");
  await b.until(() => /Alpha.*The workspace was deleted/.test(s.toast()), "it is said");
  assert.equal(b.w.localStorage.getItem("cbase-ws"), "w2");
  assert.equal(s.closesItself(), true, "in the window it was deleted from the notice goes by itself");
});
// Several blanks are drawn as one: what is on the screen is the name.
const wide = run(async (s, b) => {
  await s.ask();
  b.type(s.q("[data-workspace-confirm]"), "MyShop");
  await b.settle();
  assert.equal(s.now().disabled, true);
  await s.confirm("My Shop ");
  await b.until(() => s.sent("DELETE").length, "the request");
}, { list: [{ ...A, name: "My  Shop" }, B] });
const last = run(async (s, b) => {
  await s.ask();
  await s.confirm();
  await b.until(() => /No workspace yet/.test(b.doc.body.textContent), "the invitation");
  assert.deepEqual([s.q("[data-workspace-settings]") === null, b.w.localStorage.getItem("cbase-ws")], [true, null]);
}, { list: [A] });

const withFiles = run(async (s, b) => {
  s.deletion.files.outside = [{ id: "p9", name: "Elsewhere", path: "/x" }];
  s.unsaved = { seen: "s1", projects: [
    project(1, "Shop", { repos: [{ ...REPO, commits: 3, stashes: 1 }, { ...REPO, path: "api" }, { ...REPO, path: "web", ignored: [".env", "data"] }], loose: ["plan.md"] }),
    project(2, "Notes", { repos: [{ ...REPO, commits: null }] }),
    project(3, "Asleep", { unreadable: true }),
    project(4, "Loose", { loose: ["a", "b", "c", "d", "e", "f", "g"] }),
    project(5, "Away", { missing: true, loose: null }),
    project(6, "Silent", { loose: null }),
    project(7, "Shut", { repos: [{ ...REPO, commits: 1, ignored: ["1", "2", "3", "4", "5", "6"] }], loose: ["x"], closed: ["db/pgdata"] }),
    project(8, "Old", { repos: [{ ...REPO, ignored: undefined }] }),
    project(9, "Older", { closed: undefined }),
  ], beside: { ...NOTHING, repos: [{ ...REPO, path: "former", remote: false, commits: 2 }, { ...REPO, changes: 1 }], loose: ["notes.md"] } };
  await s.ask();
  b.click(s.q("[data-workspace-files] input"));
  const found = await b.until(() => s.q('[data-only-here="some"]'), "what is only here");
  assert.deepEqual([...found.querySelectorAll("li")].map((x) => x.textContent), ["Shop: 3 commits not pushed, 1 stash", "Shop · web: ignored by git: .env, data", "Shop: plan.md (not under version control)", "Notes: not everything could be checked", "Asleep: could not be checked",
    "Loose: a, b, c, d, e and 2 more (not under version control)", "Silent: not everything could be checked",
    "Shut: 1 commit not pushed, ignored by git: 1, 2, 3, 4, 5 and 1 more", "Shut: x (not under version control), could not be read: db/pgdata", "Old: not everything could be checked", "Older: not everything could be checked",
    "former: 2 commits, no remote", "Alpha: 1 changed file", "Beside the projects: notes.md (not under version control)"]);
  assert.match(s.q("[data-workspace-files]").textContent, /their files stay: Elsewhere/);
  await s.confirm();
  await b.until(() => s.sent("DELETE").length, "the request");
  assert.deepEqual(s.sent("DELETE")[0][1], { name: "Alpha", machineCopies: false, files: true, seen: "s1" });
});
// "Everything git tracks is committed and pushed" only where a repo was read and nothing else is there.
const nothingLost = run(async (s, b) => {
  const says = async (unsaved, sentence) => {
    s.unsaved = unsaved;
    s.emit({ type: "chat_updated", chatId: "c1" });
    await b.until(() => s.q("[data-only-here]")?.textContent.includes(sentence), sentence);
    assert.equal(/Everything git tracks/.test(s.q("[data-only-here]").textContent), sentence.startsWith("Everything"));
  };
  await s.ask();
  b.click(s.q("[data-workspace-files] input"));
  await b.until(() => s.q("[data-only-here]"), "the first answer");
  await says({ seen: "s2", projects: [], beside: NOTHING }, "There is nothing in the folder.");
  await says({ seen: "s3", projects: [project(1, "Shop", { repos: [REPO] })], beside: NOTHING }, "Everything git tracks is committed and pushed.");
  await says({ seen: "s4", projects: [project(1, "Shop", { repos: [REPO] })], beside: { ...NOTHING, unreadable: true } }, "Beside the projects: could not be checked");
  await says({ seen: "s5", projects: [], beside: { ...NOTHING, repos: [{ ...REPO, path: "former" }] } }, "Everything git tracks is committed and pushed.");
  await says({ projects: [project(1, "Shop", { repos: [REPO] })] }, "Beside the projects: could not be checked"); // a server that does not say it
});
const looked = run(async (s, b) => {
  const asked = [];
  b.on("GET", /\/deletion\/files$/, () => new Promise((r) => { asked.push(r); }));
  const reading = (n, commits) => ({ seen: `s${n}`, projects: [project(1, "Shop", { repos: [{ ...REPO, commits }] })], beside: NOTHING });
  await s.ask();
  b.click(s.q("[data-workspace-files] input"));
  b.type(s.q("[data-workspace-confirm]"), "Alpha");
  await b.until(() => asked.length, "the files are asked about");
  await b.settle();
  assert.equal(s.now().disabled, true, "deleted before it was said what is lost");
  asked[0](reading(1, 0));
  await b.until(() => !s.now().disabled && s.q('[data-only-here="none"]'), "the answer");
  // An agent works on while the question stands: two events, two questions, and the button waits for the last answer.
  s.emit({ type: "run", chatId: "c7", running: true });
  await b.until(() => asked.length === 2 && s.now().disabled, "asked again, and locked meanwhile");
  s.emit({ type: "run", chatId: "c7", running: false });
  s.emit({ type: "chat_updated", chatId: "c7" });
  asked[1](reading(2, 1));
  await b.until(() => asked.length === 3, "once more for what came meanwhile");
  await b.settle();
  assert.deepEqual([s.now().disabled, asked.length], [true, 3], "deleted before the newest question was answered");
  asked[2](reading(3, 2));
  await b.until(() => !s.now().disabled && /2 commits not pushed/.test(s.q('[data-only-here="some"]')?.textContent ?? ""), "what it is now");
  s.now().form.requestSubmit();
  await b.until(() => s.sent("DELETE").length, "the request");
  assert.deepEqual(s.sent("DELETE")[0][1], { name: "Alpha", machineCopies: false, files: true, seen: "s3" });
});
// Something changed between the last look and the click: the server says what, and the next request stands for that.
const changedMeanwhile = run(async (s, b) => {
  s.unsaved = { seen: "s1", projects: [project(1, "Shop", { repos: [REPO] })], beside: NOTHING };
  await s.ask();
  b.click(s.q("[data-workspace-files] input"));
  await b.until(() => s.q('[data-only-here="none"]'), "nothing is lost");
  let give;
  b.on("GET", /\/deletion\/files$/, () => new Promise((r) => { give = r; }));
  const now = { seen: "s2", projects: [project(1, "Shop", { repos: [{ ...REPO, commits: 4 }] })], beside: NOTHING };
  s.answer = () => ({ status: 409, json: { error: "The files have changed since you looked.", code: "FILES_CHANGED", unsaved: now } });
  await s.confirm();
  await b.until(() => /have changed since/.test(s.q("[data-workspace-refused]")?.textContent ?? "") && /4 commits not pushed/.test(s.q('[data-only-here="some"]')?.textContent ?? ""), "why, and what it is now, from the refusal itself");
  await b.until(() => give, "read again"); give(now);
  s.answer = null;
  await s.confirm();
  await b.until(() => s.sent("DELETE").length === 2, "the second request");
  assert.equal(s.sent("DELETE")[1][1].seen, "s2");
});
const unreadable = run(async (s, b) => {
  b.on("GET", /\/deletion\/files$/, () => ({ status: 500, json: { error: "git is missing" } }));
  await s.ask();
  b.click(s.q("[data-workspace-files] input"));
  await b.until(() => /git is missing/.test(s.q("[data-workspace-files]").textContent), "why nothing can be said");
  assert.equal(s.q("[data-only-here]"), null);
  await s.confirm();
  await b.until(() => s.sent("DELETE").length, "it goes all the same");
  assert.deepEqual(s.sent("DELETE")[0][1], { name: "Alpha", machineCopies: false, files: true, seen: null });
});
const ends = run(async (s, b) => {
  await s.ask();
  assert.equal(s.q("[data-workspace-stops]"), null, "nothing runs, nothing is said");
  s.deletion.stops = [{ chatId: "c7", chatTitle: "Fix the till", projectId: null, projectName: null, reason: "monitor", text: "A monitor is watching" }, { chatId: "c8", chatTitle: null, projectId: null, projectName: null, reason: "agent", text: "A subagent is working" }];
  s.deletion.terminals = 2;
  s.emit({ type: "chat_updated", chatId: "c7" });
  const said = await b.until(() => s.q("[data-workspace-stops]"), "what is stopped");
  assert.deepEqual([...said.querySelectorAll("li")].map((x) => x.textContent), ["Fix the till · A monitor is watching", "New chat · A subagent is working", "2 terminals"]);
  await s.confirm(); // it holds nothing up
  await b.until(() => s.sent("DELETE").length, "the request");
});
// The page finds the same out from its list a moment later, without the names: they stay.
const leftElsewhere = run(async (s, b) => {
  await s.gear();
  s.emit({ type: "workspace_deleted", workspaceId: "w1", name: "Alpha", projectIds: [], chatIds: [], folderIds: [], leftBehind: ["/srv/alpha/cache (EACCES)"] });
  await b.until(() => /Beta/.test(s.name()), "it left");
  await b.settle();
  assert.match(s.toast(), /Left on the server: \/srv\/alpha\/cache/);
});
const leftBehind = run(async (s, b) => {
  await s.ask();
  await s.confirm();
  await b.until(() => /The workspace was deleted\.$/.test(s.toast()), "said from the list first");
  s.emit({ type: "workspace_deleted", workspaceId: "w1", name: "Alpha", projectIds: [], chatIds: [], folderIds: [], leftBehind: ["/srv/alpha/cache (EACCES)"] });
  await b.until(() => /Left on the server: \/srv\/alpha\/cache \(EACCES\)$/.test(s.toast()), "what stayed");
  assert.equal(b.doc.querySelectorAll('[data-toast="workspace"]').length, 1);
  // Seen on a picture: one line cut it off after "Left on", under the green tick of what is well.
  assert.equal(s.q("[data-toast-body]").className.split(" ").includes("truncate"), false, "what stayed is cut off");
  assert.ok(s.q('[data-toast="workspace"] [data-notice-mark="left"].text-warn'), "marked like something that went well");
  assert.equal(s.stopped(), true, "what stayed goes by itself after a moment");
});
// The stream of the events is away for a moment: the answer names it too.
const leftWithoutEvent = run(async (s, b) => {
  await s.ask();
  s.answer = () => { s.list = [B]; return { ok: true, leftBehind: ["/srv/alpha/cache (EACCES)"] }; };
  await s.confirm();
  await b.until(() => /Alpha.*Left on the server: \/srv\/alpha\/cache \(EACCES\)$/.test(s.toast()), "what stayed");
  await b.until(() => /Beta/.test(s.name()), "it left");
  assert.equal(b.doc.querySelectorAll('[data-toast="workspace"]').length, 1);
});
const MACHINES = [
  { id: "m1", name: "MacBook", connected: true, allowed: true, folders: [{ root: "/m/shop/cart", kind: "copy", projectName: "Shop", state: "ready", unfetched: true, data: ["db", "cache"] }, { root: "/m/own", kind: "folder", projectName: null, state: "ready", unfetched: null }] },
  { id: "m2", name: "Tower", connected: false, allowed: false, folders: [{ root: null, kind: "copy", projectName: "Shop", state: "building", unfetched: false }] },
  { id: "m3", name: "Desk", connected: true, allowed: true, folders: [] },
];
const machines = run(async (s, b) => {
  await s.ask();
  assert.equal(s.q("[data-workspace-machines]"), null, "nothing is there, nothing is said");
  s.deletion.machines = MACHINES.slice(2);
  s.emit({ type: "chat_updated", chatId: "c7" });
  const said = await b.until(() => s.q("[data-workspace-machines]"), "what ends there");
  assert.equal(said.textContent, "The permission to work for this workspace ends on: Desk");
  s.deletion.machines = MACHINES;
  s.emit({ type: "chat_updated", chatId: "c7" });
  await b.until(() => s.q("[data-workspace-machines] li"), "what stays there");
  assert.deepEqual([...s.q("[data-workspace-machines]").querySelectorAll("li")].map((x) => x.textContent), ["Shop: /m/shop/cart · with work that is not on the server · with databases in Docker: db, cache", "Your own folder: /m/own", "Shop: a copy that is not finished"]);
  assert.match(s.q("[data-workspace-machines]").textContent, /^Stays on your machinesMacBookShop.*Tower · not connectedShop.*Nothing is deleted there\..* ends on: MacBook, DeskMove the copies/);
  await s.confirm(); // it holds nothing up
  await b.until(() => s.sent("DELETE").length, "the request");
});
// The copies cbase made go to the trash there: only when ticked, and what that means is said before.
const trash = run(async (s, b) => {
  s.deletion.machines = [{ ...MACHINES[0], folders: MACHINES[0].folders.slice(1) }];
  await s.ask();
  assert.equal(s.q("[data-workspace-trash]"), null, "only a folder of the person's own: nothing to tick");
  s.deletion.machines = MACHINES;
  s.emit({ type: "chat_updated", chatId: "c7" });
  const at = await b.until(() => s.q("[data-workspace-trash]"), "the tick"), tick = at.querySelector("input");
  assert.equal(tick.checked, false, "nobody chose it");
  assert.deepEqual([...at.querySelectorAll("p")].map((x) => x.textContent), ["With work in them that is not on the server: Shop (MacBook)", "Their databases in Docker are deleted, they do not go to the trash: db, cache", "Not connected, it happens at the next contact: Tower"]);
  b.click(tick);
  await b.until(() => s.q("[data-workspace-trash] input").checked, "ticked");
  assert.match(s.q("[data-workspace-machines]").textContent, /^On your machinesMacBook.*Your own folders stay as they are\./);
  assert.doesNotMatch(s.q("[data-workspace-machines]").textContent, /Nothing is deleted there/);
  await s.confirm();
  await b.until(() => s.sent("DELETE").length, "the request");
  assert.deepEqual(s.sent("DELETE")[0][1], { name: "Alpha", machineCopies: true, files: false });
});
const trashAfter = run(async (s, b) => {
  await s.ask();
  await s.confirm();
  s.emit({ type: "workspace_deleted", workspaceId: "w1", name: "Alpha", projectIds: [], chatIds: [], folderIds: [], onMachines: [
    { machine: "Tower", root: "/m/a", unfetched: true, data: [], trash: "later" }, { machine: "MacBook", root: "/m/b", unfetched: false, data: ["db"], trash: "left" }, { machine: "MacBook", root: "/m/c", unfetched: true, data: ["db"], trash: "data" }] });
  await b.until(() => /\nStill on Tower: \/m\/a \(goes to the trash at the next contact; with work that is not on the server\)\nStill on MacBook: \/m\/b \(could not be moved to the trash; with databases in Docker: db\), \/m\/c \(in the trash, its databases stay in Docker: db\)$/.test(s.toast()), "what became of it");
});
const STAYS = [{ machine: "MacBook", root: "/m/shop/cart", unfetched: true }, { machine: "Tower", root: null, unfetched: false }, { machine: "MacBook", root: "/m/own", unfetched: null, data: ["db"] }];
const STILL = /The workspace was deleted\.\nStill on MacBook: \/m\/shop\/cart \(with work that is not on the server\), \/m\/own \(with databases in Docker: db\)\nStill on Tower: a copy that is not finished$/;
const machinesAfter = run(async (s, b) => {
  await s.ask();
  await s.confirm();
  await b.until(() => /The workspace was deleted\.$/.test(s.toast()), "said from the list first");
  s.emit({ type: "workspace_deleted", workspaceId: "w1", name: "Alpha", projectIds: [], chatIds: [], folderIds: [], onMachines: STAYS });
  await b.until(() => STILL.test(s.toast()), "what stayed there");
  assert.equal(s.q("[data-toast-body]").className.split(" ").includes("truncate"), false, "what stayed is cut off");
  assert.equal(s.stopped(), true, "what stayed goes by itself after a moment");
});
const machinesWithoutEvent = run(async (s, b) => {
  await s.ask();
  s.answer = () => { s.list = [B]; return { ok: true, onMachines: STAYS }; };
  await s.confirm();
  await b.until(() => STILL.test(s.toast()), "what stayed there");
});
const kept = run(async (s, b) => {
  s.deletion.files = { ...s.deletion.files, deletable: false, code: "LINK", reason: "The folder is a link." };
  await s.ask();
  const box = s.q("[data-workspace-files] input");
  assert.equal(box.disabled, true);
  assert.match(s.q("[data-workspace-files]").textContent, /The folder is a link\./);
  await s.confirm();
  await b.until(() => s.sent("DELETE").length, "without the files it goes");
  assert.equal(s.sent("DELETE")[0][1].files, false);
});

const holding = run(async (s, b) => {
  s.deletion.running = [{ chatId: "c7", chatTitle: "Fix the till", projectId: "p1", projectName: "Shop", reason: "running", text: "The agent is working" }];
  await s.ask();
  const row = s.q('[data-running="c7"]');
  assert.match(s.q("[data-workspace-running]").textContent, /Fix the till.*Shop · The agent is working/);
  b.type(s.q("[data-workspace-confirm]"), "Alpha");
  await b.settle();
  assert.equal(s.now().disabled, true, "deleted under a running chat");
  const opened = [];
  b.w.addEventListener("cbase-open-chat", (e) => opened.push(e.detail));
  s.deletion.running = [];
  s.emit({ type: "run", chatId: "c7", running: false });
  await b.until(() => !s.q("[data-workspace-running]") && !s.now().disabled, "the run ended");
  s.deletion.running = [{ chatId: "c7", chatTitle: "Fix the till", projectId: null, projectName: null, reason: "running", text: "" }];
  s.emit({ type: "run", chatId: "c7", running: true });
  b.click(await b.until(() => s.q('[data-running="c7"]'), "it runs again"));
  await b.until(() => !s.q('[role="dialog"]'), "out of the way");
  assert.deepEqual([opened, row !== null], [["c7"], true]);
});
const refused = run(async (s, b) => {
  await s.ask();
  s.answer = () => ({ status: 409, json: { error: "A chat has just started." } });
  const before = s.asked();
  await s.confirm();
  await b.until(() => /A chat has just started/.test(s.q("[data-workspace-refused]")?.textContent ?? ""), "the refusal");
  await b.until(() => s.asked() > before, "the state is read again");
  assert.match(s.name(), /Alpha/);
  // Refused because of work: named above with the way there, not said a second time.
  s.deletion.running = [{ chatId: "c7", chatTitle: "Fix the till", projectId: null, projectName: null, reason: "running", text: "A run is active" }];
  s.answer = () => ({ status: 409, json: { error: "Open work in one chat.", open: [{ chatId: "c7" }] } });
  await s.confirm();
  await b.until(() => s.q("[data-workspace-running]") && !s.q("[data-workspace-refused]"), "the work in its place");
  s.deletion.running = [];
  s.emit({ type: "run", chatId: "c7", running: false });
  await b.until(() => !s.q("[data-workspace-running]") && !s.now().disabled, "the work is over");
  assert.equal(s.q("[data-workspace-refused]"), null, "refused because of work that is over");
});
// The connection breaks off, the server goes on: first it says so, then the event of the deletion closes the question.
const lost = run(async (s, b) => {
  await s.ask();
  s.answer = () => { throw new TypeError("network"); };
  await s.confirm();
  await b.until(() => /has not answered yet/.test(s.q("[data-workspace-refused]")?.textContent ?? ""), "no answer");
  s.emit({ type: "workspace_deleted", workspaceId: "w1", name: "Alpha", projectIds: [], chatIds: [], folderIds: [] });
  await b.until(() => !s.q('[role="dialog"]') && /Beta/.test(s.name()), "it was deleted after all");
});

const keys = { "cbase-tab:w1": "chats", "cbase-vars-kind:w1": "logins", "cbase-draft:c1": "half a sentence", "cbase-draft:new:w1:ws": "x", "cbase-code-instance:p1": "main", "cbase-terms:ws:w1": "{}", "cbase-tab:w2": "chats", "cbase-draft:c2": "other", "cbase-lang": "en" };
const elsewhere = run(async (s, b) => {
  let asked = 0; // the desktop app has cookies of its own that were imported for the workspace (client/import/kept.js)
  b.w.cbaseShell = { vault: { open: async () => {}, importsChanged: () => { asked++; } } };
  for (const [k, v] of Object.entries(keys)) b.w.localStorage.setItem(k, v);
  await s.gear();
  s.emit({ type: "workspace_deleted", workspaceId: "w1", name: "Alpha", projectIds: ["p1"], chatIds: ["c1"], folderIds: [] });
  await b.until(() => /Beta/.test(s.name()) && /Alpha.*The workspace was deleted/.test(s.toast()), "it left and says so");
  await b.settle();
  assert.ok(asked > 0, "the app keeps the sign-ins of a workspace that is gone");
  assert.deepEqual(Object.keys(keys).filter((k) => b.w.localStorage.getItem(k) !== null), ["cbase-tab:w2", "cbase-draft:c2", "cbase-lang"]);
  assert.deepEqual([b.w.location.search, b.doc.querySelectorAll('[data-toast="workspace"]').length], ["", 1]);
  assert.equal(s.closesItself(), false, "nobody may be looking at this window: the notice stays");
  b.w.localStorage.setItem("cbase-draft:c1", "written on leaving");
  await chooseWorkspace(b, "w3");
  await b.until(() => b.w.localStorage.getItem("cbase-draft:c1") === null, "what a pane wrote on leaving is forgotten too");
}, { list: [A, B, { ...B, id: "w3", name: "Third" }], url: "http://localhost/workspaces/?ws=w1", open: null });
const bystander = run(async (s, b) => {
  await s.gear();
  s.emit({ type: "workspace_deleted", workspaceId: "w1", name: "Alpha", projectIds: [], chatIds: [], folderIds: [] });
  await b.settle();
  assert.deepEqual([/Beta/.test(s.name()), s.toast()], [true, ""]);
  b.click(s.q("[data-workspace-switch]"));
  await b.until(() => s.q("[data-workspace-menu]"), "the menu");
  assert.deepEqual([...b.doc.querySelectorAll("[data-workspace]")].map((x) => x.dataset.workspace), ["w2"]);
}, { open: "w2" });
const missed = run(async (s, b) => {
  await s.gear();
  s.list = [B];
  s.emit({ type: "init", running: [] });
  await b.until(() => /Beta/.test(s.name()) && /Alpha/.test(s.toast()), "it found out from the list");
});
const oldAddress = run(async (s, b) => {
  await b.until(() => /This workspace no longer exists/.test(b.doc.body.textContent), "what the address means");
  await b.settle();
  assert.deepEqual([b.w.localStorage.getItem("cbase-ws"), s.toast(), s.q("[data-workspace-settings]") === null], [null, "", true]);
}, { url: "http://localhost/workspaces/?ws=w9", open: null, before: (b) => b.w.localStorage.setItem("cbase-ws", "w9") });
// A login whose only workspace was deleted (server/gateway/workspace-gone.js) is allowed nowhere, and the vault says so.
const nowhere = run(async (s, b) => {
  assert.deepEqual([b.M.placesText([], [], (x) => x), b.M.placesText([{ kind: "all", id: "" }], [], (x) => x)], ["Nowhere", "Everywhere"]);
}, { open: null });
const renamed = run(async (s, b) => {
  await s.gear();
  s.emit({ type: "workspace_renamed", workspaceId: "w1", name: "Delta" });
  await b.until(() => /Delta/.test(s.name()), "the new name");
});

/** Name → [the work, by file what is broken so that it has to notice]. Every sabotage on its own: of several at once one alone would do. */
export const CASES = {
  "the gear opens name and contents, and renames": [settings, { [PAGE]: [["? { ...w, name } : w)))}", "? w : w)))}"]], [API]: [["chats: num(c.chats)", "chats: num(c.projects)"]], [RAIL]: [['aria-haspopup={dialog ? "dialog" : undefined}', ""]] }],
  "the gear also without the overview": [always, { [PAGE]: [["{(o || activeWs) && (", "{o && ("]] }],
  "the gear with the arrow keys": [byKey, { [RAIL]: [['querySelectorAll<HTMLButtonElement>("button[data-rail]")', 'querySelectorAll<HTMLButtonElement>("button[data-tab]")']] }],
  "deleting: what goes, under its name, and another workspace opens": [deletion, {
    [SHEET]: [["sameName(typed, workspace.name) &&", "!!typed &&"], ["withFiles ? unsaved.value?.seen ?? null : undefined", "unsaved.value?.seen ?? null"], ["c.archivedChats ?", "false ?"], ["...line(c.importedWebsites ?? 0,", "...line(0,"],
      ['<span className="mb-1.5 block text-[12.5px]', '<span className="mb-1.5 block uppercase text-[12.5px]']],
    [PAGE]: [["if (listRead.value.length) open(listRead.value[0].id); else", "if (!listRead.value.length)"], ["sayWorkspaceGone({ workspaceId: activeId, name });", ""]],
  }],
  "the last one leaves the invitation": [last, { [PAGE]: [["const o = !activeId || (loaded && !activeWs) ? null : overview;", "const o = overview;"]], [SCOPE]: [["if (localStorage.getItem(WS_KEY) === id) localStorage.removeItem(WS_KEY);", ""]] }],
  "a name with several blanks is the name on the screen": [wide, { [SHEET]: [['.replace(/\\s+/g, " ")', ""]] }],
  "with the files: what exists only here": [withFiles, { [SHEET]: [
    ["if (p.unreadable || p.loose === null", "if (p.loose === null"], ["if (p.unreadable || p.loose === null", "if (p.unreadable"], ["p.loose === null || p.closed === null", "p.loose === null"], ['r.ignored === null ? t("not everything could be checked") : ""', 'r.ignored === null ? "" : ""'],
    [" || r.ignored === null", ""], ["r.ignored?.length ?", "false ?"], ["p.closed.length ?", "false ?"],
    ["ofLoose(p.projectId, p.projectName, p);", ""], ['ofLoose("", t("Beside the projects"), work.beside);', ""], ["for (const r of work.beside.repos)", "for (const r of [] as UnsavedRepo[])"], ["names.slice(0, 5)", "names"],
    ["if (p.missing) continue;", ""], ["{withFiles && f.outside.length > 0 &&", "{false &&"], ["withFiles ? unsaved.value?.seen ?? null : undefined", "undefined"]], [API]: [["closed: names(p.closed)", "closed: names(p.closed) ?? []"], ["ignored: names(r.ignored)", "ignored: names(r.ignored) ?? []"]] }],
  "nothing lost is said only where a repo was read": [nothingLost, { [SHEET]: [['{read ? t("Everything git tracks is committed and pushed.") : ', '{true ? t("Everything git tracks is committed and pushed.") : '], ["[work.beside, ...work.projects].some(", "work.projects.some("]],
    [API]: [[" || !Array.isArray(p.repos)", ""]] }],
  "with the files: not before it was looked": [looked, { [SHEET]: [["!looking && ", ""], ["!checking && ", ""], ["Promise.all([load(), loadFiles()])", "Promise.all([load()])"], ["while (u.again) {", "if (u.again) {"]] }],
  "with the files: changed since it was looked": [changedMeanwhile, { [SHEET]: [["if (f.unsaved) unsaved.change(normUnsavedWork(f.unsaved));", ""]] }],
  "with the files: nobody could look": [unreadable, { [SHEET]: [["withFiles ? unsaved.value?.seen ?? null : undefined", "withFiles ? unsaved.value?.seen : undefined"]] }],
  "what is stopped with it": [ends, { [SHEET]: [["{d.stops.length + d.terminals > 0 && (", "{false && ("], ["{d.terminals > 0 && <li>", "{false && <li>"]] }],
  "what stayed on the server, before the page finds out by itself": [leftElsewhere, { [TOASTS]: [["|| (before !== undefined && !left)) return;", ") return;"]] }],
  "what stayed on the server": [leftBehind, { [TOASTS]: [["(before !== undefined && !left)", "before !== undefined"], ["      clearTimeout(timersRef.current.get(id));\n", ""], ["...prev.filter((e) => e.id !== id), {", "...prev, {"], ["&& !left) timers", ") timers"], ["native: false, left,", "native: false, left: false,"], ['e.left ? "whitespace-pre-line [overflow-wrap:anywhere]" : "truncate"', '"truncate"']], [GONE]: [["leftBehind: strings(evt.leftBehind), ", ""]] }],
  "what stayed on the server, from the answer alone": [leftWithoutEvent, { [SHEET]: [["if (leftBehind.length + onMachines.length) sayWorkspaceGone", "if (false) sayWorkspaceGone"]], [API]: [["leftBehind: rows(a?.leftBehind)", "leftBehind: []"]] }],
  "what stays on the machines": [machines, { [SHEET]: [["{d.machines.length > 0 && <OnMachines", "{false && <OnMachines"], ['{x.unfetched && <span', '{false && <span'], ["{!m.connected && <span", "{false && <span"], ["filter((m) => m.allowed)", "filter((m) => m.folders.length)"], ["{holding.length > 0 && <Overline>", "{<Overline>"]],
    [API]: [["machines: rows<WorkspaceMachine>(d.machines)", "machines: rows<WorkspaceMachine>([])"], ["unfetched: truth(x.unfetched), data", "unfetched: null, data"], ["data: names(x.data) ?? [] })),", "data: [] })),"]] }],
  "the copies on the machines to the trash there": [trash, { [SHEET]: [["useState(false), [trash, setTrash] = useState(false)", "useState(false), [trash, setTrash] = useState(true)"], ["{copies.length > 0 && (", "{("], ['m.folders.filter((x) => x.kind === "copy")', "m.folders"],
    ["{unfetched.length > 0 && <p", "{false && <p"], ["{data && <p", "{false && <p"], ["{away && <p", "{false && <p"], ["undefined, withCopies);", "undefined, false);"], ['{trash ? t("On your machines") : ', "{"]], [API]: [["{ name, machineCopies, ...", "{ name, ..."]] }],
  "what became of the way to the trash": [trashAfter, { [TOASTS]: [['x.trash === "data" ? t(', "false ? t("], ['[x.trash === "later" ?', "[false ?"], ['x.trash === "left" ? t(', "false ? t("]], [API]: [['x?.trash === "data" ? x.trash : null', 'x?.trash === "data" ? null : null']] }],
  "what stayed on the machines": [machinesAfter, { [TOASTS]: [["server.length + machines.length > 0", "server.length > 0"], ["          ...stayedOn(machines, t),\n", ""], ["left.filter((x) => x.machine === machine)", "left"], ["x.data.length ?", "false ?"]], [GONE]: [[", onMachines: leftOnMachines(evt.onMachines)", ""]] }],
  "what stayed on the machines, from the answer alone": [machinesWithoutEvent, { [SHEET]: [["leftBehind.length + onMachines.length", "leftBehind.length"], ["leftBehind, onMachines });", "leftBehind });"]], [API]: [["onMachines: leftOnMachines(a?.onMachines)", "onMachines: []"]] }],
  "a folder that stays says why": [kept, { [SHEET]: [["disabled={!f.deletable || busy}", "disabled={busy}"], [": f.reason}", ": null}"]] }],
  "what holds it up, with the way there": [holding, { [SHEET]: [["!d.running.length && ", ""], ["Promise.all([load(), loadFiles()])", "Promise.all([loadFiles()])"], ["if (r.chatId) openCodingChat(r.chatId, workspace.id);", "if (r.chatId) void 0;"], ['if (evt.type === "run" ||', 'if (evt.type === "x" ||']] }],
  "a refusal is shown, the state read again": [refused, { [SHEET]: [["      void look();\n", ""], ["f.message || String(err));", '"");'], ["if (named) { setHeld(false); setError(\"\"); }", ""]] }],
  "a lost answer is no failure": [lost, { [SHEET]: [["f.noAnswer || ", ""], ["useEffect(() => { if (gone && !busy) onDeleted(); }, [gone, busy, onDeleted]);", ""]] }],
  "deleted elsewhere: this window leaves, says so and forgets": [elsewhere, {
    [PAGE]: [["if (gone) changeList((l) => l.filter((w) => w.id !== gone.workspaceId));", "if (gone) void 0;"], ['for (const k of ["ws", "chat", "board"]) u.searchParams.delete(k);', ""], ["useEffect(() => { forgetAllGone(); }, [activeId]);", ""]],
    [GONE]: [['key.split(/[:@|/]/).some((part) => ids.has(part))', "false"], ['key.split(/[:@|/]/).some((part) => ids.has(part))', "true"], ["...strings(gone.chatIds), ", ""]],
    [TOASTS]: [["if (deletedHere.has(gone.workspaceId) && !left) timersRef", "if (!left) timersRef"], ["      importsChanged(window);", ""]],
  }],
  "with another workspace open only the entry goes": [bystander, { [TOASTS]: [["readActiveScope().workspaceId === gone.workspaceId || deletedHere.has(gone.workspaceId)", "true"]] }],
  "an event that was missed": [missed, { [PAGE]: [['else if (evt.type === "init") { void load(); void loadOverview(); }', ""]] }],
  "an address that names a workspace that is gone": [oldAddress, { [PAGE]: [['activeId ? t("This workspace no longer exists") : ', ""], ['forgetPlaces({ workspaceId: activeId, name: "" }); return;', "return;"]] }],
  "a login without a place": [nowhere, { [PLACES]: [['if (!scopes.length) return t("Nowhere");', ""]] }],
  "renamed elsewhere": [renamed, { [PAGE]: [['else if (evt.type === "workspace_renamed")', 'else if (evt.type === "x")']] }],
};
const { add, part, everyPart } = sabotageList("workspace-settings", 3);
export { part, everyPart };
for (const [name, [check, sabotages]] of Object.entries(CASES)) for (const [file, list] of Object.entries(sabotages)) for (const pair of list) add(`${name}: ${pair[0].trim().slice(0, 60)}`, () => check({ [file]: [pair] }));
