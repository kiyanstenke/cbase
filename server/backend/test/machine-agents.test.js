// What works beside the turn of a chat on a connected machine: its subagents, also of the other provider, the agents of its workflows, the outer loop.
//
// SABOTAGE (each seen red):
//   runs/agents.js without prepareAgentOnMachine → everything here
//   runs/agents.js without the prompt of the place → "a subagent works where its chat works …"
//   machines/belongings.js `carry` without a word, run.js without it → "a file that a tool of cbase names …"
//   machines/belongings.js `named` leaves our path → "… the file its report names lies there"
//   machines/gate.js reads the provider of the chat → "a subagent of the other provider …"
//   runs/agents.js without the refusal of a worktree → "a worktree of its own …"
//   machines/agent.js without `clocks` → "a wait for the machine is no stall"
//   machines/agent.js without `lossOf` → "an agent that is lost with the service there …"
//   machines/channel.js dismissRunsOf waits for the agents too → "a new turn does not wait …"
//   machines/gate.js answers an agent "error" while the machine is away → "a workflow waits for the machine …"
//   machines/mcp-host.js starts again without a catch → "an agent ends with the machine …" (the server falls)
//   machines/agent.js lossOf without the stop → "an agent and a monitor end when everything …"
//   providers/monitor-runtime.js names the shell of this server → "… a monitor runs in the folder on the machine …"
//   runs/agent-restart.js without `told` → "a server that ends beneath two agents …" (hangs); it leaves the hint as well → the same (told twice)
//   runs/monitors.js without `told` → "a monitor that ended with the server …" (hangs)
//   machines/agent.js without `release` → "… nothing of it stays open there"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { advanceStallClock, agentsOf } from "../electron/server/runs/agents.js";
import { coreWithoutTurn } from "../electron/server/runs/do-run.js";
import { liveMonitors } from "../electron/server/runs/monitors.js";
import { openRequests } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const cbase = (tool, args) => `USE-TOOLS ${JSON.stringify([{ server: "cbase", tool, args }])}`;
const answerOf = async (b, tool) => { const { text, isError } = await b.answered(tool); return { text, isError }; };
const promptOf = (o) => (o.argv.includes("--append-system-prompt-file") ? fs.readFileSync(o.argv[o.argv.indexOf("--append-system-prompt-file") + 1], "utf8") : `${JSON.stringify(o.argv)}\n${o.text}`);
const own = (o) => /[\\/]run[\\/]+agent-/.test(JSON.stringify(o.argv));
const chatFolder = (b) => path.join(b.machine.home, "service", "chats", b.chat.id);
let calls = 0;
const call = () => ({ parentToolUseId: `call-${++calls}` });
const starts = (b, purpose) => b.machine.frames().filter((f) => f.t === "start" && f.purpose === purpose);

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a subagent works where its chat works, with tools of its own; the file its report names lies there, nothing of it stays open there`, () => withChatThere(provider, async (b) => {
    await b.send(`Delegate\n${cbase("cbase_agent", { description: "Look around", prompt: `Look\n${cbase("cbase_agenda", {})}` })}`);
    const started = await answerOf(b, "cbase_agent");
    assert.equal(started.isError, false, started.text);
    await b.answered("cbase_agenda");
    const agent = b.orders().find(own);
    assert.equal(agent.cwd, fs.realpathSync(b.folder));
    assert.match(agent.text, /Look/);
    const prompt = promptOf(agent);
    for (const has of ["You are a SUBAGENT", '"Fake machine"', "a worktree of their own"]) assert.ok(prompt.includes(has) || prompt.includes(JSON.stringify(has).slice(1, -1)), has);
    assert.ok(!JSON.stringify([agent.argv, agent.env, agent.text, prompt]).includes(b.dataRoot), "no path of this server");
    assert.deepEqual(starts(b, "agent").map((f) => f.chatId), [b.chat.id]);
    b.open(agent.n);
    b.open(1);
    // The report is a message to the chat.
    const report = await b.waitForTruthy(() => b.orders().find((o) => o.n > agent.n), "the report");
    assert.match(report.text, new RegExp(`part ${agent.n}\\.2`));
    assert.ok(!report.text.includes(b.dataRoot), report.text);
    const [file] = new RegExp(`${chatFolder(b)}/outputs/agents/[^\\s<"]+`).exec(report.text) || [];
    assert.ok(file && fs.readFileSync(file, "utf8").includes(`part ${agent.n}.2`), "the file the report names");
    b.open(report.n);
    await b.over();
    await b.machine.forgotten();
  }));
}

