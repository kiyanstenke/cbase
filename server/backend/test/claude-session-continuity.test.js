// Two things the Claude CLI decides on its own since the pin 2.1.354, and that cbase takes back:
//
//   (1) THE ACCOUNT. Since 2.1.341 `claude -p` refuses to continue a session that another account or API key began
//       (rolling out). A user who signs in to another Claude account would lose every chat on its next turn. A resumed
//       chat run therefore carries `--allow-account-switch` ("only works with --print", 2.1.354 `--help`); a fresh run
//       does not need it.
//   (2) THE COMPACTION. Since 2.1.334 the CLI's own auto-compact window sits near 400K on 1M models, `-p` included.
//       cbase's thresholds decide (autocompact.js); the CLI may compact only at the model maximum, as up to 2.1.332.
//       `CLAUDE_CODE_AUTO_COMPACT_WINDOW` takes precedence over every setting of the CLI and is capped to the model's
//       maximum (measured with `/context`: Opus 5.5 "31.5k / 500k" without it, "31.5k / 1m" with it). Every Claude child
//       gets it from cleanClaudeEnv — and a project container through ENV_TOGGLE.
//
// The expectations stand VERBATIM, not via the exported constants: a test that reads the constant stays green when
// someone empties it.
//
// Counter-proof: the `--allow-account-switch` push removed => (1) red; pushed without the `sessionId` guard => the
// fresh-run assertion red; the assignment in cleanClaudeEnv removed or the value changed => (2) red; the name missing in
// ENV_TOGGLE => the container assertion red.
import assert from "node:assert/strict";
import test from "node:test";

import { buildClaudeChatArgs, cleanClaudeEnv } from "../electron/server/providers/connectors/claude.js";
import { ENV_TOGGLE, envAllowlist } from "../electron/server/runtime/inProject.js";

const spec = (extra = {}) => ({
  cwd: "/tmp", input: "go", systemPrompt: "sys", addDirs: [], permissionMode: "bypassPermissions",
  mcpConfigPath: "/tmp/x.mcp.json", allowedTools: ["mcp__cbase"], permissionPromptTool: false, ...extra,
});

test("a resumed chat run may continue a session of another account; a fresh run carries no such flag", () => {
  const resumed = buildClaudeChatArgs(spec({ sessionId: "s-1" }));
  assert.equal(resumed.filter((a) => a === "--allow-account-switch").length, 1, "exactly once on a resumption");
  assert.equal(resumed[resumed.indexOf("--resume") + 1], "s-1");
  const forked = buildClaudeChatArgs(spec({ sessionId: "s-1", forkPending: true }));
  assert.ok(forked.includes("--allow-account-switch"), "a fork resumes too");
  const fresh = buildClaudeChatArgs(spec());
  assert.equal(fresh.includes("--allow-account-switch"), false, "no resumption, no flag");
});

test("every Claude child gets the CLI's compaction pinned to the model maximum — cbase's value beats an outside one", () => {
  const before = process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
  try {
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = "400000"; // a value from outside (image, shell) loses
    assert.equal(cleanClaudeEnv().CLAUDE_CODE_AUTO_COMPACT_WINDOW, "10000000");
    delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
    assert.equal(cleanClaudeEnv().CLAUDE_CODE_AUTO_COMPACT_WINDOW, "10000000");
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
    else process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = before;
  }
});

test("the window goes into the project container as a named switch", () => {
  assert.ok(ENV_TOGGLE.includes("CLAUDE_CODE_AUTO_COMPACT_WINDOW"));
  const { names, values } = envAllowlist(cleanClaudeEnv());
  assert.ok(names.includes("CLAUDE_CODE_AUTO_COMPACT_WINDOW"), "the docker child gets `-e CLAUDE_CODE_AUTO_COMPACT_WINDOW`");
  assert.equal(values.CLAUDE_CODE_AUTO_COMPACT_WINDOW, "10000000");
});
