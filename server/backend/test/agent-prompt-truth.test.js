// The prompt of a run names only the folders, rules and tools THIS run has. Measured on the prompt the CLI really gets (real server,
// real agent core, fake Claude), not on the builders alone.
//
//   (1) A subagent with isolation:"worktree": its working folder is the worktree — said once, with branch and the word about
//       committing; no sentence calls the project folder (or the workspace) its place of work; each memory file of its repo stands
//       ONCE, in the version of its worktree. A file the worktree does not have (ignored by git) comes from the main folder.
//   (2) A subagent without a worktree: byte for byte the focus as before, no worktree section.
//   (3) The same in a relocated project (own project container), and for a chat that works in a worktree itself: its main run, and a
//       subagent that shares the worktree.
//   (4) The rule against background shells: an agent below the chat has no cbase_monitor — neither rule nor refusal sends it there.
//   (5) The base block names only tools of the run's offering, and what the app can do today.
//   (7) A worktree branched off the worktree of the chat: each memory file once. (8) A project below the root of its repo: its memory
//       in the version of the worktree; an import the worktree lacks (ignored by git) comes from the main folder.
//   (6) The frame of a workflow agent with a schema does not call the last text its return value.
//
// COUNTER-TESTS: worktreeOfAgent without `behind` => (7) red; projectMemoryPrompt without the counterparts of the main folders, or
// takeImport without `origins` => (8) red; agent-runtime.js without `worktree` in the spec request => (1) red; projectFocusPrompt without `worktree` => (1)
// and (3) red; projectMemory without `twins` => (1) and (3) red (the rule stands twice); runs/agents.js without `shellRule` or
// claude.js without `monitor` in bashGuardSettings => (4) red; the sentence about child chats without `agenda` => (5) red;
// workflowAgentFrame with TEXT_RESULT in front of a given result => (6) red.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { SECRETS_RULE, SECRETS_RULE_AGENT } from "../electron/mcp/credentials-set.js";
import { DETACH_REFUSAL, DETACH_REFUSAL_WITHOUT_MONITOR, DETACH_RULE, detachRuleWithoutMonitor } from "../electron/mcp/detach-rule.js";
import { offeringNames, runOffers } from "../electron/mcp/offering.js";
import { WORKFLOW_AGENT_FRAME, workflowAgentFrame } from "../electron/server/dynworkflows/frame.js";
import { STRUCTURE_FRAME } from "../electron/server/dynworkflows/structured.js";
import { builtinToolDefs, runBuiltinTool } from "../electron/server/providers/tool-runtime.js";
import { outputsSentence } from "../electron/server/runs/outputs.js";
import { SET_PORTS_IN_PROJECT, buildSystemPrompt, projectFocusPrompt } from "../electron/server/runs/system-prompt.js";
import * as store from "../electron/server/store.js";
import { fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";

const LOG = `
  const log = (tag) => {
    fs.writeFileSync(path.join(LOCATION, "prompt-" + tag + ".txt"), arg("--append-system-prompt") || "");
    fs.writeFileSync(path.join(LOCATION, "cwd-" + tag + ".txt"), process.cwd());
    fs.writeFileSync(path.join(LOCATION, "settings-" + tag + ".txt"), arg("--settings") || "");
  };`;
const MAIN = `${LOG}
  const everything = ((msg.message && msg.message.content) || []).map((c) => (c && c.text) || "").join("\\n").replaceAll("&quot;", '"'); // a child's task arrives escaped
  log((/NAME=([^;]+);/.exec(everything) || [])[1] || "other");
  const calls = everything.includes("CALLS:") ? JSON.parse(everything.slice(everything.indexOf("CALLS:") + 6).split("\\n")[0]) : [];
  for (const { tag, ...rest } of calls) {
    const id = "toolu_" + tag;
    const input = { run_in_background: false, description: "Part " + tag, prompt: "TAG=" + tag + ";", ...rest };
    say({ type: "assistant", message: { id: "m_" + tag, content: [{ type: "tool_use", id, name: "mcp__cbase__cbase_agent", input }] } });
    const r = await mcpCall("cbase_agent", input);
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: textOf(r) }] } });
    fs.writeFileSync(path.join(LOCATION, "result-" + tag + ".txt"), textOf(r));
  }
  finished();
  say({ type: "result", result: "finished", session_id: "main-session" });`;
const SUB = `${LOG}
  const tag = (/TAG=([^;]+);/.exec(text) || [])[1] || "x";
  log(tag);
  finished();
  say({ type: "result", result: "ok", session_id: "sub-session" });`;

const GIT = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "core.excludesFile=/dev/null", "-c", "init.defaultBranch=main"];
const git = (cwd, ...args) => {
  const r = spawnSync("git", [...GIT, ...args], { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const count = (text, part) => text.split(part).length - 1;

/** A project that IS a repo, with a checked-in memory (root and subfolder, a rule for some files) and an ignored local one. */
async function projectWithRepo({ base, ws, root }) {
  const dir = path.join(root, "workspace", "till");
  const project = await json(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", body: JSON.stringify({ name: "Till", path: dir }) });
  fs.mkdirSync(path.join(dir, "pkg"), { recursive: true });
  fs.mkdirSync(path.join(dir, ".claude", "rules"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".gitignore"), "CLAUDE.local.md\n");
  fs.writeFileSync(path.join(dir, "CLAUDE.md"), "TILL-RULE: amounts in cents.\n");
  fs.writeFileSync(path.join(dir, "CLAUDE.local.md"), "LOCAL-RULE: only on this machine.\n");
  fs.writeFileSync(path.join(dir, "pkg", "AGENTS.md"), "PKG-RULE\n");
  fs.writeFileSync(path.join(dir, ".claude", "rules", "sql.md"), "---\npaths: \"**/*.sql\"\n---\nSQL-RULE\n");
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "start");
  return { project, dir };
}
async function projectChat({ base, ws }, project) {
  const chat = await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId: project.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" }) });
  await json(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title: "Prompt truth" }) });
  return chat;
}
async function turn({ base, waitForLog, waitForIdle }, chatId, name, calls) {
  await json(`${base}/api/chats/${chatId}/message`, { method: "POST", body: JSON.stringify({ text: `NAME=${name}; CALLS:${JSON.stringify(calls)}` }) });
  await waitForLog(chatId, (l) => l.some((m) => m.role === "meta"));
  await waitForIdle();
}

