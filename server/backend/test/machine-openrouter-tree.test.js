// OpenRouter in a tree of chats and agents on a connected machine: beside itself, below Claude and Codex and above them, in child chats, jobs and workflows.
//
// SABOTAGE (each seen red):
//   · agent.js without the way for a model that works on the server: the agent does not begin
//   · engine-run.js that does not stop the clock of an agent while its machine is away: it counts as stalled
//   · belongings.js that brings the session of the CLI home as well for a turn of OpenRouter
//   · engine-run.js that leaves the paths of the history as they are here: the model is told a path that does not exist there
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { machineOnline } from "../electron/server/machines/channel.js";
import { advanceStallClock, agentsOf } from "../electron/server/runs/agents.js";
import { coreWithoutTurn } from "../electron/server/runs/do-run.js";
import * as store from "../electron/server/store.js";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, newRepo, read, withProject } from "./machine-code-bench.mjs";
import { bash, lastOf, modelOf, resultsIn, systemOf, withEngineThere } from "./machine-openrouter-bench.mjs";

const ofAgent = (request) => systemOf(request).includes("You are a SUBAGENT");
const OPENROUTER = "openrouter::m1";
let calls = 0;
const call = () => ({ parentToolUseId: `beside-${++calls}` });
const starts = (b, purpose) => b.machine.frames().filter((f) => f.t === "start" && f.purpose === purpose);
const away = async (b) => { b.wire.cut(); await b.waitForTruthy(() => !machineOnline(MACHINE), "the machine is away"); };

/** The model of an agent: one command that notes where it is, then its report. The model of the chat: `first`, then "done". */
const byRole = (first, command = "pwd > agent.txt; echo looked") => {
  let begun = false;
  return async (request) => {
    if (ofAgent(request)) return Object.keys(resultsIn(request)).length ? { text: `REPORT ${Object.values(resultsIn(request)).at(-1)}` } : { tools: [bash(typeof command === "function" ? await command() : command)] };
    if (begun) return null;
    begun = true;
    return first;
  };
};

test("an agent of OpenRouter below a chat of OpenRouter works there, and its report lies there", () => {
  const rounds = byRole({ tools: [["mcp__cbase__cbase_agent", { description: "Look around", prompt: "Look" }]] });
  return withEngineThere(rounds, async (b) => {
    await b.send("Delegate");
    const report = await b.waitForTruthy(() => b.seen.find((r) => !ofAgent(r) && /REPORT looked/.test(lastOf(r))), "the report");
    assert.equal(read(b.folder, "agent.txt").trim(), fs.realpathSync(b.folder));
    assert.ok(!JSON.stringify(b.seen).includes(b.dataRoot), "no path of the server");
    const [file] = /[^\s<>"\\]+\/outputs\/agents\/[^\s<>"\\]+/.exec(lastOf(report)) || [];
    assert.match(fs.readFileSync(file || "none", "utf8"), /REPORT looked/);
    await b.over();
    await b.machine.forgotten();
  });
});

for (const provider of ["claude", "codex"]) {
  test(`below a chat of ${provider} it works there too, and its session stays with ${provider}`, () => withEngineThere(byRole(null), async (b) => {
    await b.send("Delegate");
    await b.reached(1);
    await agentsOf(b.chat.id).start({ prompt: "Look", description: "Look", model: OPENROUTER }, call());
    const report = await b.waitForTruthy(() => b.orders()[1] || b.seen.length > 1 && read(b.folder, "agent.txt"), "the agent works");
    assert.ok(report);
    assert.equal(read(b.folder, "agent.txt").trim(), fs.realpathSync(b.folder));
    b.open(1);
    await b.waitForTruthy(() => b.orders().find((o) => /REPORT looked/.test(o.text)), "its report");
    b.open(2);
    await b.over();
    const mirror = path.join(b.dataRoot, "data", "machines", MACHINE, provider);
    await b.waitForTruthy(() => fs.existsSync(mirror) && fs.readdirSync(mirror, { recursive: true }).some((n) => n.endsWith(".jsonl")), "its session has come home");
    await b.send("Go on");
    await b.reached(3);
    assert.ok(b.orders()[2].resume, "the session of the chat goes on");
    b.open(3);
    await b.over();
  }, { provider, inProcess: true }));
}

