// The accounts as a whole: a real server in a process of its own, everything over its routes, and three fakes behind a front that looks for its login
// as the real CLIs do (accounts-together-harness.mjs). What is compared is the login each start found, the key each request brought, and what stands
// in the database — not what the server says it gave.
//   (1) two workspaces with other accounts of all three providers at the same time: chats, child chats and their children, subagents, workflow agents,
//       scheduled jobs, one-off calls, hooks, terminals. Every start finds BOTH logins of its workspace, also the one of the CLI it is not; every
//       booking names the account of its workspace; the numbers per account add up to the sum
//   (2) a limit of one account per provider holds up its own workspace alone; what waits stands through a hard end of the server; the choice at one
//       provider lets everything go on there that waits for it — chats, a child chat, a scheduled job, a subagent — and nothing at the others;
//       booked to the account that ran
//   (3) an account in use is not removed, signed out it stops its workspace with a sentence and nothing takes its place, signed in again the same
//       chat goes on; removed, its folders are gone and its numbers stay
//   (4) one account each: the logins, the environment and the rows know nothing of accounts
//
// Counter-tests, each seen red:
//   account-environment.js: the first account for the CLI the run is not                       => (1)
//   devtools/code-route.js: a new shell with process.env                                       => (1)
//   engine.js: `account` left out of the request; do-run.js: left out of the booking           => (1)
//   account-switch.js: the rows of every provider; agents.js wakeAtAccount: nobody             => (2)
//   auto-continue.js: the line without `switched`                                              => (2)
//   accounts.js accountFor: the first account where the chosen one is signed out               => (3)
//   running.js signedOutText: always ""; accounts-routes.js remove: what runs is not looked at => (3)
//   account-environment.js: a CODEX_HOME for the first account too                             => (4)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { MODEL, PROVIDERS, plan } from "./chat-tree-harness.mjs";
import { LOGIN, TYPED, together } from "./accounts-together-harness.mjs";

const say = (word) => [["say", word]];
const agent = (p, prompt = "Look.") => ["tool", "cbase_agent", { name: "look", description: "look", prompt, model: MODEL[p] }];
const workflow = (p) => ["tool", "cbase_dynamic_workflow", { script: `export const meta = { name: 'w', description: 'w', phases: [{ title: 'One' }] }\nreturn await agent('Look.', { model: '${MODEL[p]}', label: 'look' });\n` }];
const child = (p, title, steps) => ["tool", "cbase_child_chat", { action: "start", title, model: MODEL[p], task: plan([...steps, ["report", "done", title], ["say", title]]) }];
const next = { claude: "codex", codex: "openrouter", openrouter: "claude" };
const distinct = (list) => [...new Set(list.map((x) => JSON.stringify(x)))].sort().map((x) => JSON.parse(x));
const first = { claude: "claude", codex: "codex", openrouter: "openrouter" };
const rows = (db, sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a).map((r) => ({ ...r })); } finally { d.close(); } };
const texts = async (ok, id, role) => (await ok("GET", `/api/chats/${id}/log`)).filter((m) => m.role === role).map((m) => m.text);

/** A second account of every provider, chosen by the workspace "south"; the workspace of the harness ("workspace") stays on the first ones. */
async function twoWorkspaces({ ws, workspace, add, choose }) {
  const south = await workspace("south"), work = {};
  for (const p of PROVIDERS) { work[p] = await add(p, "Work"); await choose(south.id, p, work[p]); }
  return {
    work, south, north: ws,
    sides: [
      { ws, folder: "/workspace", login: LOGIN, account: first },
      { ws: south, folder: "/south", login: { claude: `placeholder-${work.claude}`, codex: `placeholder-${work.codex}`, openrouter: "placeholder-Work" }, account: work },
    ],
  };
}

