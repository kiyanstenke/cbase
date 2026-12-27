// The seam "accounts" of the web client: lib/api/accounts.ts against the server's contract (account/accounts-contract.js), executed in the bench.
//   (a) every export of the contract is mirrored with its value or named here as the server's own; a new one without a line is red
//   (b) an account, a choice, the refused removal and the `others` of a wait come out of the client with exactly the contract's fields and
//       every value; from a server that says nothing about them the first accounts hold
//   (c) the requests: paths, methods and bodies; the first account is never named, so a server from before goes on answering
//   (d) every route that takes an account in the query is asked with it
//   (e) the fixture server of the UI tests (routes-accounts.mjs) answers with the contract's fields and codes
// iOS: accounts-binding-ios.test.mjs. Counter-tests: a field renamed in the server => (b); a field dropped in the client => (b); the account left out => (d).
//
// Run:  node --test web/test/accounts-binding.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import * as V from "../../server/backend/electron/server/account/accounts-contract.js";
import { routesAccounts } from "../../mobile/test-fixtures/chat-gateway/routes-accounts.mjs";
import { routesDeletion } from "../../mobile/test-fixtures/chat-gateway/routes-deletion.mjs";
import { NEXT, json, workspaceId } from "../../mobile/test-fixtures/chat-gateway/state.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const FILE = "lib/api/accounts.ts", request = globalThis.fetch; // the bench puts its own there
const MIRROR = ["ACCOUNT_FIELDS", "CHOICE_FIELDS", "OTHER_FIELDS", "ACCOUNT_NAME_MAX", "ACCOUNT_CODES", "IN_USE_FIELDS", "REFUSED_FIELDS", "CHOICE_EVENT", "ACCOUNTS_EVENT"];
const ONLY_SERVER = { ACCOUNT_IN_BODY: "the paths stand at their buttons: accounts-ui.test.mjs (2), (4)", ACCOUNT_IN_QUERY: "held in (d)", CHOICE_EVENT_FIELDS: "read off the event: accounts-ui.test.mjs (6), (8)" };
const EXAMPLE = { id: "claude-1a2b3c4d", provider: "claude", first: false, name: "Work", label: "Work!", address: "team@example.com", plan: "team", connected: true, workspaces: ["w1"], running: 2 };
/** The example as this contract names its fields: a renamed one arrives under its new name. */
const sheet = (fields) => Object.fromEntries(fields.map((f) => [f, f in EXAMPLE ? EXAMPLE[f] : "?"]));

const web = async (work, replace) => { const b = await bench({ entry: 'export * from "@/lib/api";', replace }); try { return await work(b.M, b); } finally { await b.close(); } };

const fields = (C = V) => (replace) => web((M) => {
  const got = M.normAccount(sheet(C.ACCOUNT_FIELDS)) ?? {};
  assert.deepEqual([Object.keys(got), got], [[...C.ACCOUNT_FIELDS], sheet(C.ACCOUNT_FIELDS)]);
  assert.equal(M.normAccount({ ...EXAMPLE, provider: "other" }), null);
  const choice = Object.fromEntries(C.CHOICE_FIELDS.map((p) => [p, `${p}-1a2b3c4d`]));
  assert.deepEqual([M.normChoice(choice), M.normChoice(undefined)], [choice, Object.fromEntries(C.CHOICE_FIELDS.map((p) => [p, p]))]);
  const other = Object.fromEntries(C.OTHER_FIELDS.map((f) => [f, `the ${f}`]));
  assert.deepEqual([M.normOthers([other]), M.normOthers(undefined)], [[other], []]);
  const held = { workspaces: [{ id: "w1", name: "Alpha" }], running: [{ chatId: "c1", title: "Nightly" }] };
  assert.deepEqual([Object.keys(held), M.inUseOf(Object.assign(new Error("x"), { code: C.ACCOUNT_CODES.inUse, ...held })), M.inUseOf(new Error("x"))], [[...C.IN_USE_FIELDS], held, null]);
}, replace);

const inQuery = (replace) => web(async (M, b) => {
  b.on("GET", /^\/api\/usage/, () => ({}));
  const id = EXAMPLE.id;
  await Promise.allSettled([M.loadClaudeLimits(id), M.loadOpenRouterCredit(id), M.loadConsumption("claude", "30d", id), M.loadHistory("claude", 30, 0, id), M.api(M.usagePath("/api/usage", id)), M.api(M.usagePath("/api/usage/codex", id))]);
  const asked = b.calls.map((c) => new URL(c.path, "http://x"));
  assert.deepEqual(asked.map((u) => u.pathname).sort(), [...V.ACCOUNT_IN_QUERY].sort());
  assert.deepEqual(asked.filter((u) => u.searchParams.get("account") !== id).map((u) => u.pathname), []);
}, replace);

