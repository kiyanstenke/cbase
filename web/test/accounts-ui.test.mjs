// Several accounts per provider in the web client: the REAL components mounted (fixtures/component-bench.mjs) against a small server that holds
// accounts and the choice of two workspaces.
//   (1) one account per provider: no list in the settings, only "Add account" at a connected one; no section in the workspace settings
//   (2) a sign-in belongs to the account it was opened for: it stays open while another account of the provider is connected and closes when its
//       own is; cancelled, the new account goes again; if that fails it stands in the list as "Not signed in"
//       An account that is connected already: the sign-in closes with the server's sentence, which stays through later readings, and nothing is asked away
//   (3) an OpenRouter key is added with a name; a key that is known is refused with the server's sentence, and what was typed stays
//   (4) signing out one of several asks first and names the workspaces and what runs; the request names the account; a failed one is said
//   (5) a refused removal shows the server's sentence, and each workspace is the way to its settings
//   (6) workspace settings: one line per provider with several; an account that is signed out can be read and not chosen; a refused choice is
//       said and what the server holds stands again; a choice made elsewhere follows
//   (7) at the limit: no other account, no button; one is one click, and what it counts for is named; several are a menu
//   (8) the rings: another account in the workspace, and the old value is gone before the new one is there, also when its answer fails
//   (9) what is left of an account that could not be asked is a dash with the reason, never a number
//   (10) usage: the 30 days begin with all accounts, a window that resets with one account always names one: that of the open workspace, whose
//        ring leads here; the ring says whose it is where there are several
//   (11) with one account "Add account" follows what the card says: there after the first key was stored, gone after the only one signed out
//   (12) another key: the number of the one before goes at once; a change made on another device is measured again
//   (13) the page closed or another sign-in opened: the account created for the sign-in goes as with "Cancel", unless it got through
//   (14) a further Codex account can sign in with a code, where the browser does not come back to this computer
//   (15) the choice of a workspace cannot be read: the section says so and offers another try
// Counter-tests (in memory, each red): the sabotages at the end of this file, one per promise.
//
// Run:  node --test web/test/accounts-ui.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACCOUNTS_EVENT, ACCOUNT_CODES, CHOICE_EVENT } from "../../server/backend/electron/server/account/accounts-contract.js";
import { bench, held } from "./fixtures/component-bench.mjs";

const PAGE = "components/settings/ProviderSettings.tsx", LIST = "components/settings/ProviderAccounts.tsx", HOOKS = "lib/accounts.ts", WORKSPACE = "components/WorkspaceSettings.tsx",
  STRIP = "components/LimitStrip.tsx", NAV = "components/TopNav.tsx", KIT = "components/settings/UsageKit.tsx";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { ProviderSettings } from "@/components/settings/ProviderSettings";
