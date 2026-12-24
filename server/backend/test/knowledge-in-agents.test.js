// Project knowledge below the chat. Subagents and workflow agents do not get the main run's base block, and once work moved
// into subagents the knowledge base went quiet: in a real installation not one knowledge call by a subagent from October to
// December 2026, while subagents did up to two thirds of the tool calls. Now:
//   (1) the frame sentences: an agent with `cbase_context_list` reads knowledge before it digs; a subagent hands what it learned
//       over in its report under `Learnings:`; a workflow agent only reads (its last text goes verbatim to a script); without
//       the tool no sentence (it would name a tool the agent lacks); an outer-loop run gets none;
//   (2) the main run's WRITE rule takes those learnings over — the same word `Learnings:` on both sides;
//   (3) the spawn of a real subagent carries the sentences (golden "subagent", byte-equal in golden-runs.test.js).
//
// Counter-proofs (one sabotage each):
//   knowledgeFrame always ""                                         => (1) red, golden "subagent" red
//   knowledgeFrame without the workflow check                        => (1) red ("a workflow agent only reads")
//   agents.js without `!ol &&` / without the set check               => (1) red (source anchor)
//   the WRITE rule without the Learnings sentence                     => (2) red
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { KNOWLEDGE_READ_SENTENCE, KNOWLEDGE_REPORT_SENTENCE, knowledgeFrame } from "../electron/server/providers/agent-runtime.js";
import { buildSystemPrompt } from "../electron/server/runs/system-prompt.js";

const AGENTS = fileURLToPath(new URL("../electron/server/runs/agents.js", import.meta.url));
const GOLDEN_SUB = fileURLToPath(new URL("./fixtures/golden/subagent/spawn.json", import.meta.url));

test("(1) frame sentences: read with the tool, learnings only from a subagent, nothing without the tool or in the outer loop", () => {
  const sub = knowledgeFrame({ canRead: true, workflowAgent: false });
  assert.ok(sub.startsWith("\n\n"), "a paragraph of its own behind the frame");
  assert.ok(sub.includes(KNOWLEDGE_READ_SENTENCE) && sub.includes(KNOWLEDGE_REPORT_SENTENCE));
  assert.match(KNOWLEDGE_READ_SENTENCE, /cbase_context_list/);
  assert.match(KNOWLEDGE_READ_SENTENCE, /do not write knowledge entries/);
  assert.match(KNOWLEDGE_REPORT_SENTENCE, /`Learnings:`/);
  const wf = knowledgeFrame({ canRead: true, workflowAgent: true });
  assert.ok(wf.includes(KNOWLEDGE_READ_SENTENCE), "a workflow agent reads");
  assert.ok(!wf.includes("Learnings"), "a workflow agent only reads: a section of its own would break a requested JSON");
  assert.equal(knowledgeFrame({ canRead: false }), "", "without cbase_context_list no sentence");
  // The call site: the set decides, and the outer loop is out.
  const src = fs.readFileSync(AGENTS, "utf8");
  assert.match(src, /const canReadKnowledge = !ol && \(set\.cbase === null \|\| set\.cbase\.includes\("cbase_context_list"\)\);/);
  assert.match(src, /knowledgeFrame\(\{ canRead: canReadKnowledge, workflowAgent \}\)/);
  assert.match(src, /\$\{structure\?\.frame \?\? frame \?\? subagentFrame\(\{ depth, delegated \}\)\}\$\{knowledge\}/, "the sentences stand right behind the frame");
});

test("(2) the main run's WRITE rule takes the learnings over — the same word on both sides", () => {
  const prompt = buildSystemPrompt("", { full: true });
  const write = prompt.split("\n").find((l) => l.startsWith("- WRITE — after the work"));
  assert.ok(write, "the WRITE rule exists");
  assert.match(write, /Your subagents only read knowledge: what their reports list under `Learnings:` is yours to check and, where it holds, to write\./);
});

test("(3) a real subagent spawn carries the sentences (golden)", () => {
  const golden = fs.readFileSync(GOLDEN_SUB, "utf8");
  assert.ok(golden.includes(JSON.stringify(KNOWLEDGE_READ_SENTENCE).slice(1, -1)), "the read sentence in the subagent's system prompt");
  assert.ok(golden.includes(JSON.stringify(KNOWLEDGE_REPORT_SENTENCE).slice(1, -1)), "the learnings sentence in the subagent's system prompt");
});