test("above agents of Claude and Codex: each works there", () => {
  let n = 0;
  return withEngineThere((r) => (ofAgent(r) || n++ ? null : { tools: [["mcp__cbase__cbase_agent", { description: "A", prompt: "Look A", model: "claude::claude-haiku-4-5-20251001" }], ["mcp__cbase__cbase_agent", { description: "B", prompt: "Look B", model: "codex::gpt-5.6-sol" }]] }), async (b) => {
    await b.send("Delegate");
    const started = await b.waitForTruthy(async () => { const c = await b.calls(); return c.length === 2 && c.every((x) => x.result) && c; }, "both are started");
    for (const c of started) assert.equal(c.isError, false, c.result);
    await b.waitForTruthy(() => b.orders().length === 2, "both agents");
    for (const o of b.orders()) assert.equal(o.cwd, fs.realpathSync(b.folder));
    b.open(1); b.open(2);
    for (const k of [1, 2]) await b.waitForTruthy(() => b.seen.some((r) => JSON.stringify(r.messages).includes(`part ${k}.2`)), `the report of ${k}`);
    await b.over();
  });
});

test("an agent whose machine goes away does not stall; its command counts once; stopped, it ends at once", () => {
  let b;
  const names = ["one", "two"], thought = Promise.withResolvers();
  return withEngineThere(byRole(null, async () => { const n = names.shift(); if (n === "one") await thought.promise; return `echo ran >> ${n}.count; ${b.gate(n)}; echo ${n}-over`; }), async (bench) => {
    b = bench;
    const core = coreWithoutTurn(b.chat.id);
    const row = (id) => store.subagentsOf(b.chat.id).find((a) => a.agentId === id);
    const first = await core.start({ prompt: "Look", description: "Look" }, call());
    await b.asked(1);
    await away(b);
    advanceStallClock(24 * 3_600_000);
    b.wire.mend();
    thought.resolve();
    await b.reached("one");
    await away(b);
    b.open("one");
    b.wire.mend();
    await b.waitForTruthy(() => row(first.agentId)?.status === "completed", "it is done");
    assert.equal(read(b.folder, "one.count"), "ran\n");
    const second = await core.start({ prompt: "Look", description: "Look" }, call());
    await b.reached("two");
    await away(b);
    await b.call("POST", `/api/chats/${b.chat.id}/agents/${second.agentId}/stop`, {}).catch(() => core.stop(second.agentId));
    await b.waitForTruthy(() => !["running", "waiting"].includes(row(second.agentId)?.status), "it has ended");
    b.wire.mend();
    await b.over();
    await b.machine.forgotten();
  }, { inProcess: true });
});

test("the agents of a workflow work there", () => {
  let approved = false;
  const source = "export const meta = { name: 'two', description: 'two steps' };\nconst a = await agent('First'); const c = await agent('Second'); return { a, c };";
  const rounds = (r) => {
    const said = lastOf(r);
    if (/Go$/.test(said) && !approved) { approved = true; return { tools: [["mcp__cbase__cbase_dynamic_workflow", { script: source }]] }; }
    if (r.messages.some((m) => m.tool_calls?.some((c) => c.function.name.endsWith("cbase_dynamic_workflow")))) return null; // the chat
    return Object.keys(resultsIn(r)).length ? { text: said } : { tools: [bash(`pwd >> flow.txt; echo ${/Second/.test(said) ? "second" : "first"}`)] };
  };
  return withEngineThere(rounds, async (b) => {
    await b.send("With ultracode: Go"); // the word starts it without a card, so the answer names the script
    const [made] = await b.waitForTruthy(async () => { const c = await b.calls(); return c[0]?.result && c; }, "the answer of the tool");
    assert.ok(!made.result.includes(b.dataRoot), "the answer names no path of the server");
    const { scriptPath } = JSON.parse(made.result);
    assert.match(fs.readFileSync(scriptPath, "utf8"), /name: 'two'/, "the script it names lies there");
    const notice = await b.waitForTruthy(() => b.seen.find((r) => r.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("<task-notification>"))), "the notice");
    assert.ok(notice);
    await b.over();
    assert.deepEqual(read(b.folder, "flow.txt").trim().split("\n"), Array(2).fill(fs.realpathSync(b.folder)));
  });
});

