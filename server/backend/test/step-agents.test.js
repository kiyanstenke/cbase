// Delegated work in the steps of a graph workflow and in a scheduled run, WITHOUT any sign-in: what a turn holds for, what a stop, a skip,
// a cancel and a restart leave behind. Real server, real cbase MCP server and agent core; the provider is played. Each case is run and
// written down as one line (order of the turns and of the work, then the states), and the lines are compared with the table EXPECTED.
// The table was recorded from the state before agents could wait for a sign-in (cbase_login): whoever changes the holding, the cores or the
// restart and turns a line red changes ordinary work.
//
// How a line reads:  `m:1 +a -a m:r m:2` a turn of step 1, the agent begins, ends, its report is read, step 2 · `held`, `on`: with the work still
// under way, the turn of the step holds for it or the chat went on · `La` stands at the usage limit, `+? -?` goes on from there · then the run, the agents (`state/status`), the dynamic workflow.
//
// Sabotages, each seen red: a core left open for finished agents too, together with `step` by the first start of an agent ⇒ (1) continued; every
// dynamic workflow ended by stopStep ⇒ (2) workflow; heldByWork without the background rows ⇒ (1) workflow; holdAgents dropped in
// heldByWork ⇒ (1) agent; an agent left at the limit
// holds the repeated turn or its step, or is stopped when the run is done ⇒ (5) "not needed again" (the last one: in the last step); every continued
// workflow marked with the step ⇒ (3) "not needed again".
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";
import { openStream } from "./server-harness.mjs";

// Both roles do what stands behind "DO:" and note when they begin and end: `m` with the step (or `r`, a report), `a`, `b` … an agent by its tag.
const body = (who) => `
  const job = /^(Scheduled run|Geplanter Lauf)/.test(text) ? joined : text; // the instructions of a scheduled job stand in the system prompt
  const session = arg("--resume") || ("${who}-" + process.pid);
  const name = "${who}" === "main" ? "m:" + ((/STEP(\\d)/.exec(job) || [])[1] || "r") : (/TAG(\\w)/.exec(text) || [])[1] || "?";
  const note = (line) => fs.appendFileSync(path.join(LOCATION, "order"), line + "\\n");
  note("${who}" === "main" ? name : "+" + name);
  say({ type: "system", subtype: "init", session_id: session });
  const at = job.indexOf("DO:[");
  const ops = at < 0 || text.includes("<task-notification>") ? [] : JSON.parse(job.slice(at + 3, job.lastIndexOf(":OD")));
  for (const [i, op] of ops.entries()) {
    const once = op.once || op.limit; // the second time it is passed over
    if (once) { const mark = path.join(LOCATION, "once-" + once); if (fs.existsSync(mark)) continue; fs.writeFileSync(mark, "1"); }
    if (op.limit) { note("L" + name); process.stderr.write("Claude usage limit reached · resets at " + new Date(Date.now() + 3600000).toISOString() + "\\n"); process.exit(1); }
    if (op.gate) { await gate(op.gate); continue; }
    if (op.fail) { note("!" + name); process.stderr.write("it broke\\n"); process.exit(1); }
    const id = "toolu_" + i + "_" + process.pid;
    say({ type: "assistant", message: { id: "m-" + id, content: [{ type: "tool_use", id, name: "mcp__cbase__" + op.w, input: op.args }] } });
    let t = ""; try { t = textOf(await mcpCall(op.w, op.args)); } catch (e) { t = "ERROR " + e.message; }
    if (/^ERROR/.test(t)) note("refused:" + op.w);
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: t }] } });
  }
  if ("${who}" === "sub") note("-" + name);
  say({ type: "assistant", message: { id: "end-" + process.pid + "-" + turn, content: [{ type: "text", text: name + " over" }] } });
  finished();
  say({ type: "result", result: name + " over", session_id: session });`;
