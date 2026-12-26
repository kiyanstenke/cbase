// Everything the iOS app shows beside the card while an agent waits for a sign-in, COMPILED for this Mac: the row of a workflow agent (Chat/DynTree.swift), the subagent and the
// list of running tasks (Chat/ChatViewModel.swift `SubagentLive`, Chat/RunningTasks.swift), the card of a graph workflow (Chat/GraphRuns.swift), and the strip of a workflow in its chat (Chat/ChatStrips.swift). The values are the server's own.
//   (1) the reason `login` has its words, and only while the agent waits
//   (2) a subagent parked for a sign-in says so and names no time; one parked at the limit is untouched
//   (3) a step that waits for a sign-in names the website and offers no answer: a login goes through its card only
//   (4) the strip above the field says "sign-in" for such a step, and "answer" only where a question is open
// Sabotages at the end (`EDITS`), each compiled in.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-login-waiting.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOGIN } from "../../server/backend/electron/server/providers/agent-image.js";
import { caught, cut, read, runSwift } from "./lib/swift-run.mjs";

const wait = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../server/backend/electron/server/workflows/graph-wait.js"), "utf8");
const STEP = /"(agent_login)"/.exec(wait)?.[1];
const sources = Object.fromEntries(["DynTree.swift", "HistoryState.swift", "RunningTasks.swift", "GraphRuns.swift", "ChatViewModel.swift", "ChatStrips.swift"].map((f) => [f, read("Chat", f)]));
const DRIVER = `
func decoded<T: Decodable>(_ json: String) -> T { try! JSONDecoder().decode(T.self, from: Data(json.utf8)) }
let rows = [("waiting", "${LOGIN}"), ("running", "${LOGIN}")].map { state, reason -> [String] in
  let a: DynTree.Agent = decoded("{\\"n\\":1,\\"label\\":\\"a\\",\\"status\\":\\"\\(state)\\",\\"reason\\":\\"\\(reason)\\"}")
  return DynTree.waitText(a, cap: nil).map { [$0.short, $0.lang, $0.explanation] } ?? []
}
let agents = [("parked", "${LOGIN}", 0), ("parked", "", 5000), ("running", "${LOGIN}", 0)].map { status, waits, until in
  SubagentLive(json: decoded("{\\"agentId\\":\\"\\(status)\\(until)\\",\\"status\\":\\"\\(status)\\",\\"waitsFor\\":\\"\\(waits)\\",\\"parkedUntil\\":\\(until)}"))
}
let tasks = RunningTasks.Input(agents: agents.map { RunningTasks.AgentInput(key: $0.id, agentId: $0.id, name: "", live: true, foreground: false, startedAt: nil, parkedUntil: $0.parkedUntil.map { $0.timeIntervalSince1970 * 1000 }, waitsForLogin: $0.waitsForLogin) },
  workflows: [], workflowsLoaded: true, commands: [], monitors: [], wakeup: RunningTasks.Wakeup(at: 0, reason: "", prompt: ""))
let runs = ["waiting", "finished"].map { state -> [String] in
  let r: GraphRuns.View = decoded("{\\"startId\\":\\"s\\",\\"chatId\\":\\"c\\",\\"background\\":true,\\"state\\":\\"\\(state)\\",\\"wait\\":{\\"kind\\":\\"${STEP}\\",\\"requestId\\":\\"r\\",\\"question\\":\\" The agent needs shop.example.com \\"}}")
  return [GraphRuns.signInOf(r) ?? "-", GraphRuns.responseForm(r) == nil ? "no answer" : "an answer"]
}
let said: [String: Any] = ["rows": rows, "agents": agents.map(\\.waitsForLogin), "tasks": RunningTasks.compute(tasks).item.map { [$0.waitsForLogin ? "login" : "-", $0.until.map { String(Int($0)) } ?? "-"] }, "runs": runs, "strip": ["${STEP}", "review", ""].map { Strip().subtitle(WorkflowRunState(pending: $0)) }]
print(String(data: try! JSONSerialization.data(withJSONObject: said), encoding: .utf8)!)
`;
const run = (all) => runSwift({
  ...Object.fromEntries(["DynTree.swift", "HistoryState.swift", "RunningTasks.swift", "GraphRuns.swift"].map((f) => [f, all[f]])),
  "JSONValue.swift": read("Models", "JSONValue.swift"),
  "Live.swift": `import Foundation\n${cut(all["ChatViewModel.swift"], "struct SubagentLive:", "/// A subagent as the display needs it")}`,
  "Strip.swift": `import Foundation
func L(_ s: String, _ p: [String: String] = [:]) -> String { s }
struct WorkflowRunState { var status = "waiting"; var pending: String; var step = 1; var total = 2; var approx = false; var nodeTitle = ""; var note = ""; var loopIndex: Int?; var loopTotal: Int? }
struct Strip {
${cut(all["ChatStrips.swift"], "    private func subtitle(_ run: WorkflowRunState)", "\n}\n").replace("private ", "")}
}
`,
}, DRIVER);
const EXPECTED = {
  rows: [["waiting · sign-in", "waiting for your sign-in", "The agent needs you to sign in to a website — the card in the chat asks for it."], []],
  agents: [true, false, false],
  tasks: [["login", "-"], ["-", "5000"], ["-", "-"]],
  runs: [["The agent needs shop.example.com", "no answer"], ["-", "no answer"]],
  strip: ["waiting for your sign-in", "waiting for your review", "waiting for your answer"],
};

test("an agent, a task and a step that wait for a sign-in say so", () => {
  assert.equal(STEP, "agent_login", "anchor graph-wait.js");
  assert.deepEqual(run(sources), EXPECTED);
});

const EDITS = [
  ["ChatStrips.swift", ['run.pending == "agent_login" ? L("waiting for your sign-in") : ', ""]],
  ["DynTree.swift", ['"project", "storage", "login": return', '"project", "storage": return']],
  ["ChatViewModel.swift", ['waitsForLogin = status == "parked" && ', "waitsForLogin = "]],
  ["RunningTasks.swift", ['prompt: "", waitsForLogin: a.waitsForLogin))', 'prompt: ""))']],
  ["GraphRuns.swift", ['guard run.state == "waiting", let w = run.wait, w.kind == "agent_login"', 'guard let w = run.wait, w.kind == "agent_login"']],
  ["GraphRuns.swift", ['case "question": return form("message", [], "Answer …")', 'case "question", "agent_login": return form("message", [], "Answer …")']],
];
for (const [file, edit] of EDITS) test(`counter-test: ${file}: ${edit[0].slice(0, 60)}`, () => caught(sources[file], EXPECTED, (text) => run({ ...sources, [file]: text }), [edit]));