test("(1) two workspaces, two accounts of each provider, everything at the same time", () => together(async (ctx) => {
  const { ok, call, chatIn, write, starts, engine, db, terminal, waitForQuiet, model, calls, turns } = ctx;
  const { sides, work } = await twoWorkspaces(ctx);
  await ok("PUT", "/api/agent-models", { key: "title", provider: "claude", model: model("claude") });
  await ok("PUT", "/api/agent-hooks", { hooks: [{ event: "SessionStart", command: TYPED }, { event: "SubagentStop", command: TYPED }] });
  for (const side of sides) {
    side.leads = await Promise.all(PROVIDERS.map((p) => chatIn(side.ws.id, p, `Lead ${p}`, { ultracode: true })));
    side.small = await Promise.all(PROVIDERS.map((p) => chatIn(side.ws.id, p, `Small ${p}`)));
    side.untitled = await ok("POST", "/api/chats", { workspaceId: side.ws.id, provider: "claude", model: model("claude"), permissionMode: "bypassPermissions" });
    side.jobs = await Promise.all(PROVIDERS.map((p) => ok("POST", `/api/workspaces/${side.ws.id}/scheduled`, { instructions: plan(say("OCCURRENCE")), cadence: "daily", plan: { clockTime: "22:00" }, timeZone: "UTC", provider: p, model: model(p), permissionMode: "bypassPermissions" })));
  }
  const before = starts().length;
  await Promise.all(sides.flatMap((side) => [
    ...PROVIDERS.map((p, i) => write(side.leads[i].id, [agent(next[p]), workflow(next[next[p]]), child(next[p], "Kid", [child(next[next[p]], "Grandkid", [])]), ["say", "LED"]])),
    ...[...side.small, side.untitled].map((c) => write(c.id, say("x"))),
    ...side.jobs.map(({ job }) => ok("POST", `/api/workspaces/${side.ws.id}/scheduled/${job.id}/run`)),
  ]));
  await waitForQuiet();
  assert.deepEqual(calls().filter((c) => c.error).map((c) => c.text), []);

  const ran = starts().slice(before).filter((s) => s.what === "run" || s.what === "typed");
  for (const side of sides) {
    const here = ran.filter((s) => s.at.endsWith(side.folder));
    for (const cli of ["claude", "codex"]) assert.ok(here.filter((s) => s.what === "run" && s.cli === cli).length >= 8, `${side.folder}: ${cli}: ${here.length}`);
    assert.ok(here.some((s) => s.what === "typed"), "the hooks have run");
    assert.deepEqual(distinct(here.map((s) => [s.claude, s.codex])), [[side.login.claude, side.login.codex]], side.folder);
  }
  // The one-off calls (the title) run in a folder of their own: one per workspace, and none with a mixture.
  const elsewhere = ran.filter((s) => !sides.some((side) => s.at.endsWith(side.folder)));
  assert.deepEqual(distinct(elsewhere.map((s) => [s.claude, s.codex])), sides.map((s) => [s.login.claude, s.login.codex]).sort(), JSON.stringify(elsewhere));
  assert.equal(engine.requests.length, engine.keys.length);
  for (const side of sides) {
    const mine = engine.keys.filter((_, i) => JSON.stringify(engine.requests[i]).includes(side.ws.path));
    assert.ok(mine.length >= 6, `${side.folder}: ${mine.length} requests`);
    assert.deepEqual(distinct(mine), [side.login.openrouter]);
  }
  assert.ok(turns().some((t) => t.sub) && turns().length > 30, `${turns().length} turns`);

  // A shell of the workspace, and one that belongs to a chat.
  for (const side of sides) {
    for (const body of [{}, { tag: `chat:${side.leads[2].id}` }]) {
      const { claude, codex } = await terminal(`/api/workspaces/${side.ws.id}/terminal`, body);
      assert.deepEqual([claude, codex], [side.login.claude, side.login.codex]);
    }
  }
  // A compaction is a one-off call of the chat's own provider: one workspace after the other, to tell them apart.
  for (const side of sides) {
    const n = starts().length, k = engine.keys.length;
    await Promise.all(side.small.map((c) => call("POST", `/api/chats/${c.id}/compact`, {})));
    await waitForQuiet();
    const now = starts().slice(n).filter((s) => s.what === "run");
    assert.deepEqual([...new Set(now.map((s) => s.cli))].sort(), ["claude", "codex"]);
    assert.deepEqual(distinct(now.map((s) => [s.claude, s.codex])), [[side.login.claude, side.login.codex]]);
    assert.deepEqual(distinct(engine.keys.slice(k)), [side.login.openrouter]);
  }

  // What was booked: every row names the account of its workspace (the fake Claude reports no tokens), and the parts make up the sum.
  const booked = rows(db, "SELECT e.provider, e.account, e.kind, e.source, c.workspace_id AS w FROM usage_events e LEFT JOIN chats c ON c.id = e.chat_id");
  for (const side of sides) {
    for (const p of ["codex", "openrouter"]) {
      const own = booked.filter((r) => r.w === side.ws.id && r.provider === p);
      assert.deepEqual([...new Set(own.map((r) => `${r.kind}${r.source && ` ${r.source}`}`))].sort(), ["main", "main once", "sub"], `${side.folder} ${p}`);
      assert.deepEqual([...new Set(own.map((r) => r.account || p))], [side.account[p]]);
    }
  }
  for (const p of ["codex", "openrouter"]) {
    const sums = async (account) => { const r = await ok("GET", `/api/usage/consumption?provider=${p}&window=${p === "codex" ? "30d" : "total"}${account ? `&account=${account}` : ""}`); return [r.account, r.sums.output]; };
    const [all, one, two] = [await sums(""), await sums(p), await sums(work[p])];
    assert.deepEqual([all[0], one[0], two[0]], [null, p, work[p]]);
    assert.ok(one[1] > 0 && two[1] > 0);
    assert.equal(all[1], one[1] + two[1]);
  }
}));