const claude = fakeClaude({ main: body("main"), sub: body("sub"), oneshot: "respond(\"Title\");" });
const DO = (...ops) => `DO:${JSON.stringify(ops)}:OD`;
const AGENT = (tag, ...ops) => ({ w: "cbase_agent", args: { description: `Agent ${tag}`, prompt: `TAG${tag} ${DO(...ops)}`, run_in_background: true } });
const MORE = (tag, ...ops) => ({ w: "cbase_agent_send", args: { to: "agent-1", message: `TAG${tag} ${DO(...ops)}` } });
const FLOW = (tag, ...ops) => ({ w: "cbase_dynamic_workflow", args: { script: `export const meta = { name: 'wf', description: 'Work', phases: [{ title: 'One' }] }\nreturn await agent(${JSON.stringify(`TAG${tag} ${DO(...ops)}`)}, { label: '${tag}' })\n` } });
const WORK = { gate: "work" };
const LIMIT = { limit: "reached" };

/** One case: a server in a process of its own, a chat, and what is written down about it — read from outside. */
const scene = async (fn) => {
  let line = "";
  await withAgentsServer(async (ctx) => {
    const { base, ws, root, gate, waitForTruthy } = ctx;
    const send = (url, body = {}, method = "POST") => json(`${base}/api${url}`, { method, body: JSON.stringify(body) });
    await send(`/chats/${ctx.chat.id}`, { model: "claude-opus-5-5", ultracode: true }, "PATCH");
    const seen = [], streams = [];
    let id = ctx.chat.id, job = "";
    const rows = (sql, ...args) => { const db = ctx.db(); try { return db.prepare(sql).all(...args); } finally { db.close(); } };
    const order = () => { try { return fs.readFileSync(path.join(root, "order"), "utf8").trim().split("\n"); } catch { return []; } };
    const listen = async () => { streams.push(await openStream(`${base}/api/chats/${id}/stream`)); };
    const resting = () => streams.at(-1).events.filter((e) => ["run_waiting", "run_busy", "run_done"].includes(e.subtype)).at(-1)?.subtype === "run_waiting";
    const running = () => rows("SELECT 1 FROM active_runs WHERE chat_id = ?", id).length > 0;
    const run = () => rows("SELECT status, cursor FROM workflow_runs WHERE chat_id = ? ORDER BY started_at DESC LIMIT 1", id)[0];
    const occurrence = () => rows("SELECT status FROM scheduled_runs WHERE job_id = ?", job)[0]?.status;
    const s = {
      gate, order, run,
      post: (p, body) => send(`/chats/${id}${p}`, body),
      until: waitForTruthy,
      async steps(...texts) {
        const nodes = [{ id: "s", type: "start", title: "Start" }, ...texts.map((t, i) => ({ id: `n${i + 1}`, type: "instruction", title: `N${i + 1}`, text: `STEP${i + 1} ${t}` })), { id: "e", type: "end", title: "End" }];
        const flow = await send(`/workspaces/${ws.id}/workflows`, { name: "W" });
        await send(`/workspaces/${ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, graph: { nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) } }, "PUT");
        await listen();
        await s.post("/workflow", { workflowId: flow.id });
      },
      async job(text) {
        const made = await send(`/workspaces/${ws.id}/scheduled`, { name: "Job", instructions: `STEP1 ${text}`, cadence: "daily", plan: { clockTime: "22:00" }, timeZone: "Europe/Berlin", provider: "claude", model: "claude-opus-5-5", permissionMode: "bypassPermissions" });
        [id, job] = [made.chat.id, made.job.id];
        await listen();
        await send(`/workspaces/${ws.id}/scheduled/${job}/run`);
      },
      stopAgent: (n = 0) => s.post("/agent/stop", { agentId: rows("SELECT agent_id FROM subagents WHERE chat_id = ? ORDER BY rowid", id)[n].agent_id, from: "human" }),
      /** The work stands at its gate, and the turn that ordered it has said its last word: does it hold, or did the chat go on? */
      async at(step) {
        await gate.reached("work");
        const from = order().lastIndexOf(`m:${step}`);
        seen.push(await waitForTruthy(() => (order().slice(from + 1).some((l) => /^m:\d/.test(l)) || !running() ? "on" : resting() ? "held" : null), "held or on"));
      },
      /** The first agent stands at the usage limit, and the turn that ordered it has said its last word. */
      async parked() {
        await waitForTruthy(() => rows("SELECT state FROM subagents WHERE chat_id = ? ORDER BY rowid", id)[0]?.state === "parked", "parked");
        await waitForTruthy(resting, "the turn holds");
      },
      wake: () => ctx.wakeParked(),
      stands: () => waitForTruthy(() => !running(), "the turn is over"),
      states() {
        const now = run(), pending = now && JSON.parse(now.cursor).pending?.kind;
        const agents = rows("SELECT state, data FROM subagents WHERE chat_id = ? ORDER BY rowid", id).map((a) => `${a.state}/${JSON.parse(a.data).status}`);
        const flows = rows("SELECT status FROM dyn_workflow_runs WHERE chat_id = ? ORDER BY rowid", id).map((r) => r.status);
        return [now ? `run ${now.status}${pending ? `(${pending})` : ""}` : "", job ? `job ${occurrence()}` : "", agents.length ? `agents ${agents.join(",")}` : "", flows.length ? `flow ${flows.join(",")}` : ""].filter(Boolean).join(" ");
      },
      snap() { seen.push(`[${s.states()}]`); },
      over: async () => { await waitForTruthy(() => (job ? occurrence() !== "open" : !["running", "waiting"].includes(run()?.status)) && !running(), "over"); await ctx.waitForIdle(); },
      /** The server falls once it has written down that the agents work: what it knew of them is what the restart finds. */
      async crash() {
        await waitForTruthy(() => !rows("SELECT data FROM subagents WHERE chat_id = ?", id).some((a) => JSON.parse(a.data).status === "starting"), "the agents run");
        await ctx.crash();
      },
    };
    try {
      await fn(s);
      line = `${(s.sorted ? order().sort() : order()).join(" ")} | ${[...seen, s.states()].join(" ")}`;
    } finally {
      for (const name of ["work", "main", "first"]) gate.open(name);
      for (const stream of streams) await stream.close();
    }
  }, { claude, childProcess: true });
  return line;
};

// Where the work of a step can stand when something happens: [what the steps do, the step whose turn ordered it].
const PLACES = {
  agent: [[DO(AGENT("a", WORK)), ""], 1],
  nested: [[DO(AGENT("a", AGENT("b", WORK), { gate: "first" })), ""], 1], // the first one ends only when the second has begun
  continued: [[DO(AGENT("a")), DO(MORE("c", WORK)), ""], 2],
  workflow: [[DO(FLOW("w", WORK)), ""], 1],
};
const HOW = {
  stop: (s) => s.post("/stop"),
  skip: (s) => s.post("/workflow/skip"),
  cancel: (s) => s.post("/workflow/cancel"),
  "agent stopped": (s) => s.stopAgent(),
};
const CASES = {};
for (const [place, [steps, at]] of Object.entries(PLACES)) {
  /** …until the work of the last agent stands at its gate. */
  const begin = async (s) => {
    await s.steps(...steps);
    if (place === "nested") { // the report of the first agent is read before the second one counts
      await s.gate.reached("work");
      s.gate.open("first");
      await s.until(() => s.order().includes("m:r"), "its report");
    }
    await s.at(at);
  };
  CASES[`(1) ${place}: ends`] = async (s) => { await begin(s); s.gate.open("work"); await s.over(); };
  for (const [how, act] of Object.entries(HOW)) {
    if (place === "workflow" && how === "agent stopped") continue;
    CASES[`(2) ${place}: ${how}`] = async (s) => {
      await begin(s);
      if (place === "nested" && how === "agent stopped") await s.stopAgent(1); else await act(s);
      if (how === "stop") { await s.until(() => s.run().status === "waiting", "halted"); await s.stands(); s.snap(); await s.post("/workflow/cancel"); }
      await s.until(() => !["running", "waiting"].includes(s.run().status), "over");
      await s.stands();
    };
  }
  // A workflow goes on by itself while the turn is repeated: both begin at the same time, so its line is sorted.
  CASES[`(3) ${place}: the server falls`] = async (s) => { await begin(s); await s.crash(); s.sorted = place === "workflow"; s.gate.open("work"); await s.over(); };
}
CASES["(1) an agent fails"] = async (s) => { await s.steps(DO(AGENT("a", { fail: true })), ""); await s.over(); };
CASES["(1) continued twice"] = async (s) => { await s.steps(DO(AGENT("a")), DO(MORE("c")), DO(MORE("d")), ""); await s.over(); };
CASES["(2) stopped while the main agent works too"] = async (s) => {
  await s.steps(DO(AGENT("a", WORK), { gate: "main" }), "");
  await s.gate.reached("work");
  await s.gate.reached("main");
  await s.post("/stop");
  await s.until(() => s.run().status === "waiting", "halted");
  await s.stands();
  s.snap();
  await s.post("/workflow/cancel");
};
// The repeated turn does without the workflow, which goes on by itself: both begin at the same time, so the line is sorted.
CASES["(3) workflow: the server falls, it is not needed again"] = async (s) => {
  await s.steps(DO({ ...FLOW("w", WORK), once: "flow" }), "");
  await s.at(1);
  await s.crash();
  await s.until(() => s.order().includes("m:2") && !["running", "waiting"].includes(s.run().status), "the chat goes on without it");
  s.sorted = true;
  s.gate.open("work");
  await s.until(() => s.order().includes("m:r"), "its report");
  await s.over();
};
CASES["(5) at the limit: goes on"] = async (s) => { await s.steps(DO(AGENT("a", LIMIT)), ""); await s.parked(); s.wake(); await s.over(); };
for (const how of ["skip", "cancel"]) CASES[`(5) at the limit: ${how}`] = async (s) => {
  await s.steps(DO(AGENT("a", LIMIT)), "");
  await s.parked();
  await HOW[how](s);
  await s.until(() => !["running", "waiting"].includes(s.run().status), "over");
  await s.stands();
};
// The repeated turn does without the agent, or starts it anew: the old one holds nobody, and goes on when the limit is over.
for (const [how, op, last] of [["is not needed again", { ...AGENT("a", LIMIT), once: "agent" }], ["is started again", AGENT("a", LIMIT)], ["is not needed again in the last step", { ...AGENT("a", LIMIT), once: "agent" }, true]]) CASES[`(5) at the limit, the server falls: ${how}`] = async (s) => {
  await s.steps(DO(op), ...(last ? [] : [""]));
  await s.parked();
  await s.crash();
  await s.until(() => !["running", "waiting"].includes(s.run().status) && s.order().filter((l) => l === "m:1").length === 2, "over");
  await s.stands();
  s.snap();
  const reports = s.order().filter((l) => l === "m:r").length;
  s.wake();
  await s.until(() => s.order().filter((l) => l === "m:r").length > reports, "its report");
  await s.over();
};
CASES["(4) a scheduled run: ends"] = async (s) => { await s.job(DO(AGENT("a", WORK))); await s.at(1); s.snap(); s.gate.open("work"); await s.over(); };
CASES["(4) a scheduled run: agent stopped"] = async (s) => { await s.job(DO(AGENT("a", WORK))); await s.at(1); await s.stopAgent(); await s.over(); };
CASES["(4) a scheduled run: the server falls"] = async (s) => { await s.job(DO(AGENT("a", WORK))); await s.at(1); await s.crash(); s.gate.open("work"); await s.over(); };

const EXPECTED = {
  "(1) agent: ends": "m:1 +a -a m:r m:2 | held run done agents finished/completed",
  "(2) agent: stop": "m:1 +a | held [run waiting(stopped) agents finished/stopped] run cancelled agents finished/stopped",
  "(2) agent: skip": "m:1 +a m:2 | held run done agents finished/stopped",
  "(2) agent: cancel": "m:1 +a | held run cancelled agents finished/stopped",
  "(2) agent: agent stopped": "m:1 +a m:r m:2 | held run done agents finished/stopped",
  "(3) agent: the server falls": "m:1 +a m:1 +a -a m:r m:2 | held run done agents orphaned/running,finished/completed",
  "(1) nested: ends": "m:1 +a +b -a m:r -b m:r m:2 | held run done agents finished/completed,finished/completed",
  "(2) nested: stop": "m:1 +a +b -a m:r | held [run waiting(stopped) agents finished/completed,finished/stopped] run cancelled agents finished/completed,finished/stopped",
  "(2) nested: skip": "m:1 +a +b -a m:r m:2 | held run done agents finished/completed,finished/stopped",
  "(2) nested: cancel": "m:1 +a +b -a m:r | held run cancelled agents finished/completed,finished/stopped",
  "(2) nested: agent stopped": "m:1 +a +b -a m:r m:r m:2 | held run done agents finished/completed,finished/stopped",
  "(3) nested: the server falls": "m:1 +a +b -a m:r m:r m:2 | held run done agents finished/completed,orphaned/running",
  "(1) continued: ends": "m:1 +a -a m:r m:2 +c -c m:r m:3 | held run done agents finished/completed",
  "(2) continued: stop": "m:1 +a -a m:r m:2 +c | held [run waiting(stopped) agents finished/stopped] run cancelled agents finished/stopped",
  "(2) continued: skip": "m:1 +a -a m:r m:2 +c m:3 | held run done agents finished/stopped",
  "(2) continued: cancel": "m:1 +a -a m:r m:2 +c | held run cancelled agents finished/stopped",
  "(2) continued: agent stopped": "m:1 +a -a m:r m:2 +c m:r m:3 | held run done agents finished/stopped",
  "(3) continued: the server falls": "m:1 +a -a m:r m:2 +c m:2 +c -c m:r m:3 | held run done agents finished/completed",
  "(1) workflow: ends": "m:1 +w -w m:r m:2 | held run done flow finished",
  "(2) workflow: stop": "m:1 +w | held [run waiting(stopped) flow running] run cancelled flow running",
  "(2) workflow: skip": "m:1 +w m:2 | held run done flow running",
  "(2) workflow: cancel": "m:1 +w | held run cancelled flow running",
  "(3) workflow: the server falls": "+w +w +w -w -w m:1 m:1 m:2 m:r m:r | held run done flow finished,finished",
  "(3) workflow: the server falls, it is not needed again": "+w +w -w m:1 m:1 m:2 m:r | held run done flow finished",
  "(1) an agent fails": "m:1 +a !a m:r m:2 | run done agents finished/failed",
  "(1) continued twice": "m:1 +a -a m:r m:2 +c -c m:r m:3 +d -d m:r m:4 | run done agents finished/completed",
  "(2) stopped while the main agent works too": "m:1 +a | [run waiting(stopped) agents finished/stopped] run cancelled agents finished/stopped",
  "(5) at the limit: goes on": "m:1 +a La +? -? m:r m:2 | run done agents finished/completed",
  "(5) at the limit: skip": "m:1 +a La m:2 | run done agents finished/stopped",
  "(5) at the limit: cancel": "m:1 +a La | run cancelled agents finished/stopped",
  "(5) at the limit, the server falls: is not needed again": "m:1 +a La m:1 m:2 +? -? m:r | [run done agents parked/parked] run done agents finished/completed",
  "(5) at the limit, the server falls: is started again": "m:1 +a La m:1 +a -a m:r m:2 +? -? m:r | [run done agents parked/parked,finished/completed] run done agents finished/completed,finished/completed",
  "(5) at the limit, the server falls: is not needed again in the last step": "m:1 +a La m:1 +? -? m:r | [run done agents parked/parked] run done agents finished/completed",
  "(4) a scheduled run: ends": "m:1 +a -a m:r | on [job open agents running/running] job ok agents finished/completed",
  "(4) a scheduled run: agent stopped": "m:1 +a | on job ok agents finished/stopped",
  "(4) a scheduled run: the server falls": "m:1 +a | on job error agents orphaned/running",
};

const record = process.env.CBASE_STEP_AGENTS_RECORD; // a file: the lines are written there instead of being compared
for (const [name, fn] of Object.entries(CASES)) {
  test(name, async () => {
    const line = await scene(fn);
    if (record) fs.appendFileSync(record, `  ${JSON.stringify(name)}: ${JSON.stringify(line)},\n`);
    else assert.equal(line, EXPECTED[name]);
  });
}
