// One chat on a real server that is a process of its own, and a fake Claude whose every turn writes down what it was asked (turns.jsonl) and waits at the
// gate "g<n>". For the tests of what stands between two turns: next-turn.test.js, turn-refused.test.js. Words in the text of a turn say how it goes:
//   BACKGROUND a command in the background keeps the process open · BOUNDARY it reads what has arrived meanwhile, then waits at "b" · PARTLY some words, then
//   the rest · TOOL a tool call with its result behind them · LIMITED the usage limit, as long as there is no file "reset" · PAUSES it waits at "p" behind these words · DIES the process ends with 1
//   · QUITS it ends with its result, without a look at what came meanwhile. As long as there is a file "no-session" it knows no session it is to resume;
//   the verdict on the step of a graph workflow is "done", but once not if there is a file "open-step"
//
//   withChat(fn, { env, claude })   `ctx` of withAgentsServer and: post, send, notice (as a report or the notice of a workflow comes), openAll, rows(role),
//                                   history() ("role: text"), row() (what the row of the turn names), queue(), active(), quiet(), turns() (their words),
//                                   database({ refuse, change }): a second connection, `refuse(when, table, condition)` → takes it back
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { LOCATION, fakeClaude, json, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";

export { LOCATION, json, waitForTruthy };
const main = `
  const file = path.join(LOCATION, "turns.jsonl"), way = (name) => fs.existsSync(path.join(LOCATION, name));
  const n = (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\\n").length : 0) + 1;
  const all = [text, ...(turn > 1 ? anTheLimit() : [])].join("\\n"), sid = arg("--resume") || "s-1";
  fs.appendFileSync(file, JSON.stringify({ pid: process.pid, resume: arg("--resume") || "", model: arg("--model") || "", text: all }) + "\\n");
  const words = (t) => say({ type: "assistant", message: { content: [{ type: "text", text: t }] } });
  if (way("no-session") && arg("--resume")) { // like the real CLI: no init, nothing else
    await gate("g" + n);
    say({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 0, errors: ["No conversation found with session ID: " + arg("--resume")] });
    await gate("exit");
    process.exit(1);
  }
  say({ type: "system", subtype: "init", session_id: sid });
  await gate("g" + n);
  if (all.includes("BACKGROUND")) backgroundBash("bg" + n, "npm run dev");
  if (all.includes("BOUNDARY")) { anTheLimit(); await gate("b"); }
  if (all.includes("PARTLY") || all.includes("TOOL")) words("PART-OF-IT");
  if (all.includes("PAUSES")) await gate("p");
  if (all.includes("TOOL")) {
    say({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_t" + n, name: "Read", input: { file_path: "/a" } }] } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_t" + n, content: "READ-IT" }] } });
  }
  if (all.includes("LIMITED") && !way("reset")) {
    say({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["Claude usage limit reached|" + (Math.floor(Date.now() / 1000) + 3600)], session_id: sid });
    finished(); return;
  }
  if (all.includes("DIES")) process.exit(1);
  words("ANSWER-" + n);
  finished();
  say({ type: "result", result: "ANSWER-" + n, session_id: sid });
  if (all.includes("QUITS")) process.exit(0);
`;
export const turnWords = (t) => (t.text.split("</cbase-history>").at(-1).match(/\b[A-Z]+-(?:TASK|ONE|NOTICE|UP|JOB)\b/g) || []).filter((w, i, l) => l.indexOf(w) === i).join("+");

export const withChat = (fn, { claude = fakeClaude({ main, oneshot: `
  const open = path.join(LOCATION, "open-step"), again = prompt.includes("whether a work step is DONE") && fs.existsSync(open);
  if (again) fs.rmSync(open);
  respond(prompt.includes("whether a work step is DONE") ? JSON.stringify({ done: !again, note: "" }) : "ok");` }), env = {} } = {}) => withAgentsServer(async (ctx) => {
  const { base, chat, gate, root } = ctx, at = `${base}/api/chats/${chat.id}`;
  const db = new DatabaseSync(path.join(ctx.dataRoot, "data", "automater.db"), { timeout: 60_000 });
  const query = (sql, ...v) => db.prepare(sql).all(...v);
  const lines = () => { try { return fs.readFileSync(`${root}/turns.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  const active = () => json(`${base}/api/runs/active`);
  let refusals = 0;
  const crash = ctx.crash.bind(ctx);
  try {
    if (Object.keys(env).length) await crash({ env });
    await fn({
      ...ctx, query, lines, active, turns: () => lines().map(turnWords),
      crash: (o = {}) => crash({ ...o, env: { ...env, ...o.env } }),
      /** The status and body of a request to the chat. */
      ask: async (method, p, body) => { const r = await fetch(`${at}${p}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) }; },
      send: (text) => json(`${at}/message`, { method: "POST", body: JSON.stringify({ text }) }),
      notice: (text) => ctx.ask("deliver", { chatId: chat.id, text, cause: "agent" }),
      openAll: () => { for (let n = 1; n < 12; n++) gate.open(`g${n}`); for (const g of ["b", "p", "exit"]) gate.open(g); },
      history: () => query("SELECT role, text FROM messages WHERE chat_id = ? AND role NOT IN ('input') ORDER BY id", chat.id).map((r) => `${r.role}: ${r.text}`),
      rows: (role) => query("SELECT text FROM messages WHERE chat_id = ? AND role = ? ORDER BY id", chat.id, role).map((r) => r.text),
      row: () => query("SELECT prompt FROM active_runs WHERE chat_id = ?", chat.id)[0]?.prompt ?? null,
      queue: () => query("SELECT json FROM run_inputs WHERE chat_id = ? ORDER BY seq", chat.id).map((r) => JSON.parse(r.json).display),
      quiet: () => waitForTruthy(async () => (await active()).runs === 0 && !query("SELECT 1 FROM run_inputs").length && !query("SELECT 1 FROM active_runs").length, "nothing runs and nothing waits"),
      change: (sql, ...v) => db.prepare(sql).run(...v),
      refuse: (when, table, condition = "") => {
        const name = `refused_${++refusals}`;
        db.exec(`CREATE TRIGGER ${name} BEFORE ${when} ON ${table} ${condition && `WHEN ${condition}`} BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);
        return () => db.exec(`DROP TRIGGER ${name}`);
      },
    });
  } finally { db.close(); }
}, { claude, childProcess: true });
/** The time between a start and the moment it takes up what the server before it left, as long as a test wants it. */
export const BEFORE_THE_RESTART_PASS = { env: { CBASE_RESTART_GRACE_MS: "86400000" } };