test("(2) a limit of one account holds up its own workspace; across a hard end of the server the choice lets all of it go on", () => together(async (ctx) => {
  const { ok, chatIn, write, kid, starts, engine, db, crash, limit, usage, asked, choose, waitForTruthy, waitForQuiet, model } = ctx;
  const { north, south, work } = await twoWorkspaces(ctx);
  usage(LOGIN.claude, 100);
  usage(`placeholder-${work.claude}`, 4);
  const lead = await chatIn(north.id, "openrouter", "Lead"); // the tree stands before the limit is there
  await write(lead.id, say("OPEN"));
  const agentLead = {};
  for (const p of ["claude", "codex"]) agentLead[p] = await chatIn(north.id, "openrouter", `Agent of ${p}`);
  await waitForQuiet();

  const words = { claude: "You've hit your weekly limit. Try again in 48 hours.", codex: "You've hit your usage limit. Try again in 7200s.", openrouter: "-" };
  for (const p of ["claude", "codex"]) limit(LOGIN[p], words[p]);
  const waiting = { claude: [], codex: [], openrouter: [] };
  // A subagent at this provider: its chat runs at OpenRouter and is not held up itself.
  const parked = () => rows(db, "SELECT provider FROM subagents WHERE state = 'parked'");
  for (const p of ["claude", "codex"]) await write(agentLead[p].id, [agent(p), ["say", "STARTED"]]);
  await waitForTruthy(() => parked().length === 2, "both agents parked");
  for (const p of ["claude", "codex"]) {
    const chat = await chatIn(north.id, p, `Chat ${p}`);
    await write(chat.id, say("CHAT-DONE"));
    const child1 = await kid(lead.id, `Kid ${p}`, [["report", "done", `REPORT-${p}`], ["say", "KID-DONE"]], { model: MODEL[p] });
    const { job, chat: jobChat } = await ok("POST", `/api/workspaces/${north.id}/scheduled`, { instructions: plan(say("JOB-DONE")), cadence: "daily", plan: { clockTime: "22:00" }, timeZone: "UTC", provider: p, model: model(p), permissionMode: "bypassPermissions" });
    await ok("POST", `/api/workspaces/${north.id}/scheduled/${job.id}/run`);
    waiting[p].push([chat.id, "CHAT-DONE"], [child1.id, "KID-DONE"], [jobChat.id, "JOB-DONE"]);
  }
  limit(LOGIN.openrouter, words.openrouter);
  const poor = await chatIn(north.id, "openrouter", "Chat openrouter");
  await write(poor.id, say("CHAT-DONE"));
  waiting.openrouter.push([poor.id, "CHAT-DONE"]);

  const wait = async (id) => (await ok("GET", `/api/chats/${id}/auto-continue`)).wait;
  const all = PROVIDERS.flatMap((p) => waiting[p].map(([id, word]) => ({ p, id, word })));
  for (const w of all) await waitForTruthy(() => wait(w.id), `${w.p} waits: ${w.word}`);
  assert.deepEqual((await wait(poor.id)).others.map((o) => o.id), [work.openrouter]);
  assert.deepEqual([...new Set(asked())], [LOGIN.claude], "the provider was asked about the account at its limit, and about no other");

  // The neighbour works meanwhile, at all three.
  const done = async (id, word) => (await texts(ok, id, "assistant")).includes(word);
  for (const p of PROVIDERS) {
    const c = await chatIn(south.id, p, `South ${p}`);
    await write(c.id, [agent(next[p]), ["say", "SOUTH-DONE"]]);
    await waitForTruthy(() => done(c.id, "SOUTH-DONE"), `south, ${p}`);
    assert.equal(await wait(c.id), null);
  }

  // The server dies hard. What waits, waits; nothing of it is tried.
  await crash();
  await waitForTruthy(() => parked().length === 2, "the agents stand parked again");
  for (const w of all) assert.ok(await wait(w.id), `${w.p} still waits: ${w.word}`);

  const open = new Set(all.map((w) => w.p));
  // OpenRouter last: the reports of the child chats and of the agents wake their chats there, and those wait for the same credit by then.
  const woken = [lead, agentLead.claude, agentLead.codex];
  for (const p of ["codex", "claude", "openrouter"]) {
    if (p === "openrouter") for (const c of woken) await waitForTruthy(() => wait(c.id), `${c.title} waits with its report`);
    const n = starts().length, k = engine.keys.length;
    const { continued, accounts } = await choose(north.id, p, work[p]);
    open.delete(p);
    assert.equal(continued, waiting[p].length + (p === "openrouter" ? woken.length : 1), `${p}: the chats and the agent`);
    assert.equal(accounts[p], work[p]);
    for (const [id, word] of waiting[p]) await waitForTruthy(() => done(id, word), `${p} goes on: ${word}`);
    if (p !== "openrouter") await waitForTruthy(() => !parked().some((a) => a.provider === p), `the agent of ${p}`);
    for (const w of all) if (open.has(w.p)) assert.ok(await wait(w.id), `${w.p} waits on while ${p} has changed`);
    const own = starts().slice(n).filter((s) => s.cli === p && s.what === "run" && s.at.endsWith("/workspace"));
    if (p === "openrouter") assert.ok(engine.keys.slice(k).includes("placeholder-Work") && !engine.keys.slice(k).includes(LOGIN.openrouter));
    else assert.deepEqual(distinct(own.map((s) => s[p])), [`placeholder-${work[p]}`]);
    const [id] = waiting[p][0];
    const said = (await texts(ok, id, "limit")).map((t) => JSON.parse(t));
    assert.deepEqual(said.filter((l) => l.switched === "account").map((l) => [l.kind, l.attempts]), [["retry", 1]], "the line both clients head “Account changed”");
  }
  await waitForQuiet();
  assert.deepEqual((await ctx.reports(lead.id)).map((r) => r.text).sort(), ["REPORT-claude", "REPORT-codex"]);

  // Booked to the account that ran: in the north now the second one, without a row of the first after the limit.
  const [codexChat] = waiting.codex[0], [orChat] = waiting.openrouter[0];
  for (const [id, account] of [[codexChat, work.codex], [orChat, work.openrouter]]) {
    assert.deepEqual(distinct(rows(db, "SELECT account FROM usage_events WHERE chat_id = ?", id).map((r) => r.account)), [account]);
  }
  const weekly = async (account) => (await ok("GET", `/api/usage${account ? `?account=${account}` : ""}`)).sevenDay.utilization;
  assert.deepEqual([await weekly(""), await weekly(work.claude)], [100, 4]);
}));

