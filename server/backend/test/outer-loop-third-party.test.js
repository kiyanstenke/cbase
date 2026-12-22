// Outer-loop agents on a third-party provider (loop engine, e.g. OpenRouter). Seen in a real installation: the timeline agent on a
// small model ended run after run at the engine's step cap of 60 rounds — (a) every `cbase_chat_analysis` call was rejected as
// needing an approval (no human in the run), (b) the model filled the fields of ALL actions of `cbase_timeline_write` with empty
// placeholders, the server rejected the foreign fields, and the model sent the same call again ~57 times.
//   (1) the outer loop's own tools are "read" for the engine's gate: allowed in every mode, no approval asked;
//   (2) empty placeholders are dropped before the call, a foreign field WITH a value still goes along (the server ignores it);
//   (3) the rejection of an unknown field names the fields the action takes, so the model can correct itself.
// That the fields of the OTHER actions, filled along with values, do not cost the event is held by timeline.test.js (3).
//
// Counter-proofs (one sabotage each):
//   permission-gate.js READ_MCP without "mcp__cbase__cbase_chat_analysis"   => (1) red
//   timeline.js handler on `a` instead of `withoutEmpty(a)`                   => (2) red (source anchor)
//   `empty` without the object case                                           => (2) red (revision of empty strings)
//   agent.js message without `takes only`                                    => (3) red
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { gateDecision, riskOf } from "../electron/server/providers/permission-gate.js";
import { ONLY_OUTER_LOOP } from "../electron/mcp/visibility.js";
import { withoutEmpty } from "../electron/mcp/tools/timeline.js";

const TIMELINE_MCP = fileURLToPath(new URL("../electron/mcp/tools/timeline.js", import.meta.url));
const AGENT = fileURLToPath(new URL("../electron/server/timeline/agent.js", import.meta.url));

test("(1) the outer loop's own tools are read for the loop engine — no approval in a run without a human", () => {
  const own = [...ONLY_OUTER_LOOP, "cbase_timeline", "cbase_timeline_write", "cbase_agenda_maintain"];
  assert.ok(own.includes("cbase_chat_analysis"), "counter-check: the analysis tool is the outer loop's own");
  for (const name of own) {
    const full = `mcp__cbase__${name}`;
    assert.equal(riskOf(full), "read", full);
    for (const mode of ["default", "plan", "acceptEdits"]) assert.equal(gateDecision(mode, riskOf(full)), "allow", `${full} in ${mode}`);
  }
});

test("(2) empty placeholders are dropped, a foreign field with a value stays", () => {
  const sent = {
    action: "enter", kind: "git", title: "MR !45 merged: export invoices as CSV", citation: { kind: "tool", row: 12 },
    collectionId: "", eventId: null, justification: "  ", parts: [], revision: { title: "", text: "", justification: "" }, tags: [],
  };
  assert.deepEqual(withoutEmpty(sent), { action: "enter", kind: "git", title: "MR !45 merged: export invoices as CSV", citation: { kind: "tool", row: 12 } });
  assert.deepEqual(withoutEmpty({ action: "enter", eventId: "tl_1" }), { action: "enter", eventId: "tl_1" }, "a value goes along — the server decides");
  assert.deepEqual(withoutEmpty({ action: "revise", eventId: "tl_1", revision: { title: "New", text: "" } }).revision, { title: "New", text: "" },
    "a revision with one value stays whole");
  assert.match(fs.readFileSync(TIMELINE_MCP, "utf8"), /const \{ outerLoop: _o, revision, \.\.\.rest \} = withoutEmpty\(a\);/, "the handler sends the cleaned arguments");
});

test("(3) the rejection of an unknown field names what the action takes", () => {
  const src = fs.readFileSync(AGENT, "utf8");
  assert.match(src, /const takes = AGENT_FIELDS\[body\.action\]\.filter\(\(k\) => !MARKERS\.includes\(k\)\)\.join\(", "\);/);
  assert.match(src, /— nothing written\. \$\{body\.action\} takes only: \$\{takes\}\./);
});
