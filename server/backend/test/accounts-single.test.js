// An installation with one account per provider notices nothing of accounts — on the real server, with a fake of each provider:
//   (1) every start (chat, subagent at another provider) is given the account of ITS provider and its workspace; the environment the CLIs
//       get is the server's own; afterwards no table of accounts has a row, and no booking names anything but the first account
//   (2) what is offered to agents in every system prompt is the same byte for byte, whatever workspace asks
//   (3) and the counterpart: with a second account the start is given the one the workspace has chosen, in the chat and in a subagent
//       of a chat at another provider
//
// Counter-tests, each seen red:
//   agents.js: the account of the CHAT's provider                                                    => (1), (3)
//   do-run.js / agents.js: `account` or `workspaceId` left out of the spec; the provider instead of accountFor => (1) or (3)
//   codex.js cleanCodexEnv: CODEX_HOME written; claude.js cleanClaudeEnv: an empty CLAUDE_SECURESTORAGE_CONFIG_DIR => (1)
//   noteSeen / setAccountKind: a row for the first account                                            => (1)
//   index.js agentHosts: the account or its name in the list                                          => (2)
//   account-environment.js: a value for a first account                                               => (2)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { PROVIDER } from "../electron/server/account/usage-contract.js";
import { accountEnvironment } from "../electron/server/providers/account-environment.js";
import { newAccountId } from "../electron/server/providers/accounts.js";
import { agentHosts, getConnector, registerConnector } from "../electron/server/providers/index.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { MODEL, withProviders } from "./chat-tree-harness.mjs";

const VARS = ["CODEX_HOME", "CLAUDE_SECURESTORAGE_CONFIG_DIR"];
const values = () => VARS.map((v) => process.env[v] ?? "unset");

/** Every CLI start is written down with the two values of its environment, every spec with its account. */
async function watched(root, run) {
  for (const [cli, variable] of [["claude", "CLAUDE_BIN"], ["codex", "CODEX_BIN"]]) {
    const wrapper = path.join(root, `watch-${cli}`);
    fs.writeFileSync(wrapper, `#!/bin/sh\nprintf '%s\\n' "${cli}|${VARS.map((v) => `\${${v}-unset}`).join("|")}" >> "${root}/starts.txt"\nexec "${process.env[variable]}" "$@"\n`);
    fs.chmodSync(wrapper, 0o755);
    process.env[variable] = wrapper; // the harness puts both back
  }
  const real = PROVIDER.map(getConnector), specs = [];
  const note = (id, spec) => specs.push({ provider: id, account: spec.account, workspaceId: spec.workspaceId });
  for (const c of real) {
    // The loop engine takes the connector, not a runChat: there the first look at the model of the spec stands for the start.
    if (c.runChat) registerConnector({ ...c, runChat: (a) => { note(c.id, a.spec); return c.runChat(a); } });
  }
  try { await run(specs); } finally { for (const c of real) registerConnector(c); }
}
const distinct = (list) => [...new Set(list.map((x) => JSON.stringify(x)))].map((x) => JSON.parse(x));
const agent = (provider) => ["tool", "cbase_agent", { name: "look", description: "look", prompt: "Look.", model: MODEL[provider] }];

test("(1) one account: each start carries the first account of its own provider, the environment is untouched, nothing is written", () => withProviders(async ({ root, ws, chatAt, write, turns, calls, waitForQuiet }) => {
  await watched(root, async (specs) => {
    const next = { claude: "codex", codex: "openrouter", openrouter: "claude" };
    for (const p of PROVIDER) {
      await write((await chatAt(p)).id, [agent(next[p]), ["say", "done"]]);
      await waitForQuiet();
    }
    assert.deepEqual(calls().filter((c) => c.error).map((c) => c.text), []);
    const ran = turns().map((t) => `${t.p}${t.sub ? " agent" : ""}`);
    for (const p of PROVIDER) for (const kind of [p, `${p} agent`]) assert.ok(ran.includes(kind), `${kind} ran: ${ran}`);
    assert.deepEqual(distinct(specs).sort((a, b) => a.provider.localeCompare(b.provider)), ["claude", "codex"].map((p) => ({ provider: p, account: p, workspaceId: ws.id })));
    const starts = fs.readFileSync(path.join(root, "starts.txt"), "utf8").trim().split("\n");
    assert.deepEqual([...new Set(starts)].sort(), ["claude", "codex"].map((cli) => [cli, ...values()].join("|")));
    for (const t of ["provider_accounts", "workspace_accounts", "session_accounts"]) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n, 0, t);
    const booked = db.prepare("SELECT DISTINCT provider, account FROM usage_events").all();
    assert.deepEqual([...new Set(booked.map((r) => r.provider))].sort(), ["codex", "openrouter"], "they have booked (the fake Claude reports no tokens)");
    assert.deepEqual(booked.filter((r) => r.account !== "" && r.account !== r.provider), []);
  });
}));

test("(2) one account: what agents are offered and what their children get does not know of accounts", () => withProviders(async ({ ws }) => {
  const offer = agentHosts();
  assert.deepEqual(offer.map((h) => h.id), [...PROVIDER]);
  assert.equal(JSON.stringify(agentHosts(ws.id)), JSON.stringify(offer));
  for (const h of offer) assert.deepEqual(Object.keys(h), h.id === "openrouter" ? ["id", "label", "catalog", "models"] : ["id", "label", "models"]);
  for (const own of PROVIDER) assert.deepEqual(accountEnvironment(ws.id, null, { provider: own, account: own }), {});
  assert.deepEqual(accountEnvironment(ws.id), {});
}));

test("(3) several accounts: the start carries the chosen one of its provider, in the chat and in an agent elsewhere", () => withProviders(async ({ root, ws, chatAt, write, turns, engine, waitForQuiet }) => {
  const { id: work } = store.addProviderAccount({ id: newAccountId("openrouter"), name: "Work", apiKey: "or-key-2" });
  store.setWorkspaceAccount(ws.id, "openrouter", work);
  const or = getConnector("openrouter"), seen = [];
  await watched(root, async (specs) => {
    // OpenRouter as a CLI of its own: only so the spec is seen where a connector takes it.
    registerConnector({ ...or, caps: { ...or.caps, ownsAgentLoop: true }, runChat: async ({ spec, onEvent }) => {
      seen.push([spec.account, spec.workspaceId]);
      onEvent({ type: "result", result: "ok", session_id: "or-1" });
      return { code: 0, sessionId: "or-1", resultText: "ok", stderr: "" };
    } });
    await write((await chatAt("openrouter")).id, [["say", "x"]]);
    await waitForQuiet();
    await write((await chatAt("claude")).id, [agent("openrouter"), ["say", "done"]]);
    await waitForQuiet();
    assert.deepEqual(seen, [[work, ws.id], [work, ws.id]], JSON.stringify(turns().map((t) => t.p)));
    assert.deepEqual(distinct(specs), [{ provider: "claude", account: "claude", workspaceId: ws.id }], "the chat itself stays on its own");
    assert.ok(engine);
  });
}));