test("(3) signing out and removing an account in use", () => together(async (ctx) => {
  const { ok, call, chatIn, write, starts, engine, gate, signIn, terminal, waitForTruthy, waitForQuiet, choose, dataRoot, turns } = ctx;
  const { south, work } = await twoWorkspaces(ctx);
  const chats = {};
  for (const p of PROVIDERS) { chats[p] = await chatIn(south.id, p, `Chat ${p}`); await write(chats[p].id, say("ONE")); }
  await waitForQuiet();
  const list = async () => Object.fromEntries((await ok("GET", "/api/accounts")).accounts.map((a) => [a.id, a]));
  const seen = await list();
  assert.deepEqual([seen[work.claude].address, seen[work.claude].plan, seen[work.claude].connected, seen.claude.address], [`placeholder-${work.claude}@example.com`, "max", true, "placeholder-claude@example.com"]);
  assert.ok(!JSON.stringify(seen).includes("placeholder-Work"), "no key in an answer");

  // Something runs with it and a workspace has chosen it: both are named, nothing is touched.
  await write(chats.codex.id, [["gate", "hold"], ["say", "TWO"]]);
  await gate.reached("hold");
  const no = await call("DELETE", `/api/accounts/${work.codex}`);
  assert.deepEqual([no.status, no.body.code, no.body.workspaces.map((w) => w.id), no.body.running], [409, "ACCOUNT_IN_USE", [south.id], [{ chatId: chats.codex.id, title: "Chat codex" }]]);
  await choose(south.id, "codex", "codex");
  const running = await call("DELETE", `/api/accounts/${work.codex}`);
  assert.deepEqual([running.status, running.body.workspaces, running.body.running.length], [409, [], 1], "chosen by nobody, but it still runs");
  await choose(south.id, "codex", work.codex);
  gate.open("hold");
  await waitForTruthy(async () => (await texts(ok, chats.codex.id, "assistant")).includes("TWO"), "ends on its account");
  await waitForQuiet();

  // Signed out: a sentence, and no login takes its place, not even in a shell.
  await ok("POST", "/api/account/logout", { account: work.claude });
  await ok("POST", "/api/account/codex/logout", { account: work.codex });
  assert.deepEqual([(await list())[work.claude].connected, (await list()).claude.connected], [false, true]);
  for (const p of ["claude", "codex"]) {
    const n = starts().length;
    await write(chats[p].id, say("NEVER"));
    await waitForQuiet();
    // On a Mac the login of Claude lies in the keychain and no file says that it is gone: there the CLI starts, finds none and says so itself.
    const ran = starts().slice(n).filter((s) => s.what === "run");
    assert.deepEqual(distinct(ran.map((s) => [s.cli, s.claude])), p === "claude" && process.platform === "darwin" ? [["claude", "none"]] : [], "nothing was started, or nothing with a login");
    assert.ok(!(await texts(ok, chats[p].id, "assistant")).includes("NEVER"));
    const log = await ok("GET", `/api/chats/${chats[p].id}/log`);
    assert.ok(log.some((m) => (ran.length ? /Not logged in/ : /signed out|abgemeldet/).test(m.text)), JSON.stringify(log.slice(-2)));
  }
  const { claude, codex } = await terminal(`/api/workspaces/${south.id}/terminal`);
  assert.deepEqual([claude, codex], ["none", "none"]);
  await write(chats.openrouter.id, say("STILL"));
  await waitForQuiet();
  assert.ok((await texts(ok, chats.openrouter.id, "assistant")).includes("STILL"), "the third provider is not touched by it");

  // Signed in again: the same chat, the same session, the same account.
  for (const p of ["claude", "codex"]) {
    signIn(work[p]);
    const session = turns().filter((t) => t.p === p).at(-1);
    await write(chats[p].id, say("AGAIN"));
    await waitForTruthy(async () => (await texts(ok, chats[p].id, "assistant")).includes("AGAIN"), `${p} goes on`);
    await waitForQuiet();
    assert.equal(starts().filter((s) => s.cli === p && s.what === "run").at(-1)[p], `placeholder-${work[p]}`);
    assert.ok(turns().at(-1).resume, `${p}: the session is kept ${JSON.stringify(session?.resume)}`);
  }

  // Removed: its folders are gone, a choice finds it no longer, its numbers stay, and the chat goes on with the account chosen now.
  const total = async () => (await ok("GET", "/api/usage/consumption?provider=codex&window=30d")).sums.output;
  const sum = await total();
  for (const p of PROVIDERS) {
    await choose(south.id, p, p);
    await ok("DELETE", `/api/accounts/${work[p]}`);
    const r = await call("PUT", `/api/workspaces/${south.id}/accounts`, { provider: p, account: work[p] });
    assert.deepEqual([r.status, r.body.code], [400, "UNKNOWN_ACCOUNT"]);
  }
  for (const folder of ["account-logins", "account-config"]) assert.deepEqual(fs.readdirSync(path.join(dataRoot, "data", folder)), []);
  assert.deepEqual(Object.keys(await list()), PROVIDERS);
  assert.equal((await call("GET", `/api/usage/consumption?provider=codex&window=30d&account=${work.codex}`)).status, 404);
  assert.equal(await total(), sum);
  for (const p of PROVIDERS) await write(chats[p].id, say("LAST"));
  await waitForQuiet();
  for (const p of PROVIDERS) assert.ok((await texts(ok, chats[p].id, "assistant")).includes("LAST"), p);
  assert.deepEqual([starts().filter((s) => s.cli === "codex" && s.what === "run").at(-1).codex, engine.keys.at(-1)], [LOGIN.codex, LOGIN.openrouter]);
}));

