// Consumption, amounts and credit with several accounts of a provider (account/usage-report.js, account/openrouter-inquiry.js):
//   (1) consumption counts the account it is asked for; `session` and `week` without one count the first, `30d`, `total` and the history
//       all; a row without an account is the first one's; the answer names what it counted, last
//   (2) an amount is asked for with the key of the account that ran, a dead account holds up nobody, the rows of a removed one are left to
//       the estimate
//   (3) the credit is kept per account
//
// Counter-tests, each seen red:
//   store/account.js: '' not read as the first; usageGroups / usagePerDay without the account     => (1)
//   usage-report.js: `whose` null for every window without an account; `account` left out          => (1)
//   openrouter-inquiry.js: the key of the first for all; one budget for all; rows not cut to the account => (2)
//   usage-report.js: one credit for all                                                            => (3)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { INQUIRIES_PER_RUN, catchUpAmounts } from "../electron/server/account/openrouter-inquiry.js";
import { consumption, forgetCredit, history, openRouterCredit } from "../electron/server/account/usage-report.js";
import { newAccountId } from "../electron/server/providers/accounts.js";
import * as store from "../electron/server/store.js";

const saved = Object.fromEntries(["CBASE_OPENROUTER_OFFLINE", "CBASE_OPENROUTER_BASE", "CODEX_HOME", "HOME"].map((k) => [k, process.env[k]]));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-accounts-usage-"));
delete process.env.CBASE_OPENROUTER_OFFLINE;
Object.assign(process.env, { CBASE_OPENROUTER_BASE: "http://127.0.0.1:9", CODEX_HOME: path.join(dir, "codex"), HOME: dir });
store.initStore(dir);
after(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  fs.rmSync(dir, { recursive: true, force: true });
});
const further = (provider, more) => store.addProviderAccount({ id: newAccountId(provider), ...more }).id;

test("(1) consumption is counted per account, and the answer says whose", () => {
  const work = further("codex");
  for (const [account, output] of [["", 1], ["codex", 10], [work, 100]]) store.addUsageEvent({ provider: "codex", model: "m", output, billing: "subscription", account });
  const counted = (o) => { const { body } = consumption({ provider: "codex", ...o }); return [body.account, body.sums.output, Object.keys(body).at(-1)]; };
  assert.deepEqual(["session", "week", "30d"].map((window) => counted({ window })), [["codex", 11, "account"], ["codex", 11, "account"], [null, 111, "account"]]);
  assert.deepEqual([work, "codex"].map((account) => counted({ window: "session", account })), [[work, 100, "account"], ["codex", 11, "account"]]);
  assert.deepEqual([work, "codex"].map((account) => counted({ window: "30d", account })), [[work, 100, "account"], ["codex", 11, "account"]]);
  const perDay = (account) => { const { body } = history({ provider: "codex", days: 1, offsetMin: 0, account }); return [body.account, body.points[0].output]; };
  assert.deepEqual([perDay(undefined), perDay(work), perDay("codex")], [[null, 111], [work, 100], ["codex", 11]]);
});

test("(2) an amount is asked for with the key of its account; nobody waits for a dead one", async () => {
  store.setOpenRouterAccess({ apiKey: "or-key-1" });
  const work = further("openrouter", { name: "Work", apiKey: "or-key-2" }), gone = further("openrouter", { name: "Gone", apiKey: "or-key-3" });
  const row = (account, generationId) => store.addUsageEvent({ provider: "openrouter", model: "a/b", input: 1, output: 1, account, generationId });
  const dead = Array.from({ length: INQUIRIES_PER_RUN + 5 }, (_, i) => row(i % 2 ? "" : "openrouter", `dead-${i}`));
  const theirs = [row(work, "w-1"), row(work, "w-2")], left = row(gone, "g-1");
  store.deleteProviderAccount(gone);
  const asked = [];
  const retrieval = async (url, { headers }) => {
    const id = new URL(url).searchParams.get("id"), key = headers.Authorization.replace("Bearer ", "");
    asked.push(`${key} ${id.split("-")[0]}`);
    return key === "or-key-2" && id.startsWith("w-") ? new Response(JSON.stringify({ data: { total_cost: 0.5 } })) : new Response("{}", { status: 401 });
  };
  const r = await catchUpAmounts({ retrieval });
  assert.deepEqual(r, { inquired: 2, estimated: 0, retrievals: INQUIRIES_PER_RUN + 2 });
  assert.deepEqual([...new Set(asked)], ["or-key-1 dead", "or-key-2 w"], "each key only for its own rows, nobody asks for the removed account");
  assert.deepEqual([...theirs, dead[0], left].map((id) => store.usageRow(id).cost_usd), [0.5, 0.5, null, null]);
});

test("(3) the credit is each account's own", async () => {
  const work = store.providerAccounts("openrouter").find((a) => !a.first).id, asked = [];
  const retrieval = async (url, { headers }) => { asked.push(headers.Authorization); return new Response(JSON.stringify({ data: { total_credits: headers.Authorization.endsWith("1") ? 10 : 20, total_usage: 1 } })); };
  forgetCredit();
  const rest = async (o) => (await openRouterCredit({ retrieval, ...o })).restUsd;
  assert.deepEqual([await rest(), await rest({ account: work }), await rest(), await rest({ account: work })], [9, 19, 9, 19]);
  assert.equal(asked.length, 4, "/credits and /key, once per account");
});