/** What the runs of this server got: their system prompt, their folder and their hook settings, by tag. */
const seenBy = (root) => (tag) => ({
  prompt: fs.readFileSync(path.join(root, `prompt-${tag}.txt`), "utf8"),
  cwd: fs.readFileSync(path.join(root, `cwd-${tag}.txt`), "utf8"),
  settings: fs.readFileSync(path.join(root, `settings-${tag}.txt`), "utf8"),
});
const section = (sp, title) => (sp.split(`${title}\n`)[1] || "").split(/\n\n# /)[0];
const START_IN_WORKSPACE = "You start in the workspace folder, but your work and attention should concentrate on this project";

test("(1)(2) a subagent in a worktree of its own: one working folder, the commit rule, every memory file once; without one the focus as before", async () => {
  await withAgentsServer(async (ctx) => {
    const { project, dir } = await projectWithRepo(ctx);
    const chat = await projectChat(ctx, project);
    await turn(ctx, chat.id, "main", [{ tag: "own", isolation: "worktree" }, { tag: "plain" }]);
    const seen = seenBy(ctx.root);
    const own = seen("own"), plain = seen("plain"), main = seen("main");

    const wt = /Your working folder is a Git worktree of your own: (.+?) \(branch (cbase\/agent-\S+), branched off the HEAD of (.+?)\)/.exec(own.prompt);
    assert.ok(wt, own.prompt);
    assert.equal(own.cwd.endsWith(path.basename(wt[1])), true, `the folder it names is the one it ran in: ${own.cwd}`);
    assert.equal(fs.realpathSync(wt[3]), fs.realpathSync(dir));
    assert.ok(own.prompt.includes(`Commit your work on the branch ${wt[2]}`));
    assert.ok(section(own.prompt, "# Project focus").includes(`You do not work in this folder but in a Git worktree: ${wt[1]}.`), own.prompt);
    assert.doesNotMatch(own.prompt, /You start in the workspace folder|work in its folder|Your working folder is this project folder/, "no other place of work");

    const memory = own.prompt.slice(own.prompt.indexOf("# Project memory"));
    for (const [what, file] of [["the memory file", "CLAUDE.md"], ["the rule for some files", path.join(".claude", "rules", "sql.md")], ["the memory of the subfolder", path.join("pkg", "AGENTS.md")]]) {
      assert.equal(count(memory, `/${file}\n`) + count(memory, `/${file}\``), 1, `${what} once:\n${memory}`);
    }
    assert.equal(count(memory, "TILL-RULE"), 1);
    assert.ok(memory.includes(`## ${path.basename(wt[1])}/CLAUDE.md`), "in the version of the worktree");
    assert.ok(!memory.includes(`${dir}/`), `no path into the main folder:\n${memory}`);
    assert.equal(count(memory, "LOCAL-RULE"), 1, "what git ignores comes from the main folder");

    assert.ok(section(plain.prompt, "# Project focus").includes(START_IN_WORKSPACE));
    assert.equal(section(plain.prompt, "# Project focus"), section(main.prompt, "# Project focus"), "the main run's focus, byte for byte");
    assert.doesNotMatch(plain.prompt, /worktree/i);
  }, { claude: fakeClaude({ main: MAIN, sub: SUB }) });
});

test("(3) a chat that works in a worktree: its main run and its subagent name it, and only the main run gets the commit rule of the chat", async () => {
  await withAgentsServer(async (ctx) => {
    const { project, dir } = await projectWithRepo(ctx);
    const parent = await projectChat(ctx, project);
    const calls = JSON.stringify([{ tag: "shared" }]);
    const kid = await json(`${ctx.base}/api/chats/${parent.id}/child-chats`, { method: "POST", body: JSON.stringify({ task: `NAME=kid; CALLS:${calls}`, title: "Kid", worktree: true }) });
    await ctx.waitForTruthy(() => fs.existsSync(path.join(ctx.root, "result-shared.txt")), "the child's subagent reported");
    await ctx.waitForIdle();
    const seen = seenBy(ctx.root);
    const info = store.chatWorktree(kid.chat.id);
    assert.ok(info?.dir, JSON.stringify(kid));
    for (const [who, r] of [["the child chat", seen("kid")], ["its subagent", seen("shared")]]) {
      assert.equal(fs.realpathSync(r.cwd), fs.realpathSync(info.dir), `${who} works there`);
      assert.ok(section(r.prompt, "# Project focus").includes(`but in a Git worktree: ${info.dir}.`), `${who}: ${r.prompt.slice(-2500)}`);
      assert.ok(!r.prompt.includes(START_IN_WORKSPACE), who);
      assert.ok(section(r.prompt, "# Own worktree").includes(`(branch ${info.branch}, `), who);
      assert.equal(count(r.prompt, "TILL-RULE"), 1, `${who}: the memory once`);
      assert.ok(!r.prompt.slice(r.prompt.indexOf("# Project memory")).includes(`${dir}/`), `${who}: no path into the main folder`);
    }
    assert.match(seen("kid").prompt, /The chat that started you merges it/);
    assert.doesNotMatch(seen("shared").prompt, /The chat that started you|git switch -c/);
    assert.match(seen("shared").prompt, /You share this worktree with the chat and its other agents: stay on its branch\./);
  }, { claude: fakeClaude({ main: MAIN, sub: SUB }) });
});

test("(7) the memory in a worktree of a worktree: a child chat's subagent with one of its own reads each file once", async () => {
  await withAgentsServer(async (ctx) => {
    const { project, dir } = await projectWithRepo(ctx);
    const parent = await projectChat(ctx, project);
    const calls = JSON.stringify([{ tag: "iso", isolation: "worktree" }]);
    const kid = await json(`${ctx.base}/api/chats/${parent.id}/child-chats`, { method: "POST", body: JSON.stringify({ task: `NAME=kid; CALLS:${calls}`, title: "Kid", worktree: true }) });
    await ctx.waitForTruthy(() => fs.existsSync(path.join(ctx.root, "result-iso.txt")), "the child's subagent reported");
    await ctx.waitForIdle();
    const { prompt } = seenBy(ctx.root)("iso");
    const memory = prompt.slice(prompt.indexOf("# Project memory"));
    assert.equal(count(memory, "TILL-RULE"), 1, memory);
    assert.equal(count(memory, "LOCAL-RULE"), 1, "what git ignores comes from the main folder");
    for (const other of [dir, store.chatWorktree(kid.chat.id).dir]) assert.ok(!memory.includes(`${other}/`), `no path into ${other}:\n${memory}`);
  }, { claude: fakeClaude({ main: MAIN, sub: SUB }) });
});

test("(8) a project below the root of its repo: its memory in the version of the worktree, imports of ignored files from the main folder", async () => {
  await withAgentsServer(async (ctx) => {
    const repo = path.join(ctx.root, "workspace"), dir = path.join(repo, "app");
    const project = await json(`${ctx.base}/api/workspaces/${ctx.ws.id}/projects`, { method: "POST", body: JSON.stringify({ name: "App", path: dir }) });
    fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
    fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
    fs.writeFileSync(path.join(repo, ".gitignore"), "local.md\n");
    fs.writeFileSync(path.join(repo, "CLAUDE.md"), "SHOP-RULE @docs/local.md\n");
    fs.writeFileSync(path.join(repo, "docs", "local.md"), "SHOP-LOCAL\n");
    fs.writeFileSync(path.join(dir, "CLAUDE.md"), "APP-RULE @docs/local.md @docs/shared.md\n");
    fs.writeFileSync(path.join(dir, "docs", "local.md"), "APP-LOCAL\n");
    fs.writeFileSync(path.join(dir, "docs", "shared.md"), "APP-SHARED\n");
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "start");
    fs.appendFileSync(path.join(dir, "CLAUDE.md"), "NOT-COMMITTED\n");
    const chat = await projectChat(ctx, project);
    await turn(ctx, chat.id, "main", [{ tag: "own", isolation: "worktree" }]);
    const { prompt } = seenBy(ctx.root)("own");
    const memory = prompt.slice(prompt.indexOf("# Project memory"));
    for (const part of ["SHOP-RULE", "SHOP-LOCAL", "APP-RULE", "APP-LOCAL", "APP-SHARED"]) assert.equal(count(memory, part), 1, `${part} once:\n${memory}`);
    assert.ok(!memory.includes("NOT-COMMITTED"), "the version of the worktree, not the one lying in the main folder");
    assert.doesNotMatch(memory, /Instructions for parts of the tree/, "in full, not as a line in the list");
  }, { claude: fakeClaude({ main: MAIN, sub: SUB }) });
});