test("(4) one account each: nothing knows of accounts", () => together(async (ctx) => {
  const { ok, ws, chatIn, write, starts, engine, db, terminal, waitForQuiet, dataRoot } = ctx;
  for (const p of PROVIDERS) await write((await chatIn(ws.id, p, `Lead ${p}`)).id, [agent(next[p]), child(next[next[p]], "Kid", []), ["say", "LED"]]);
  await waitForQuiet();
  await terminal(`/api/workspaces/${ws.id}/terminal`);
  const list = (await ok("GET", "/api/accounts")).accounts;
  assert.deepEqual(list.map((a) => [a.id, a.first, a.name, a.workspaces]), PROVIDERS.map((p) => [p, true, "", [ws.id]]));
  assert.deepEqual(distinct(starts().filter((s) => s.what !== "other").map((s) => [s.claude, s.codex])), [[LOGIN.claude, LOGIN.codex]]);
  assert.deepEqual(distinct(engine.keys), [LOGIN.openrouter]);
  assert.deepEqual(["account-logins", "account-config"].filter((f) => fs.existsSync(path.join(dataRoot, "data", f))), []);
  for (const t of ["provider_accounts", "workspace_accounts", "session_accounts"]) assert.equal(rows(db, `SELECT count(*) AS n FROM ${t}`)[0].n, 0, t);
}));