test("(a) every export of the contract is mirrored or the server's own", () => web((M) => {
  assert.deepEqual(Object.keys(V).sort(), [...MIRROR, ...Object.keys(ONLY_SERVER)].sort());
  for (const k of MIRROR) assert.deepEqual(M[k], V[k], k);
}));
test("(b) every field arrives with its value", () => fields()());
test("(c) paths, methods and bodies", () => web(async (M, b) => {
  const all = [["GET", /^\/api\/accounts$/], ["POST", /./], ["PATCH", /./], ["DELETE", /./], ["PUT", /./], ["GET", /^\/api\/workspaces\//], ["GET", /^\/api\/providers/]];
  for (const [m, re] of all) b.on(m, re, () => ({ accounts: m === "GET" ? undefined : {} }));
  await M.addAccount({ provider: "claude" }); await M.addAccount({ provider: "openrouter", name: "R", apiKey: "or-key-1" });
  await M.changeAccount("codex-1", { name: "" }); await M.removeAccount("codex-1"); await M.chooseAccount("w1", "codex", "codex-1");
  assert.deepEqual(b.calls.map((c) => [c.method, c.path, c.body]), [
    ["POST", "/api/accounts", { provider: "claude" }], ["POST", "/api/accounts", { provider: "openrouter", name: "R", apiKey: "or-key-1" }],
    ["PATCH", "/api/accounts/codex-1", { name: "" }], ["DELETE", "/api/accounts/codex-1", undefined], ["PUT", "/api/workspaces/w1/accounts", { provider: "codex", account: "codex-1" }],
  ]);
  assert.deepEqual([...V.CHOICE_FIELDS.map(M.furtherAccount), M.furtherAccount(EXAMPLE.id)], [undefined, undefined, undefined, EXAMPLE.id]);
  for (const [m, re] of all) b.on(m, re, () => ({ status: 404, json: { error: "unknown route" } }));
  b.on("GET", /^\/api\/providers$/, () => ({ providers: ["the first ones"] }));
  assert.deepEqual([await M.loadAccounts(), await M.loadChoice("gone"), await M.loadProviders("gone")], [[], { claude: "claude", codex: "codex", openrouter: "openrouter" }, { providers: ["the first ones"] }]);
  const no = Object.fromEntries(V.REFUSED_FIELDS.map((f) => [f, `the ${f}`]));
  b.on("GET", /^\/api\/accounts$/, () => ({ accounts: [], refused: [no, {}] }));
  assert.deepEqual(await M.loadSignIns(), { accounts: [], refused: [no] });
  b.on("GET", /^\/api\/accounts$/, () => ({ status: 503, json: { error: "restarting" } }));
  await assert.rejects(M.loadAccounts(), /restarting/, "a failure is no empty list");
}));
test("(d) the routes that take an account are asked with it", () => inQuery());

test("(e) the fixture server says what the contract says", async () => {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), ctx = { req, res, url, path: url.pathname, method: req.method };
    for (const route of [routesAccounts, routesDeletion]) if ((await route(ctx)) !== NEXT) return;
    json(res, 404, { error: "not found" });
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const ask = async (method, path, body) => { const r = await request(`http://127.0.0.1:${server.address().port}${path}`, { method, body: body && JSON.stringify(body) }); return [r.status, await r.json()]; };
  try {
    await ask("POST", "/fixture/accounts", { several: true, running: { "codex-9f8e7d6c": [{ chatId: "c1", title: "Nightly" }] }, connected: { "claude-1a2b3c4d": false } });
    const [, { accounts }] = await ask("GET", "/api/accounts");
    await ask("POST", "/fixture/accounts", { twice: (await ask("POST", "/api/accounts", { provider: "claude" }))[1].account.id });
    const { refused, accounts: after } = (await ask("GET", "/api/accounts"))[1];
    assert.deepEqual([refused.map((r) => Object.keys(r)), after.length], [[[...V.REFUSED_FIELDS]], accounts.length]);
    assert.deepEqual(accounts.map((a) => Object.keys(a)), accounts.map(() => [...V.ACCOUNT_FIELDS]));
    assert.deepEqual(accounts.map((a) => a.id), ["claude", "claude-1a2b3c4d", "codex", "codex-9f8e7d6c", "openrouter", "openrouter-0a1b2c3d"]);
    const [, workspace] = await ask("GET", `/api/workspaces/${workspaceId}`);
    assert.deepEqual(Object.keys(workspace.accounts), [...V.CHOICE_FIELDS]);
    const code = async (...a) => { const [status, r] = await ask(...a); return [status, r.code]; };
    const choose = `/api/workspaces/${workspaceId}/accounts`;
    assert.deepEqual([await code("PUT", choose, { provider: "claude", account: "claude-1a2b3c4d" }), await code("PUT", choose, { provider: "claude", account: "codex" }), await code("DELETE", "/api/accounts/claude"), await code("DELETE", "/api/accounts/none")],
      [[409, V.ACCOUNT_CODES.signedOut], [400, V.ACCOUNT_CODES.unknown], [400, V.ACCOUNT_CODES.first], [404, V.ACCOUNT_CODES.unknown]]);
    const [status, held] = await ask("DELETE", "/api/accounts/codex-9f8e7d6c");
    assert.deepEqual([status, held.code, Object.keys(held).slice(2)], [409, V.ACCOUNT_CODES.inUse, [...V.IN_USE_FIELDS]]);
  } finally { server.closeAllConnections(); await new Promise((r) => { server.close(r); }); }
});

const caught = (e) => e.code === "ERR_ASSERTION" || assert.fail(e);
for (const f of V.ACCOUNT_FIELDS) test(`counter-test: the server calls "${f}" otherwise`, () => assert.rejects(fields({ ...V, ACCOUNT_FIELDS: V.ACCOUNT_FIELDS.map((x) => (x === f ? `${x}2` : x)) })(), caught));
test("counter-test: the client drops a field", () => assert.rejects(fields()({ [FILE]: [['plan: str(r.plan),\n', "plan: \"\",\n"]] }), caught));
test("counter-test: the `others` of a wait lose their label", () => assert.rejects(fields({ ...V, OTHER_FIELDS: ["id", "title"] })(), caught));
test("counter-test: a route is asked without the account", () => assert.rejects(inQuery({ "lib/api/usage.ts": [["new URLSearchParams(account ? { ...query, account } : query)", "new URLSearchParams(query)"]] }), caught));
