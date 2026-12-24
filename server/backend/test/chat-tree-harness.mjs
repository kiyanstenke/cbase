// A tree of chats on the agent harness: a fake Claude whose turns follow a PLAN the test writes into the message, so the reports really
// come out of the child's own run, through its own MCP server. Used by chat-tree-reports.test.js and chat-tree-restart.test.js.
//
//   plan([["report", "done", "text", ["a.md"]], ["gate", "g1"], ["say", "answer"]])   → the text to send
//     report state text refs   cbase_child_chat, action 'report'       send to text   cbase_agent_send
//     gate name                stands there until the test opens it     background id  a command without an end
//     say text                 the answer and the result (without one: "noted")
//     tool name args           any other cbase tool
//     fail text                the turn's result is an error, the process ends with exit 1
//     failstay text            the turn's result is an error, the process stays (an open command in the background)
//   A subagent or workflow agent answers FINDING, behind the gate {GATE:name} of its task; a compaction waits at the
//   gate "summary" if the file hold-summary lies there.
//   Every turn is written down in turns.jsonl: `{ text, system }` — the input as the model gets it and its instructions.
import fs from "node:fs";
import path from "node:path";

import * as store from "../electron/server/store.js";
import { isMessage, readMessage } from "../electron/server/runs/message-marker.js";
import { fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";

export const plan = (steps) => `PLAN=${Buffer.from(JSON.stringify(steps)).toString("base64")};`;

const CLAUDE = fakeClaude({ main: `
  fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ text, system: arg("--append-system-prompt") }) + "\\n");
  // The instructions of a scheduled occurrence stand in the system prompt.
  const found = [...(text.includes("PLAN=") ? text : arg("--append-system-prompt") || "").matchAll(/PLAN=([A-Za-z0-9+/=]+);/g)];
  const steps = found.length ? JSON.parse(Buffer.from(found[found.length - 1][1], "base64").toString("utf8")) : [];
  let said = false;
  for (const [what, a, b, c] of steps) {
    if (what === "report" || what === "send" || what === "tool") {
      const m = await (what === "tool" ? mcpCall(a, b) : what === "report" ? mcpCall("cbase_child_chat", { action: "report", state: a, text: b, ...(c ? { refs: c } : {}) }) : mcpCall("cbase_agent_send", { to: a, message: b }));
      fs.appendFileSync(path.join(LOCATION, "calls.jsonl"), JSON.stringify({ what, a, b, error: Boolean(m.result && m.result.isError), text: textOf(m) }) + "\\n");
    } else if (what === "gate") await gate(a);
    else if (what === "background") backgroundBash(a, "npm run dev");
    else if (what === "fail") {
      console.log(JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, errors: [a] }));
      process.exit(1);
    } else if (what === "failstay") {
      said = true;
      say({ type: "result", subtype: "error_during_execution", is_error: true, errors: [a], session_id: "s-" + process.pid });
      finished();
    } else if (what === "say") {
      said = true;
      say({ type: "assistant", message: { content: [{ type: "text", text: a }] } });
      finished();
      say({ type: "result", result: a, session_id: "s-" + process.pid });
    }
  }
  if (!said) {
    say({ type: "assistant", message: { content: [{ type: "text", text: "noted" }] } });
    finished();
    say({ type: "result", result: "noted", session_id: "s-" + process.pid });
  }
`, sub: `
  const at = text.match(/\\{GATE:(\\w+)\\}/);
  if (at) await gate(at[1]);
  say({ type: "assistant", message: { content: [{ type: "text", text: "FINDING" }] } });
  finished();
  say({ type: "result", result: "FINDING", session_id: "sub-" + process.pid });
`, oneshot: `
  if (!prompt.includes("You are compacting")) respond("ok");
  else Promise.resolve(fs.existsSync(path.join(LOCATION, "hold-summary")) ? gate("summary") : null).then(() => respond("SUMMARY"));
` });

export const withTree = (fn, opts = {}) => withAgentsServer(async (ctx) => {
  const lines = (name) => { try { return fs.readFileSync(path.join(ctx.root, name), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const call = async (method, url, body) => {
    const res = await fetch(`${ctx.base}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const messages = async (chatId) => (await json(`${ctx.base}/api/chats/${chatId}/log`)).filter((r) => r.role === "user" && isMessage(r.text)).map((r) => readMessage(r.text));
  await fn({
    ...ctx, call, gate: ctx.gate, crash: ctx.crash, restart: ctx.restart, db: ctx.db,
    turns: () => lines("turns.jsonl"),
    calls: () => lines("calls.jsonl"),
    /** Start a child of `parentId` whose first turn follows `steps`. */
    kid: async (parentId, title, steps, body = {}) => {
      const r = await call("POST", `/api/chats/${parentId}/child-chats`, { task: plan(steps), title, ...body });
      if (r.status !== 201) throw new Error(`child not started: ${r.status} ${JSON.stringify(r.body)}`);
      return r.body.chat;
    },
    write: (chatId, steps) => call("POST", `/api/chats/${chatId}/message`, { text: plan(steps) }),
    /** The reports a chat was delivered (messages of the kind "report"), oldest first. */
    reports: async (chatId) => (await messages(chatId)).filter((m) => m.kind === "report"),
    messages,
    owes: (id) => store.familyOf(id).owes,
  });
}, { claude: CLAUDE, ...opts });