test("a subagent of the other provider: what is asked is whether THAT one is signed in there", () => withChatThere("claude", async (b) => {
  const start = (model) => agentsOf(b.chat.id).start({ prompt: "Look", description: "Look", model }, call());
  store.saveMachine(MACHINE, { checks: { cli: { claude: { signedIn: true }, codex: { signedIn: false } } } });
  await b.send("Delegate");
  await b.reached(1);
  await assert.rejects(start("codex::gpt-5.6-sol"), /Fake machine.*Codex/);
  store.saveMachine(MACHINE, { checks: { cli: { claude: { signedIn: true }, codex: { signedIn: true } } } });
  await start("codex::gpt-5.6-sol");
  await b.reached(2);
  assert.ok(b.orders()[1].argv.includes("exec"), "Codex, beside a Claude chat");
  for (const n of [2, 3, 1]) b.open(n);
  assert.match((await b.waitForTruthy(() => b.orders()[2], "the report")).text, /part 2\.2/);
  await b.over();
}, { inProcess: true }));

test("a worktree of its own is refused with its reason, and nothing starts", () => withChatThere("claude", async (b) => {
  await b.send("Delegate");
  await b.reached(1);
  const { execFileSync } = await import("node:child_process");
  const git = (...args) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], { cwd: b.folder });
  git("init", "-q"); fs.writeFileSync(path.join(b.folder, "a.txt"), "a"); git("add", "a.txt"); git("commit", "-qm", "a");
  await assert.rejects(agentsOf(b.chat.id).start({ prompt: "Look", isolation: "worktree" }, call()), /not possible on a connected machine/);
  assert.deepEqual(starts(b, "agent"), []);
  b.open(1);
  await b.over();
}, { inProcess: true }));

test("a wait for the machine is no stall: the agent goes on, and its report comes when the machine is back", () => withChatThere("claude", async (b) => {
  await b.send("Delegate");
  await b.reached(1);
  const { machineOnline } = await import("../electron/server/machines/channel.js");
  const away = async (meanwhile = () => {}) => {
    b.wire.cut();
    await b.waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
    meanwhile();
    b.wire.mend();
    await b.waitForTruthy(() => machineOnline(MACHINE), "the machine is back");
  };
  b.open(1); b.open(3); b.open(5);
  await agentsOf(b.chat.id).start({ prompt: "Look", description: "Look" }, call());
  await b.reached(2);
  await away(() => advanceStallClock(24 * 3_600_000));
  b.open(2);
  const report = async (words) => (await b.waitForTruthy(() => b.orders().find((o) => !own(o) && words.test(o.text)), String(words))).text;
  assert.doesNotMatch(await report(/part 2\.2/), /stall/);
  // Heard again, its clock runs again.
  await agentsOf(b.chat.id).start({ prompt: "Look again", description: "Again" }, call());
  await b.waitForTruthy(() => b.orders().filter(own).length === 2, "the second agent");
  const { n } = b.orders().filter(own)[1];
  await b.reached(n);
  await away();
  advanceStallClock(24 * 3_600_000);
  await report(/stall watchdog/);
  for (let i = 1; i < 9; i++) b.open(i);
  await b.over();
}, { inProcess: true }));