test("a child chat of OpenRouter begins there, below a chat of OpenRouter on the server", () => {
  const { seen, engine } = modelOf((r) => {
    if (Object.keys(resultsIn(r)).length) return null;
    if (/Build the app/.test(JSON.stringify(r.messages)) && systemOf(r).includes("MacBook")) return { tools: [bash("pwd > where.txt; cat a.txt; uname > /dev/null")] };
    if (/Have it built/.test(lastOf(r))) return { tools: [["mcp__cbase__cbase_child_chat", { action: "start", task: "Build the app", title: "App", machine: "MacBook" }]] };
    return null;
  });
  return withProject(async (b) => {
    newRepo(b.project, { "a.txt": "1\n" });
    await b.call("POST", `/api/chats/${b.here.id}/message`, { text: "Have it built" });
    const child = await b.waitForTruthy(() => store.childChatIds(b.here.id).map((id) => store.getChat(id))[0], "the child");
    assert.equal(child.provider, "openrouter");
    const copy = await b.waitForTruthy(() => store.listMachineCopies({ chatId: child.id }).find((c) => c.state === "ready"), "its copy");
    await b.waitForTruthy(() => seen.some((r) => Object.values(resultsIn(r)).includes("1")), "its command ran");
    assert.equal(fs.realpathSync(read(b.dirOf(copy), "where.txt").trim()), fs.realpathSync(b.dirOf(copy)));
    await b.over();
  }, { provider: "openrouter", engine });
});

test("a scheduled job with a model of OpenRouter runs there, and its work comes back", () => {
  const { engine } = modelOf((r) => (Object.keys(resultsIn(r)).length ? null : { tools: [bash("echo built > a.txt; git -c user.name=a -c user.email=a@example.com commit -qam built; git log --oneline | wc -l")] }));
  return withProject(async (b) => {
    newRepo(b.project, { "a.txt": "1\n" });
    const r = await b.ask("POST", `/api/workspaces/${b.ws.id}/scheduled`, { instructions: "Build the app", name: "Nightly", cadence: "daily", plan: { clockTime: "03:00" }, timeZone: "UTC", permissionMode: "bypassPermissions",
      provider: "openrouter", model: OPENROUTER, projectId: b.now().projectId, machine: MACHINE });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const { job, chat } = r.body;
    assert.equal((await b.ask("POST", `/api/workspaces/${b.ws.id}/scheduled/${job.id}/run`, {})).status, 201);
    await b.waitForTruthy(() => store.listScheduledRuns(job.id, { limit: 1 })[0]?.status === "ok", "the run is through");
    const branch = `machine/macbook/${chat.id.slice(0, 8)}/main`;
    await b.waitForTruthy(() => { try { return git(b.project, "show", `${branch}:a.txt`) === "built"; } catch { return false; } }, "its work is here");
  }, { provider: "openrouter", engine });
});