export { WorkspaceSettings } from "@/components/WorkspaceSettings";
export { LimitStrip } from "@/components/LimitStrip";
export { TopNav } from "@/components/TopNav";
export { UsageSubscription } from "@/components/settings/UsageSubscription";
export { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
export { rememberWorkspace } from "@/lib/active-scope";
export { WORKSPACE_SETTINGS_EVENT } from "@/lib/workspace-settings-jump";`;
const LABEL = { claude: "Claude", codex: "Codex", openrouter: "OpenRouter" };
const account = (id, over = {}) => ({ id, provider: id.split("-")[0], first: !id.includes("-"), name: "", label: `${LABEL[id.split("-")[0]]} ${id}`, address: "", plan: "", connected: true, workspaces: [], running: 0, ...over });
const FIRST = [account("claude", { label: "anna@example.com" }), account("codex"), account("openrouter")], WORK = account("claude-1a2b3c4d", { name: "Work", label: "Work" });
const FIRSTS = { claude: "claude", codex: "codex", openrouter: "openrouter" };

const run = (check, list = FIRST) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  const every = globalThis.setInterval, polls = new Set();
  globalThis.setInterval = (f, ms, ...rest) => { const id = every(f, ms, ...rest); if (ms === 2500) polls.add(f); return id; };
  const s = { list: structuredClone(list), choice: { w1: { ...FIRSTS }, w2: { ...FIRSTS } }, made: 0 };
  const changed = () => b.stream("/api/events")?.emit({ type: ACCOUNTS_EVENT });
  b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
  b.on("GET", /^\/api\/accounts$/, () => ({ accounts: s.list, refused: s.refused }));
  b.on("POST", /^\/api\/accounts$/, (_m, body) => { const a = account(`${body.provider}-0000000${++s.made}`, { name: body.name ?? "", label: body.name || "New", connected: body.provider === "openrouter" }); s.list.push(a); changed(); return { status: 201, json: { account: a } }; });
  b.on("PATCH", /^\/api\/accounts\/(.+)$/, (m, body) => { const a = s.list.find((x) => x.id === m[1]); a.name = a.label = body.name; changed(); return { account: a }; });
  b.on("DELETE", /^\/api\/accounts\/(.+)$/, (m) => { s.list = s.list.filter((a) => a.id !== m[1]); changed(); return { ok: true }; });
  b.on("GET", /^\/api\/workspaces$/, () => [{ id: "w1", name: "Alpha", path: "/a", projects: [] }, { id: "w2", name: "Beta", path: "/b", projects: [] }]);
  b.on("GET", /^\/api\/workspaces\/(w\d)$/, (m) => ({ id: m[1], name: "Alpha", path: "/a", projects: [], accounts: s.choice[m[1]] }));
  b.on("GET", /^\/api\/workspaces\/w1\/deletion$/, () => ({ id: "w1", name: "Alpha", counts: { projects: 1, chats: 2 }, running: [], stops: [], copies: [], files: {} }));
  b.on("PUT", /^\/api\/workspaces\/(w\d)\/accounts$/, (m, body) => { s.choose(m[1], body.provider, body.account); return { accounts: s.choice[m[1]], continued: 0 }; });
  b.on("GET", /^\/api\/providers/, () => ({ active: "claude", providers: ["claude", "codex", "openrouter"].map((id) => ({ id, label: LABEL[id], models: [], caps: {}, connected: s.list.some((a) => a.provider === id && a.connected), authMethod: "", defaultModel: "" })) }));
  b.on("GET", /^\/api\/account$/, () => ({ connected: true }));
  b.on("GET", /^\/api\/openrouter$/, () => ({ connected: true, keyMasked: "", onlyWithoutSaving: true, noDataUsage: true, base: "" }));
  b.on("POST", /^\/api\/account\/(codex\/)?connect$/, () => ({ id: "", available: false, error: "no terminal here" }));
  s.choose = (w, provider, id) => { s.choice[w] = { ...s.choice[w], [provider]: id }; b.stream("/api/events")?.emit({ type: CHOICE_EVENT, workspaceId: w, accounts: s.choice[w] }); };
  s.changed = changed;
  /** The question a sign-in asks every 2.5 s, now. */
  s.poll = async () => { await [...polls].at(-1)(); await b.settle(); };
  s.q = (sel) => b.doc.querySelector(sel);
  s.all = (sel) => [...b.doc.querySelectorAll(sel)];
  s.sent = (method, re) => b.calls.filter((c) => c.method === method && re.test(c.path)).map((c) => [c.path, c.body]);
  s.mount = (name, props) => b.render(b.h(b.M.PromptProvider, null, b.h(b.M[name], props)));
  s.settings = async () => { s.mount("ProviderSettings"); await b.until(() => s.q("[data-account-add=claude]"), "the providers with their accounts"); };
  s.workspace = async () => { s.mount("WorkspaceSettings", { workspace: { id: "w1", name: "Alpha", path: "/a", projects: [] }, gone: false, onClose() {}, onRenamed() {}, onDeleted() {} }); await b.until(() => /1 project/.test(s.q("[data-workspace-contents]")?.textContent ?? ""), "the settings"); await b.settle(); };
  s.deed = async (id, label) => { b.click(await b.until(() => s.q(`[data-account="${id}"] [aria-haspopup]`), `the menu of ${id}`)); b.click(await b.until(() => s.all("[role=menuitem]").find((x) => x.textContent.trim() === label), label)); };
  s.go = async () => { await b.until(() => s.q("[data-account-do]") && !s.q("[data-account-do]").disabled, "the button"); s.q("[data-account-sheet]").requestSubmit(); };
  try { await check(s, b); } finally { globalThis.setInterval = every; await b.close(); }
};
const SEVERAL = [...FIRST, WORK];

const single = run(async (s, b) => {
  await s.settings();
  await b.settle();
  assert.deepEqual([s.all("[data-accounts]").length, s.all("[data-account-add]").map((x) => x.dataset.accountAdd)], [0, ["claude", "codex", "openrouter"]]);
  await s.workspace();
  assert.equal(s.all("[data-workspace-accounts], [data-account-choice]").length, 0, "nothing to choose, and a section for it");
});
const signedOutFirst = run(async (s, b) => {
  s.list[1].connected = false;
  await s.settings();
  await b.settle();
  assert.deepEqual(s.all("[data-account-add]").map((x) => x.dataset.accountAdd), ["claude", "openrouter"], "a second one before the first is signed in");
});

const waiting = (s) => s.q("[data-sign-in-cancel]");
const signIn = run(async (s, b) => {
  await s.settings();
  b.click(s.q("[data-account-add=claude]"));
  await b.until(() => waiting(s) && s.sent("POST", /connect$/).length, "the sign-in");
  assert.deepEqual([s.sent("POST", /accounts$/), s.sent("POST", /connect$/)], [[["/api/accounts", { provider: "claude" }]], [["/api/account/connect", { account: "claude-00000001" }]]]);
  await s.poll();
  assert.ok(waiting(s), "closed although only the first account is connected");
  s.list.at(-1).connected = true;
  await s.poll();
  await b.until(() => !waiting(s), "its own account is connected");
  assert.equal(s.all("[data-accounts=claude] [data-account]").length, 2);
});
const cancelled = run(async (s, b) => {
  await s.settings();
  b.click(s.q("[data-account-add=claude]"));
  b.click(await b.until(() => waiting(s), "the sign-in"));
  await b.until(() => s.sent("DELETE", /accounts/).length, "the new account goes");
  assert.deepEqual(s.sent("DELETE", /accounts/), [["/api/accounts/claude-00000001", undefined]]);
  await b.until(() => !s.q("[data-accounts]"), "one account again");
});
const cancelFails = run(async (s, b) => {
  b.on("DELETE", /^\/api\/accounts\//, () => ({ status: 502, json: { error: "restarting" } }));
  await s.settings();
  b.click(s.q("[data-account-add=claude]"));
  b.click(await b.until(() => waiting(s), "the sign-in"));
  await b.until(() => /restarting/.test(b.doc.body.textContent), "the reason");
  assert.match((await b.until(() => s.q('[data-account="claude-00000001"]'), "the account that stayed")).textContent, /Not signed in/);
});

const twice = run(async (s, b) => {
  s.refused = [{ account: "claude-0000000a", error: "of another sign-in" }];
  await s.settings();
  b.click(s.q("[data-account-add=claude]"));
  await b.until(() => waiting(s) && s.sent("POST", /connect$/).length, "the sign-in");
  await s.poll();
  assert.ok(waiting(s), "closed by somebody else's refusal");
  s.list.pop();
  s.refused.push({ account: "claude-00000001", error: "This account is already connected as “anna@example.com”." });
  await s.poll();
  await b.until(() => !waiting(s), "it is over");
  s.changed();
  await b.settle();
  assert.match(s.q("[data-sign-in-refused]")?.textContent ?? "", /already connected as “anna@example\.com”/);
  assert.deepEqual([removed(s), s.all("[data-accounts]").length], [[], 0]);
  b.click(s.q("[data-account-add=claude]"));
  await b.until(() => waiting(s), "the next one");
  assert.equal(s.q("[data-sign-in-refused]"), null, "said of the one before");
});

const addKey = run(async (s, b) => {
  await s.settings();
  b.click(s.q("[data-account-add=openrouter]"));
  await b.until(() => s.q("[data-account-key]"), "name and key");
  b.type(s.q("[data-account-key]"), "or-key-1");
  await b.settle();
  assert.equal(s.q("[data-account-do]").disabled, true, "a key has no address to be named after");
  b.on("POST", /^\/api\/accounts$/, () => ({ status: 409, json: { error: "This key is already connected.", code: ACCOUNT_CODES.known } }));
  b.type(s.q("[data-account-name]"), " Research ");
  await s.go();
  await b.until(() => /already connected/.test(s.q("[data-account-sheet]").textContent), "the refusal");
  assert.deepEqual([s.q("[data-account-key]").value, s.sent("POST", /accounts$/)], ["or-key-1", [["/api/accounts", { provider: "openrouter", name: "Research", apiKey: "or-key-1" }]]]);
});
const rename = run(async (s, b) => {
  await s.settings();
  await s.deed(WORK.id, "Rename");
  b.type(await b.until(() => s.q("[data-account-name]"), "the name"), "Night shift");
  await s.go();
  await b.until(() => /Night shift/.test(s.q(`[data-account="${WORK.id}"]`).textContent) && !s.q("[data-account-sheet]"), "the new name");
  assert.deepEqual(s.sent("PATCH", /accounts/), [[`/api/accounts/${WORK.id}`, { name: "Night shift" }]]);
}, SEVERAL);

const signOut = run(async (s, b) => {
  Object.assign(s.list.at(-1), { workspaces: ["w2"], running: 3 });
  let answer = { ok: false, output: "the command failed" };
  b.on("POST", /^\/api\/account\/logout$/, () => answer);
  await s.settings();
  await s.deed(WORK.id, "Sign out");
  await b.until(() => /Beta/.test(s.q("[data-account-used]")?.textContent ?? ""), "who works with it");
  assert.match(s.q("[data-account-used]").textContent, /Workspaces that use it: Beta.*Running with it now: 3/);
  assert.deepEqual(s.sent("POST", /logout/), [], "signed out before the question was answered");
  await s.go();
  await b.until(() => /the command failed/.test(s.q("[data-account-sheet]").textContent), "the failure");
  answer = { ok: true };
  await s.go();
  await b.until(() => !s.q("[data-account-sheet]"), "done");
  assert.deepEqual(s.sent("POST", /logout/)[1], ["/api/account/logout", { account: WORK.id }]);
}, SEVERAL);
const refusal = run(async (s, b) => {
  b.on("DELETE", /^\/api\/accounts\//, () => ({ status: 409, json: { error: "Still in use.", code: ACCOUNT_CODES.inUse, workspaces: [{ id: "w2", name: "Beta" }], running: [{ chatId: null, title: "Background" }, { chatId: "c1", title: "Nightly" }] } }));
  const asked = [];
  b.w.addEventListener(b.M.WORKSPACE_SETTINGS_EVENT, (e) => { e.preventDefault(); asked.push(e.detail); });
  await s.settings();
  await s.deed(WORK.id, "Remove");
  await b.until(() => s.q("[data-account-do]"), "the question");
  assert.deepEqual(s.sent("DELETE", /accounts/), [], "gone before the question was answered");
  await s.go();
  await b.until(() => /Still in use/.test(s.q("[data-account-sheet]").textContent), "the refusal");
  assert.deepEqual(s.all("[data-account-held] li").map((x) => x.textContent), ["Beta", "Background", "Nightly"]);
  assert.deepEqual(s.all("[data-account-held] button").map((x) => x.textContent), ["Beta", "Nightly"], "work without a chat leads nowhere");
  b.click(s.q("[data-held-workspace]"));
  assert.deepEqual(asked, ["w2"]);
}, SEVERAL);
const firstStays = run(async (s, b) => {
  await s.settings();
  b.click(await b.until(() => s.q('[data-account="claude"] [aria-haspopup]'), "the menu"));
  await b.until(() => s.all("[role=menuitem]").length, "its entries");
  assert.deepEqual(s.all("[role=menuitem]").map((x) => x.textContent.trim()), ["Rename", "Sign out"], "the first account cannot be removed");
}, SEVERAL);

const chosen = (s) => s.q("[data-account-choice]").dataset.accountChoice;
const choose = run(async (s, b) => {
  s.list.push(account("claude-5e6f7a8b", { label: "Old", connected: false }));
  await s.workspace();
  assert.deepEqual(s.all("[data-workspace-account]").map((x) => x.dataset.workspaceAccount), ["claude"]);
  b.click(s.q("[data-account-choice]"));
  const out = await b.until(() => s.q('[data-account-option="claude-5e6f7a8b"]'), "the accounts");
  assert.match(out.textContent, /Old.*signed out/);
  b.click(out);
  await b.settle();
  if (!s.q("[data-account-option]")) b.click(s.q("[data-account-choice]"));
  await b.until(() => s.q("[data-account-option]"), "the menu");
  assert.deepEqual(s.sent("PUT", /accounts/), [], "an account that is signed out was chosen");
  const answer = held();
  b.on("PUT", /^\/api\/workspaces\/w1\/accounts$/, () => answer.promise);
  b.click(s.q(`[data-account-option="${WORK.id}"]`));
  await b.until(() => chosen(s) === WORK.id, "the choice stands at once");
  assert.deepEqual(s.sent("PUT", /accounts/), [["/api/workspaces/w1/accounts", { provider: "claude", account: WORK.id }]]);
  answer.give({ status: 409, json: { error: "This account is signed out.", code: ACCOUNT_CODES.signedOut } });
  await b.until(() => /This account is signed out/.test(b.doc.body.textContent) && chosen(s) === "claude", "refused: said, and what holds stands again");
  s.choose("w2", "claude", WORK.id);
  await b.settle();
  assert.equal(chosen(s), "claude", "the choice of another workspace");
  s.choose("w1", "claude", WORK.id);
  await b.until(() => chosen(s) === WORK.id, "chosen elsewhere");
}, SEVERAL);

const WAIT = { chatId: "c1", kind: "run", provider: "claude", group: "session", label: "session", limitText: "5-hour limit", reason: "reset", gate: false, resetsAt: 9e12, dueAt: 9e12, attempts: 0, probes: 0, createdAt: 1, updatedAt: 1 };
const strip = run(async (s, b) => {
  const picked = [], going = held();
  const show = (others) => s.mount("LimitStrip", { wait: { ...WAIT, others }, threshold: 98, onNow() {}, onAnyway() {}, onAbort() {}, onAccount: (id) => { picked.push(id); return going.promise; } });
  const buttons = () => s.all("[data-limit-strip] button").map((x) => x.textContent.trim());
  show([]);
  await b.until(() => s.q("[data-limit-strip]"), "the strip");
  assert.deepEqual(buttons(), ["Try now", "Cancel"]);
  show([{ id: "claude-1", label: "Work" }, { id: "claude-2", label: "Lab" }]);
  b.click(await b.until(() => s.q("[data-limit-accounts]"), "the menu"));
  await b.until(() => s.all("[data-limit-account]").length === 2, "both");
  assert.match(b.doc.body.textContent, /For all chats of this workspace/);
  show([{ id: "claude-1", label: "Work" }]);
  const one = await b.until(() => s.all("[data-limit-strip] button").find((x) => x.dataset.limitAccount), "one click");
  assert.deepEqual([buttons()[0], one.title], ["Continue with Work", "For all chats of this workspace"]);
  b.click(one); b.click(one);
  await b.until(() => one.disabled, "locked while it runs");
  assert.deepEqual(picked, ["claude-1"]);
  going.give();
});

const ring = (percent) => ({ fiveHour: { utilization: percent, resetsAt: null }, sevenDay: { utilization: null, resetsAt: null }, ring: { group: "session", scope: "", percent, resetsAt: null, windowMinutes: 300, reached: false } });
const rings = run(async (s, b) => {
  b.on("GET", /^\/api\/usage$/, () => ring(37));
  b.M.rememberWorkspace("w1");
  b.render(b.h(b.M.PathnameContext.Provider, { value: "/workspaces" }, b.h(b.M.PromptProvider, null, b.h(b.M.TopNav))));
  await b.until(() => /37/.test(b.doc.body.textContent), "the first account's value");
  const next = held();
  b.on("GET", /^\/api\/usage\?account=/, () => next.promise);
  s.choose("w1", "claude", WORK.id);
  await b.until(() => s.sent("GET", /^\/api\/usage\?/).length, "the other account is asked");
  await b.settle();
  assert.equal(s.sent("GET", /^\/api\/usage\?/)[0][0], `/api/usage?account=${WORK.id}`);
  assert.doesNotMatch(b.doc.body.textContent, /37/, "the value of the account before");
  next.give({ status: 503, json: { error: "the measurement failed" } });
  await b.settle();
  assert.doesNotMatch(b.doc.body.textContent, /37/, "a failed answer brought it back");
  assert.ok(s.sent("GET", /^\/api\/providers\?workspace=w1$/).length, "which providers are connected is a matter of the workspace");
}, SEVERAL);

const left = run(async (s, b) => {
  b.on("GET", /^\/api\/usage$/, () => ring(37));
  b.on("GET", /^\/api\/usage\?account=/, () => ({ status: 503, json: { error: "the measurement failed" } }));
  await s.settings();
  const of = (id) => s.q(`[data-account="${id}"] [data-account-left]`);
  await b.until(() => of("claude") && of(WORK.id), "both");
  assert.deepEqual([of("claude").textContent, of(WORK.id).textContent, /the measurement failed/.test(of(WORK.id).title)], ["63 % left", "—", true]);
}, SEVERAL);

const usage = run(async (s, b) => {
  s.mount("UsageSubscription", { provider: "claude" });
  const filter = await b.until(() => s.q("[data-usage-account]"), "the filter");
  await b.settle();
  assert.deepEqual([filter.dataset.usageAccount, s.all("[data-usage-account] option").map((o) => o.textContent)], ["claude", ["anna@example.com", "Work"]], "a window that resets with one account");
  b.click(b.button("30 days"));
  await b.until(() => s.sent("GET", /window=30d/).length, "the 30 days");
  assert.deepEqual([s.q("[data-usage-account]").dataset.usageAccount, s.sent("GET", /window=30d/).every(([p]) => !/account=/.test(p))], ["all", true]);
  assert.deepEqual(s.all("[data-usage-limits]").map((x) => x.dataset.usageLimits), ["claude", WORK.id]);
}, SEVERAL);

const adds = (s) => s.all("[data-account-add]").map((x) => x.dataset.accountAdd);
const firstKey = run(async (s, b) => {
  let set = false;
  s.list[2].connected = false;
  b.on("GET", /^\/api\/openrouter$/, () => ({ keySet: set, onlyWithoutSaving: true, noDataUsage: true }));
  b.on("PUT", /^\/api\/openrouter$/, () => { set = s.list[2].connected = true; return { keySet: true, onlyWithoutSaving: true, noDataUsage: true }; }); // nobody is told of the only account
  b.on("DELETE", /^\/api\/openrouter$/, () => { set = s.list[2].connected = false; return { keySet: false, onlyWithoutSaving: true, noDataUsage: true }; });
  await s.settings();
  await b.settle();
  assert.deepEqual(adds(s), ["claude", "codex"]);
  b.type(s.q("input[type=password]"), "or-key-1");
  await b.settle();
  s.q("input[type=password]").closest("form").requestSubmit();
  await b.until(() => adds(s).includes("openrouter"), "a second key can be added");
  b.click(s.q("[data-openrouter-remove]"));
  await b.until(() => !adds(s).includes("openrouter"), "no key, no second one");
});
const onlyOneOut = run(async (s, b) => {
  b.on("POST", /^\/api\/account\/logout$/, () => { s.list[0].connected = false; return { ok: true, output: "" }; });
  await s.settings();
  const card = () => s.q("[data-set-provider=claude]");
  b.click([...card().querySelectorAll("button")].find((x) => x.textContent === "Disconnect"));
  await b.until(() => /Not connected/.test(card().textContent) && !adds(s).includes("claude"), "only its own sign-in is offered");
  assert.deepEqual([...card().querySelectorAll("button")].map((x) => x.textContent), ["Connect with Claude"]);
});

const LAB = account("openrouter-1a2b3c4d", { name: "Lab", label: "Lab" });
const otherKey = run(async (s, b) => {
  const credit = (rest) => ({ known: true, restUsd: rest, totalUsd: 1000, consumedUsd: 0, keyLimitUsd: null, keyRestUsd: null, at: 1 });
  let answer = credit(12.3);
  b.on("GET", /^\/api\/usage\/openrouter-credit/, () => answer);
  b.on("PATCH", /^\/api\/accounts\/(.+)$/, () => ({ account: s.list.at(-1) })); // no event yet: the page knows of its own change
  await s.settings();
  const left = () => s.q(`[data-account="${LAB.id}"] [data-account-left]`)?.textContent ?? "";
  await b.until(() => /12\.30/.test(left()), "the credit of the old key");
  const next = held();
  answer = next.promise;
  await s.deed(LAB.id, "Replace key");
  b.type(await b.until(() => s.q("[data-account-key]"), "the key"), "or-key-9");
  await s.go();
  await b.until(() => !s.q("[data-account-sheet]"), "stored");
  await b.settle();
  assert.equal(left(), "", "the number of the key before");
  next.give(credit(900));
  await b.until(() => /900/.test(left()), "the credit of the new one");
  answer = credit(55);
  s.changed(); // another device
  await b.until(() => /55/.test(left()), "measured again");
}, [...FIRST, LAB]);

const removed = (s) => s.sent("DELETE", /accounts/).map(([p]) => p);
const pageGone = run(async (s, b) => {
  await s.settings();
  b.click(s.q("[data-account-add=codex]"));
  await b.until(() => waiting(s), "the sign-in");
  b.render(b.h("div"));
  await b.until(() => removed(s).length, "the new account goes with the page");
  assert.deepEqual([removed(s), s.list.length], [["/api/accounts/codex-00000001"], 3]);
});
const pageGoneEarly = run(async (s, b) => {
  const made = held();
  b.on("POST", /^\/api\/accounts$/, () => made.promise);
  await s.settings();
  b.click(s.q("[data-account-add=codex]"));
  await b.until(() => s.sent("POST", /accounts$/).length, "asked for");
  b.render(b.h("div"));
  await b.settle();
  s.list.push(account("codex-00000001", { connected: false }));
  made.give({ status: 201, json: { account: s.list.at(-1) } });
  await b.until(() => removed(s).length, "made after the page went");
});
const gotThrough = run(async (s, b) => {
  await s.settings();
  b.click(s.q("[data-account-add=codex]"));
  await b.until(() => waiting(s), "the sign-in");
  s.list.at(-1).connected = true;
  const asked = s.sent("GET", /accounts$/).length;
  b.render(b.h("div"));
  await b.until(() => s.sent("GET", /accounts$/).length > asked, "looked once more");
  await b.settle();
  assert.deepEqual([removed(s), s.list.length], [[], 4]);
});
const another = run(async (s, b) => {
  s.list[1].connected = false;
  b.on("GET", /^\/api\/providers/, () => ({ active: "claude", providers: ["claude", "codex"].map((id) => ({ id, label: LABEL[id], models: [], caps: {}, connected: id === "claude", authMethod: "", defaultModel: "" })) }));
  await s.settings();
  b.click(s.q("[data-account-add=claude]"));
  await b.until(() => waiting(s), "the sign-in");
  b.click(b.button("Connect with ChatGPT"));
  await b.until(() => removed(s).length, "the new account goes");
  await b.until(() => s.sent("POST", /connect$/).length === 2, "the other sign-in");
  assert.deepEqual([removed(s), s.sent("POST", /connect$/)[1], Boolean(waiting(s))], [["/api/accounts/claude-00000001"], ["/api/account/codex/connect", {}], true]);
});

const withCode = run(async (s, b) => {
  await s.settings();
  b.click(s.q("[data-account-add=claude]"));
  await b.until(() => waiting(s), "the sign-in");
  assert.equal(s.q("[data-sign-in-code]"), null, "Claude has no such way");
  b.click(waiting(s));
  await b.until(() => !waiting(s) && !s.q("[data-accounts]"), "one account again");
  b.click(s.q("[data-account-add=codex]"));
  b.click(await b.until(() => s.q("[data-sign-in-code]"), "the other way"));
  await b.until(() => s.sent("POST", /codex\/connect$/).length === 2, "it begins anew");
  assert.deepEqual(s.sent("POST", /codex\/connect$/).map(([, body]) => body), [{ account: "codex-00000002" }, { account: "codex-00000002", device: true }]);
  assert.deepEqual([removed(s), s.q("[data-sign-in-code]"), Boolean(waiting(s))], [["/api/accounts/claude-00000001"], null, true]);
});

const ringNames = run(async (s, b) => {
  b.on("GET", /^\/api\/usage$/, () => ring(37));
  b.on("GET", /^\/api\/usage\?account=/, () => ({ ...ring(41), accountLabel: "Work" }));
  b.M.rememberWorkspace("w1");
  b.render(b.h(b.M.PathnameContext.Provider, { value: "/workspaces" }, b.h(b.M.PromptProvider, null, b.h(b.M.TopNav))));
  const claude = () => s.q("[data-usage-ring=claude]");
  await b.until(() => /37/.test(claude()?.textContent ?? ""), "the ring");
  assert.deepEqual([claude().title.split(" limit")[0], claude().getAttribute("aria-label")], ["Claude · 5h", "Open Claude usage"]);
  s.choose("w1", "claude", WORK.id);
  await b.until(() => /41/.test(claude()?.textContent ?? ""), "the other account");
  assert.deepEqual([claude().title.split(" limit")[0], claude().getAttribute("aria-label")], ["Claude (Work) · 5h", "Open Claude (Work) usage"]);
}, SEVERAL);
const usageOfWorkspace = run(async (s, b) => {
  s.choice.w1.claude = WORK.id;
  b.M.rememberWorkspace("w1");
  s.mount("UsageSubscription", { provider: "claude" });
  await b.until(() => s.q("[data-usage-account]")?.dataset.usageAccount === WORK.id, "the account of the workspace");
  await b.until(() => s.all("[data-usage-limits]")[0]?.dataset.usageLimits === WORK.id, "its limits first");
  await b.until(() => s.sent("GET", /window=session/).some(([p]) => p.includes(`account=${WORK.id}`)), "its consumption");
  assert.deepEqual(s.all("[data-usage-account] option").map((o) => o.value), ["claude", WORK.id], "the list keeps its order");
}, SEVERAL);

const choiceUnread = run(async (s, b) => {
  let down = true;
  b.on("GET", /^\/api\/workspaces\/(w\d)$/, () => (down ? { status: 502, json: { error: "restarting" } } : { id: "w1", name: "Alpha", path: "/a", projects: [], accounts: s.choice.w1 }));
  await s.workspace();
  const section = await b.until(() => s.q("[data-workspace-accounts]"), "the section");
  assert.match(section.textContent, /Accounts.*restarting/);
  assert.equal(s.q("[data-account-choice]"), null, "no choice is claimed");
  down = false;
  b.click(b.button("Try again"));
  await b.until(() => s.q("[data-account-choice]"), "the choice");
}, SEVERAL);

const WORKS = {
  "(1) one account per provider: only the button, no list and no section": single, "(1) no second account before the first is signed in": signedOutFirst,
  "(2) a sign-in closes for its own account only": signIn, "(2) a cancelled sign-in takes the new account away": cancelled, "(2) if that fails it stands in the list": cancelFails, "(2) an account that is connected already": twice,
  "(3) a key is added with a name, a known one refused": addKey, "(3) renaming": rename,
  "(4) signing out asks, names who works with it, and says a failure": signOut,
  "(5) a refused removal leads to each workspace": refusal, "(5) the first account has no Remove": firstStays,
  "(6) the choice of a workspace": choose, "(7) the strip at the limit": strip, "(8) the rings drop the value of the account before": rings,
  "(9) what could not be asked is a dash with its reason": left, "(10) usage names the account where a window belongs to one": usage,
  "(10) the rings say whose they are": ringNames, "(10) usage begins with the account of the open workspace": usageOfWorkspace,
  "(11) the first key, and it can have a second": firstKey, "(11) the only account signed out": onlyOneOut, "(12) another key, another number": otherKey,
  "(13) the page closes during a sign-in": pageGone, "(13) … before the account was there": pageGoneEarly, "(13) … and the sign-in got through": gotThrough, "(13) another sign-in in its place": another,
  "(14) a code for a further Codex account": withCode, "(15) the choice cannot be read": choiceUnread,
};
for (const [name, work] of Object.entries(WORKS)) test(name, () => work());

const SABOTAGES = [
  ["(1) the list and the section stand with one account as well", single, { [HOOKS]: [["mine.length > 1 ?", "mine.length > 0 ?"]] }],
  ["(1) a second account is offered to a provider nobody is signed in to", signedOutFirst, { [PAGE]: [["add: several.length || one?.connected ?", "add: several.length || one ?"]] }],
  ["(2) `connected` of the provider ends the sign-in", signIn, { [PAGE]: [["mine ? mine.connected : !furtherAccount(connecting.account) && ", ""]] }],
  ["(2) nobody hears of the refusal", twice, { [PAGE]: [["if (no) { setConnecting(null); setRefused(no.error);", "if (no) { setConnecting(null);"]] }],
  ["(2) any refusal ends it", twice, { [PAGE]: [["now?.refused.find((r) => r.account === connecting.account)", "now?.refused[0]"]] }],
  ["(2) the cancelled account stays", cancelled, { [PAGE]: [["if (!c?.fresh) return;\n    try {", "return;\n    try {"]] }],
  ["(2) a removal that failed is not said", cancelFails, { [PAGE]: [["try { await letGo(c); } catch (e) { setError(String((e as Error).message)); }", "try { await letGo(c); } catch { /* nobody hears it */ }"]] }],
  ["(3) a key without a name", addKey, { [LIST]: [['const nameNeeded = deed === "add" || ', "const nameNeeded = "]] }],
  ["(3) the name is not sent", rename, { [LIST]: [["{ name: name.trim() });\n    else if", "{ name: account.label });\n    else if"]] }],
  ["(4) the request signs out the first account", signOut, { [PAGE]: [["JSON.stringify(account ? { account } : {}) });\n    if (r.ok", "JSON.stringify({}) });\n    if (r.ok"]] }],
  ["(5) who holds the account is not shown", refusal, { [LIST]: [["setHeld(inUseOf(err));", ""]] }],
  ["(5) the first account can be removed", firstStays, { [LIST]: [["{!a.first && <><MenuSeparator />", "{<><MenuSeparator />"]] }],
  ["(6) an account that is signed out can be chosen", choose, { [WORKSPACE]: [["disabled={!a.connected || !!way}", "disabled={!!way}"]] }],
  ["(6) a refused choice is not said", choose, { [WORKSPACE]: [["catch (e) { setError(String((e as Error).message || e)); }\n    await reread();", "catch { /* nobody hears it */ }\n    await reread();"]] }],
  ["(6) the choice of another workspace counts", choose, { [HOOKS]: [["if (evt.type === CHOICE_EVENT && evt.workspaceId === workspaceId) change(", "if (evt.type === CHOICE_EVENT) change("]] }],
  ["(7) the button stands without another account", strip, { [STRIP]: [["{others.length === 1 && (", "{others.length < 2 && ("], ["perform(() => onAccount(others[0].id))} disabled={running} data-limit-account={others[0].id}", "perform(() => onAccount(others[0]?.id))} disabled={running} data-limit-account={others[0]?.id}"], ["{ name: others[0].label })", "{ name: others[0]?.label })"]] }],
  ["(7) what the choice counts for is not named", strip, { [STRIP]: [["title={scope} ", ""]] }],
  ["(8) the ring keeps the last value", rings, { [NAV]: [["      setUsage(null);\n    };", "    };"]] }],
  ["(8) the ring asks the first account", rings, { [NAV]: [['usagePath("/api/usage", furtherAccount(claudeAccount))', '"/api/usage"']] }],
  ["(9) what could not be asked is not said", left, { [LIST]: [["value ? value.left : reason ?", "value ? value.left : false ?"]] }],
  ["(10) all accounts in a window that belongs to one", usage, { [KIT]: [['const oneOnly = window === "session" || window === "week";', "const oneOnly = false;"]] }],
  ["(10) the ring does not say whose it is", ringNames, { [NAV]: [["${account ? ` (${account})` : \"\"}", ""]] }],
  ["(10) usage begins with the first account", usageOfWorkspace, { [KIT]: [["several.find((a) => a.id === choice?.[provider]) ?? several[0]", "several[0]"]] }],
  ["(11) the list is not read again after the first key", firstKey, { [PAGE]: [["await (apiKey ? reread() : load());", "await load();"]] }],
  ["(11) … after its removal", firstKey, { [PAGE]: [["await removeOpenRouterKey(); await reread();", "await removeOpenRouterKey(); await load();"]] }],
  ["(11) … after the only one signed out", onlyOneOut, { [PAGE]: [["failed = String((e as Error).message); });\n      await reread();", "failed = String((e as Error).message); });\n      await load();"]] }],
  ["(12) the number of the old key stays", otherKey, { [PAGE]: [["if (sheet.deed === \"key\") setKeys((n) => n + 1); ", ""]] }],
  ["(12) a change elsewhere is not measured", otherKey, { [LIST]: [["read.current = account; void load();", "read.current = account;"]] }],
  ["(13) the page takes nothing along", pageGone, { [PAGE]: [["leave(open.current);", ""]] }],
  ["(13) an account made after the page went stays", pageGoneEarly, { [PAGE]: [["if (a && !here.current) return", "if (false) return"]] }],
  ["(13) one that got through is removed", gotThrough, { [PAGE]: [["if (mine && !mine.connected) await", "if (mine) await"]] }],
  ["(13) another sign-in leaves it behind", another, { [PAGE]: [["if (open.current && open.current.account !== account) void endSignIn();", ""]] }],
  ["(14) the code is not asked for", withCode, { "components/AuthLoginConsole.tsx": [["...(code ? { device: true } : {})", ""]] }],
  ["(14) the button at every provider", withCode, { [PAGE]: [["connecting.provider === \"codex\" && furtherAccount", "furtherAccount"]] }],
  ["(15) nobody is told", choiceUnread, { [WORKSPACE]: [["(!choice && !read.reason)", "!choice"]] }],
];
for (const [what, work, replace] of SABOTAGES) test(`counter-test ${what}`, () => assert.rejects(work(replace), (e) => e.code === "ERR_ASSERTION" || /^never happened/.test(e.message) || assert.fail(e), `unnoticed: ${what}`));