test("an agent that is lost with the service there says so, and is not started a second time", () => withChatThere("claude", async (b) => {
  await b.send("Delegate");
  await b.reached(1);
  await agentsOf(b.chat.id).start({ prompt: "Look", description: "Look" }, call());
  await b.reached(2);
  for (const n of [1, 3, 4, 5]) b.open(n);
  await b.machine.crashNoted();
  await b.waitForTruthy(() => b.orders().find((o) => o.n > 2 && /Fake machine endete/.test(o.text)), "the report says why");
  await b.over();
  assert.equal(starts(b, "agent").length, 1);
}, { inProcess: true }));

test("an agent and a monitor end when everything on their machine is stopped, and say so", () => withChatThere("claude", async (b) => {
  await b.send(cbase("cbase_monitor", { command: "echo up; exec tail -f /dev/null", report: "end", description: "the watch", persistent: true }));
  assert.equal((await b.answered("cbase_monitor")).isError, false);
  b.open(1);
  await b.over();
  const { agentId } = await coreWithoutTurn(b.chat.id).start({ prompt: "Look", description: "Look" }, call());
  await b.reached(2);
  const { machineOnline } = await import("../electron/server/machines/channel.js");
  b.wire.cut();
  await b.waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
  await b.known({ state: "stopped" });
  const row = await b.waitForTruthy(() => store.subagentsOf(b.chat.id).find((a) => a.agentId === agentId && a.status === "failed"), "it has ended");
  assert.match(JSON.stringify(row), /auf Fake machine angehalten/);
  await b.waitForTruthy(() => liveMonitors(b.chat.id).length === 0, "the monitor has ended");
}, { inProcess: true }));

test("a new turn does not wait for an agent of the chat that still works", () => withChatThere("claude", async (b) => {
  const core = coreWithoutTurn(b.chat.id);
  await core.start({ prompt: "Look", description: "Look" }, call());
  await b.reached(1);
  await b.send("Something else");
  await b.reached(2);
  assert.match(b.orders()[1].text, /Something else/);
  for (const n of [1, 2, 3, 4]) b.open(n); // the report may find the turn at its end and begin one of its own
  await b.over();
}, { inProcess: true }));

test("a workflow waits for the machine before an agent of it starts, and its result lies there under the path the notice names", () => withChatThere("claude", async (b) => {
  const source = "export const meta = { name: 'two', description: 'two steps' };\nconst a = await agent('First'); const c = await agent('Second'); return { a, c };";
  await b.send(`Go\n${cbase("cbase_dynamic_workflow", { script: source })}`);
  const { requestId } = JSON.parse((await answerOf(b, "cbase_dynamic_workflow")).text);
  b.wire.cut();
  await b.waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines[0].connected === false, "the server knows that the machine is away");
  await b.call("POST", `/api/chats/${b.chat.id}/dyn-workflows/approval`, { requestId, decision: "accept" });
  await b.waitForTruthy(() => b.query("SELECT * FROM dyn_workflow_journal").some((row) => JSON.stringify(row).includes("MACHINE_OFFLINE")), "it waits for the machine");
  b.wire.mend();
  await b.reached(2);
  b.open(2); b.open(1);
  await b.reached(3);
  assert.match(b.orders()[2].text, /Second/);
  b.open(3);
  const notice = await b.waitForTruthy(() => b.orders().find((o) => o.n > 3 && o.text.includes("task-notification")), "the notice");
  b.open(notice.n);
  const [file] = new RegExp(`${chatFolder(b)}/outputs/workflows/[^\\s<"]+/result\\.json`).exec(notice.text) || [];
  assert.match(fs.readFileSync(file || "none", "utf8"), /part 3\.2/);
  await b.over();
}));