test("a chat goes to the machine and back in the middle: history and task list stay, and each turn works at its place", () => {
  const { seen, engine } = modelOf((r) => {
    const said = lastOf(r);
    if (/one\b/.test(said) && !seen.some((x) => Object.keys(resultsIn(x)).length)) return { tools: [["mcp__cbase__cbase_task_list", { items: [{ text: "First thing", status: "completed" }, { text: "Second thing", status: "in_progress" }] }], ["Read", { file_path: "shop/a.txt" }]] };
    if (/(two|three)$/.test(said)) return { tools: [["Read", { file_path: /two$/.test(said) ? "a.txt" : "shop/a.txt" }], bash("pwd")] };
    return null;
  });
  return withProject(async (b) => {
    newRepo(b.project, { "a.txt": "1\n" });
    const send = async (text, attachments = []) => { const n = seen.length; await b.call("POST", `/api/chats/${b.here.id}/message`, { text, attachments }); await b.waitForTruthy(() => seen.length >= n + 2, `the turn "${text}"`); await b.over(); return seen.at(-1); };
    const plan = await (await fetch(`${b.base}/api/chats/${b.here.id}/attachments?name=plan.txt`, { method: "POST", headers: { "Content-Type": "text/plain", Connection: "close" }, body: "THE-PLAN" })).json();
    const first = await send("one", [plan]);
    assert.match(Object.values(resultsIn(first)).at(-1), /1\s*1/);
    assert.equal((await b.go()).status, 200);
    const { copy, dir } = await b.ready();
    fs.writeFileSync(path.join(dir, "a.txt"), "there\n");
    const second = await send("two");
    assert.match(JSON.stringify(second.messages), /First thing/, "the history came along");
    const [file] = JSON.stringify(second.messages.filter((m) => m.role === "user")).match(/[^\s"\\]+plan[^\s"\\]*\.txt/) || [];
    assert.ok(file.startsWith(b.machine.home), `what was attached before is named where it lies there: ${file}`);
    assert.equal(fs.readFileSync(file, "utf8"), "THE-PLAN");
    assert.match(Object.values(resultsIn(second)).at(-2), /there/);
    assert.equal(fs.realpathSync(Object.values(resultsIn(second)).at(-1).trim()), fs.realpathSync(dir));
    commit(dir, "a.txt", "there\n");
    assert.equal((await b.back({ endWork: true })).status, 200);
    await b.waitForTruthy(() => store.getMachineCopy(copy.id)?.state !== "ready" || b.now().instance === null || !String(b.now().instance).startsWith("machine-"), "it is back");
    const third = await send("three");
    assert.match(JSON.stringify(third.messages), /First thing/);
    assert.ok(!Object.values(resultsIn(third)).at(-1).includes(b.machine.home), Object.values(resultsIn(third)).at(-1));
  }, { provider: "openrouter", engine });
});

test("its limits are those of the account here: used up in the middle it waits, the other one is offered, and with it the turn goes on there", () => {
  const rounds = [{ tools: [bash("echo ran >> n.txt; echo first")] }, () => ({ status: 402, body: { error: { code: 402, message: "Insufficient credits." } } })];
  return withEngineThere(rounds, async (b) => {
    const { account } = await b.call("POST", "/api/accounts", { provider: "openrouter", name: "Work", apiKey: "placeholder-Work" });
    await b.send("Work");
    const wait = await b.waitForTruthy(async () => (await b.call("GET", `/api/chats/${b.chat.id}/auto-continue`)).wait, "it waits");
    assert.deepEqual(wait.others.map((o) => o.id), [account.id]);
    await b.over();
    const n = b.seen.length;
    rounds.push({ tools: [bash("pwd")] });
    await b.call("PUT", `/api/workspaces/${b.ws.id}/accounts`, { provider: "openrouter", account: account.id });
    await b.ended();
    assert.deepEqual([...new Set(b.engine.keys.slice(n))], ["placeholder-Work"]);
    assert.equal((await b.calls()).at(-1).result.trim(), fs.realpathSync(b.folder));
    assert.equal(read(b.folder, "n.txt"), "ran\n");
    assert.ok(!JSON.stringify(b.machine.frames()).includes("placeholder-Work"));
  });
});