test("(3) relocated project: the worktree is the place of work, the sentences about the container stay", () => {
  const proj = { id: "p", name: "Till", path: "/p/till" };
  const main = projectFocusPrompt(proj, { converted: true });
  const own = projectFocusPrompt(proj, { converted: true, worktree: "/r/worktrees/agent-1" });
  assert.match(main, /\nYour working folder is this project folder: the chat runs in the project's own container/);
  assert.doesNotMatch(own, /Your working folder is this project folder/);
  assert.match(own, /\nYou do not work in this folder but in a Git worktree: \/r\/worktrees\/agent-1\. Besides, the chat runs in the project's own container/);
  assert.ok(own.includes(SET_PORTS_IN_PROJECT));
});

test("(4) the rule against background shells: every agent with a shell reads it, and rule and refusal name only ways it has", async () => {
  await withAgentsServer(async (ctx) => {
    const { project } = await projectWithRepo(ctx);
    const chat = await projectChat(ctx, project);
    await turn(ctx, chat.id, "main", [{ tag: "full" }, { tag: "reader", tools: ["Read", "Grep"] }, { tag: "shell", tools: ["Bash"] }]);
    const seen = seenBy(ctx.root);
    const refusal = (tag) => {
      const command = JSON.parse(seen(tag).settings).hooks.PreToolUse[0].hooks[0].command;
      const r = spawnSync("/bin/sh", ["-c", command], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm test &" } }), encoding: "utf8" });
      return JSON.parse(r.stdout).hookSpecificOutput.permissionDecisionReason;
    };
    assert.ok(seen("main").prompt.includes(DETACH_RULE));
    assert.equal(refusal("main"), DETACH_REFUSAL);
    assert.ok(seen("full").prompt.includes(detachRuleWithoutMonitor({ service: true })));
    assert.ok(seen("shell").prompt.includes(detachRuleWithoutMonitor({ service: false })), "without cbase_service_start in its list");
    for (const tag of ["full", "shell"]) assert.equal(refusal(tag), DETACH_REFUSAL_WITHOUT_MONITOR);
    assert.doesNotMatch(seen("reader").prompt, /run_in_background/, "no shell, no rule");
    // Secret values: the main agent's sentence, and every agent's, whatever tools it has (it reads them from its task or a file too).
    assert.ok(seen("main").prompt.includes(SECRETS_RULE));
    for (const tag of ["full", "shell", "reader"]) assert.ok(seen(tag).prompt.includes(SECRETS_RULE_AGENT), `${tag}: the rule about secrets`);
    for (const tag of ["full", "shell", "reader"]) assert.doesNotMatch(seen(tag).prompt, /cbase_monitor/, `${tag} has no monitor`);
  }, { claude: fakeClaude({ main: MAIN, sub: SUB }) });
  // The loop engine: the description of its Bash, and its refusal.
  const bash = (o) => builtinToolDefs(o).find((d) => d.name === "Bash").description;
  assert.ok(bash().includes(DETACH_RULE));
  assert.ok(bash({ monitor: false, service: false }).includes(detachRuleWithoutMonitor({ service: false })));
  assert.doesNotMatch(bash({ monitor: false }), /cbase_monitor/);
  assert.equal((await runBuiltinTool("Bash", { command: "x &" }, { cwd: "/", monitor: false })).content, DETACH_REFUSAL_WITHOUT_MONITOR);
  assert.equal((await runBuiltinTool("Bash", { command: "x &" }, { cwd: "/" })).content, DETACH_REFUSAL);
  const spec = (env) => ({ mcpServers: { cbase: { env } } });
  assert.equal(runOffers(spec({}), "cbase_monitor"), true);
  assert.equal(runOffers(spec({ CBASE_AGENT_DEPTH: "1" }), "cbase_monitor"), false);
  assert.equal(runOffers(spec({ CBASE_WORKFLOW_AGENT: "a" }), "cbase_monitor"), false);
});

test("(5) every cbase tool the base block names is in the offering of the run that reads it", () => {
  const named = (text) => [...new Set([...text.matchAll(/\bcbase_[a-z_]*[a-z]\b/g)].map((m) => m[0]))];
  const missing = (text, env) => { const has = new Set(offeringNames(env)); return named(text).filter((n) => !has.has(n)); };
  const coding = buildSystemPrompt("", { agenda: true }), special = buildSystemPrompt("", { agenda: false });
  // Families written with a star or a slash (cbase_context_*, cbase_artifacts_list/read/write/delete) end on a real name or a prefix.
  const prefix = (n) => offeringNames({}).some((x) => x.startsWith(`${n}_`));
  assert.deepEqual(missing(coding, {}).filter((n) => !prefix(n)), []);
  assert.deepEqual(missing(special, { CBASE_ONLY_SUBAGENTS: "1" }).filter((n) => !prefix(n)), [], "a special run has no agenda and no child chats");
  for (const n of ["cbase_ask", "cbase_lsp", "cbase_codemap"]) assert.ok(named(special).includes(n), n);
  assert.ok(named(coding).includes("cbase_child_chat"));
  assert.match(coding, /cbase_ask \(.*then end your turn .* instead of any question tool of your provider/);
  // Ways the user has: forwarding is not the only one any more.
  assert.doesNotMatch(coding, /only through port forwarding/);
  assert.match(coding, /through port forwarding or a preview link they create themselves/);
  // The outputs open in the app, not only images and Markdown.
  assert.doesNotMatch(outputsSentence("/x"), /images and Markdown directly/);
  assert.match(outputsSentence("/x"), /opens right there \(images, text, code, tables, PDF, Office files\), the rest as a download/);
});

test("(6) the frame of a workflow agent says ONE thing about its result: the last text, or with a schema the object", () => {
  const object = workflowAgentFrame(STRUCTURE_FRAME);
  for (const f of [WORKFLOW_AGENT_FRAME, object]) {
    assert.match(f, /You are a WORKFLOW AGENT of cbase: /);
    assert.match(f, /There is no human in this run/);
    assert.match(f, /for checking, use browser_take_screenshot/);
  }
  assert.match(WORKFLOW_AGENT_FRAME, /your last text goes back VERBATIM/);
  assert.doesNotMatch(WORKFLOW_AGENT_FRAME, /StructuredOutput/);
  assert.ok(object.endsWith(STRUCTURE_FRAME));
  assert.doesNotMatch(object, /VERBATIM|raw JSON|in your last text/);
});