test("a file that a tool of cbase names in its answer lies there, under the path the answer names", () => withChatThere("codex", async (b) => {
  await b.send(`Go, ultracode\n${cbase("cbase_dynamic_workflow", { script: "export const meta = { name: 'one', description: 'nothing' };\nreturn 'done';" })}`);
  const { scriptPath, runId } = JSON.parse((await answerOf(b, "cbase_dynamic_workflow")).text);
  assert.ok(scriptPath.startsWith(chatFolder(b)), scriptPath);
  assert.match(fs.readFileSync(scriptPath, "utf8"), /name: 'one'/);
  for (const n of [1, 2]) b.open(n);
  assert.match((await b.waitForTruthy(() => b.orders()[1], "the notice")).text, new RegExp(runId));
  await b.over();
}));

for (const away of [true, false]) {
  test(`an agent ends with the machine it works on, when that is removed${away ? " while it is away" : ""}`, () => withChatThere("claude", async (b) => {
    const { machineOnline } = await import("../electron/server/machines/channel.js");
    const core = coreWithoutTurn(b.chat.id);
    const { agentId } = await core.start({ prompt: "Look", description: "Look" }, call());
    await b.reached(1);
    if (away) { b.wire.cut(); await b.waitForTruthy(() => !machineOnline(MACHINE), "the machine is away"); }
    await b.call("PUT", "/api/machines/known", { machines: [{ id: MACHINE, state: "removed" }] });
    await b.waitForTruthy(() => store.subagentsOf(b.chat.id).find((a) => a.agentId === agentId)?.status === "failed", "it has ended");
  }, { inProcess: true }));
}

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a monitor runs in the folder on the machine, and its report finds the chat and names a log that lies there`, () => withChatThere(provider, async (b) => {
    await b.send(cbase("cbase_monitor", { command: "pwd > monitored.txt; echo seen it", report: "end", description: "the build" }));
    const { text, isError } = await b.answered("cbase_monitor");
    assert.equal(isError, false, text);
    b.open(1);
    await b.reached(2);
    const next = b.orders().find((o) => o.n === 2);
    assert.match(next.text, /seen it/);
    assert.equal(fs.readFileSync(path.join(b.folder, "monitored.txt"), "utf8").trim(), fs.realpathSync(b.folder));
    const [log] = next.text.match(/[^\s"<>]+monitors[/][^\s"<>]+[.]log/) || [];
    assert.ok(log?.startsWith(b.machine.home), `the log it names: ${log}`);
    assert.match(fs.readFileSync(log, "utf8"), /seen it/);
    assert.deepEqual(starts(b, "tool").map((f) => f.cwd), [b.folder]);
    b.open(2);
    await b.over();
  }, { inProcess: true }));
}

for (const provider of ["claude", "codex"]) {
  test(`${provider}: in a step of a workflow a monitor and a card work as in a turn, and the next step waits for them`, () => withChatThere(provider, async (b) => {
    const calls = [{ server: "cbase", tool: "cbase_monitor", args: { command: "until [ -f go ]; do sleep 0.05; done; echo went-through", report: "end", description: "the build" } },
      ...(provider === "claude" ? [{ server: "cbase", tool: "cbase_permission_prompt", args: { tool_name: "Bash", input: { command: "ls" }, tool_use_id: "t1" } }] : [])];
    const flow = await b.call("POST", `/api/workspaces/${b.ws.id}/workflows`, { name: "Two steps", graph: {
      nodes: [{ id: "s", type: "start", title: "Start" }, { id: "one", type: "instruction", title: "One", text: `STEP-ONE\nUSE-TOOLS ${JSON.stringify(calls)}` }, { id: "two", type: "instruction", title: "Two", text: "STEP-TWO" }, { id: "e", type: "end", title: "End" }],
      edges: [{ from: "s", to: "one" }, { from: "one", to: "two" }, { from: "two", to: "e" }] } });
    await b.call("PUT", `/api/workspaces/${b.ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" } });
    if (provider === "claude") await b.call("PATCH", `/api/chats/${b.chat.id}`, { permissionMode: "default" });
    await b.call("POST", `/api/chats/${b.chat.id}/workflow`, { workflowId: flow.id, input: "Go" });
    if (provider === "claude") {
      for (const tool of ["Monitor", "Bash"]) {
        const { requestId } = await b.waitForTruthy(() => openRequests(b.chat.id).find((r) => r.toolName === tool), `the card of ${tool}`);
        await b.call("POST", `/api/chats/${b.chat.id}/permission-decision`, { requestId, behavior: "allow" });
      }
      assert.match((await b.answered("cbase_permission_prompt")).text, /allow/);
    }
    assert.equal((await b.answered("cbase_monitor")).isError, false);
    b.open(1);
    await b.over();
    assert.equal(b.orders().length, 1, "the step waits for its monitor");
    fs.writeFileSync(path.join(b.folder, "go"), "");
    for (const n of [2, 3]) { await b.reached(n); b.open(n); }
    await b.waitForTruthy(() => store.getWorkflowRun(b.chat.id)?.status === "done", "the workflow is through");
    assert.deepEqual(b.orders().map((o) => ["STEP-ONE", "STEP-TWO", "went-through"].find((x) => o.text.includes(x))), ["STEP-ONE", "went-through", "STEP-TWO"]);
  }, { inProcess: true }));
}

for (const [provider, over] of [["claude", false], ["codex", false], ["claude", true]]) {
  test(`${provider}: a server that ends beneath two agents says so once, ${over ? "in a turn of its own" : "behind the turn that goes on"}`, () => withChatThere(provider, async (b) => {
    const look = (n) => ({ server: "cbase", tool: "cbase_agent", args: { description: `Look ${n}`, prompt: `Look around ${n}` } });
    await b.send(`Delegate\nUSE-TOOLS ${JSON.stringify([look(1), look(2)])}`);
    await b.waitForTruthy(() => b.orders().filter(own).length === 2, "both agents");
    const turn = b.orders().find((o) => !own(o));
    await b.reached(turn.n);
    if (over) { b.open(turn.n); await b.over(); }
    await b.crash();
    if (!over) b.open(turn.n);
    const notice = await b.waitForTruthy(() => b.orders().find((o) => !own(o) && o.n > turn.n), "the notice");
    b.open(notice.n);
    await b.over();
    const ids = b.query("SELECT agent_id FROM subagents ORDER BY rowid").map((r) => r.agent_id);
    assert.equal(ids.length, 2);
    for (const id of ids) assert.equal(notice.text.split(`${id}: "Look`).length, 2, "each is named once");
    assert.match(notice.text, /cbase restarted in the middle of their work/);
    assert.match(notice.text, /<name>[^<]+, [^<]+<\/name>\n<status>failed<\/status>/, "every client names them in the history");
    assert.doesNotMatch(notice.text, /orphaned/, "not as a hint as well");
    assert.deepEqual((await b.messages()).filter((m) => m.role === "user" && /<task-notification>/.test(m.text)).length, 1, "the history shows it");
    b.open(notice.n + 1);
    await b.send("And now?");
    await b.over();
    const last = b.orders().at(-1);
    assert.equal(last.n, notice.n + 1, "nothing else has begun");
    assert.doesNotMatch(last.text, /orphaned/);
  }));
}

test("a monitor that ended with the server: the turn that goes on is told, it might wait for it", () => withChatThere("claude", async (b) => {
  await b.send(cbase("cbase_monitor", { command: "exec tail -f /dev/null", report: "end", description: "the build", timeout_ms: 3_600_000 }));
  await b.answered("cbase_monitor");
  await b.reached(1);
  await b.crash();
  b.open(1);
  await b.reached(2);
  assert.match(b.orders()[1].text, /Monitor "the build" ended — der Server hat neu gestartet/);
  assert.equal(b.orders()[1].text.split("Monitor \"the build\" ended").length, 2);
  b.open(2);
  await b.over();
  assert.equal(b.orders().length, 2);
}));
