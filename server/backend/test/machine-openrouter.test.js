// A chat of OpenRouter on a connected machine: its loop runs on the server, and every tool that touches the project works there and nowhere else.
//
// SABOTAGE (each seen red):
//   · tools-there.js without `within`, or fileAccess.js that judges a path by its spelling: the file outside is read
//   · tools-there.js that joins paths by the rules of the server: win32 finds no file
//   · tool-runtime.js overCopy that answers no for a machine: the server's own files are looked at
//   · tools-there.js bashThere with setEncoding on the stream: the count of what was taken is wrong and the connection breaks
//   · bashThere without a deadline in the order: the command never ends · with a key of the server in the environment: it is in the frames
//   · target.js without the refusal of a local address · tools-there.js mostOf that lets everything through
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { runBuiltinTool } from "../electron/server/providers/tool-runtime.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { watchBackend } from "./machine-harness.mjs";
import { bash, resultsIn, withEngineThere } from "./machine-openrouter-bench.mjs";

const system = (request) => request.messages[0].content;
const starts = (b) => b.machine.frames().filter((f) => f.t === "start");
/** Everything a folder holds, as one text. */
const allBelow = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { try { return fs.readFileSync(path.join(e.parentPath, e.name), "latin1"); } catch { return ""; } }).join("\n");

for (const paths of ["posix", "win32"]) {
  test(`${paths}: files, search and Bash work in the folder there, and the server looks at no file of the machine itself`, () => {
    const rounds = [];
    return withEngineThere(rounds, async (b) => {
      const at = (rel) => b.machine.remoteOf(path.join(b.folder, rel));
      fs.writeFileSync(path.join(b.folder, "a.txt"), "alpha\nbeta\n");
      fs.writeFileSync(path.join(b.folder, "n.ipynb"), JSON.stringify({ cells: [{ cell_type: "code", source: ["1"], metadata: {}, outputs: [] }], metadata: {}, nbformat: 4, nbformat_minor: 5 }));
      rounds.push(
        { tools: [["Read", { file_path: "a.txt" }], ["Glob", { pattern: "**/*.txt" }], ["Grep", { pattern: "bet", output_mode: "content" }]] },
        { tools: [["Write", { file_path: at("sub/b.txt"), content: "one two" }]] },
        { tools: [["Edit", { file_path: "sub/b.txt", old_string: "one", new_string: "1" }]] },
        { tools: [["MultiEdit", { file_path: "sub/b.txt", edits: [{ old_string: "two", new_string: "2" }, { old_string: "1", new_string: "3" }] }]] },
        { tools: [["NotebookEdit", { notebook_path: at("n.ipynb"), cell_number: 0, new_source: "2 + 2" }]] },
        { tools: [["Glob", { pattern: "sub/*.txt" }], bash("cat sub/b.txt; echo; echo err >&2; exit 3")] },
      );
      const watch = watchBackend({ machine: b.machine });
      try {
        await b.send("Work");
        await b.ended();
        assert.deepEqual(watch.violations, []);
      } finally { watch.restore(); }
      const [read, glob, grep, write, edit, multi, notebook, again, shell] = await b.calls();
      assert.match(read.result, /1\s*alpha\n\s*2\s*beta/);
      assert.ok(glob.result.includes(at("a.txt")), glob.result);
      assert.ok(grep.result.includes(`${at("a.txt")}:2:beta`), grep.result);
      for (const c of [write, edit, multi, notebook]) assert.equal(c.isError, false, `${c.name}: ${c.result}`);
      assert.ok(again.result.includes(at("sub/b.txt")), again.result);
      assert.equal(fs.readFileSync(path.join(b.folder, "sub/b.txt"), "utf8"), "3 2");
      assert.match(JSON.stringify(JSON.parse(fs.readFileSync(path.join(b.folder, "n.ipynb"), "utf8")).cells[0].source), /2 \+ 2/);
      assert.equal(shell.isError, true);
      assert.match(shell.result, /3 2\n(.|\n)*err\n\[Exit code 3\]/);
      assert.equal(resultsIn(b.seen.at(-1))[shell.id], shell.result, "the model gets what the history says");
      assert.ok(system(b.seen[0]).includes(`Working directory: ${b.copy.root}`), "it is told the folder there");
      assert.match(system(b.seen[0]), /the human's own machine "Fake machine"/);
      assert.ok(!system(b.seen[0]).includes(b.dataRoot), "no path of the server");
    }, { paths, inProcess: true });
  });
}

test("a path counts by its place there: not outside, not through a link, not through one whose target does not exist yet", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    const outside = path.join(b.machine.home, "private");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "s.txt"), "hidden");
    fs.symlinkSync(outside, path.join(b.folder, "link"));
    fs.symlinkSync(path.join(outside, "new.txt"), path.join(b.folder, "dangling"));
    const no = [
      ["Read", { file_path: path.join(outside, "s.txt") }], ["Read", { file_path: "../private/s.txt" }], ["Read", { file_path: "link/s.txt" }], ["Read", { file_path: path.join(b.dataRoot, "data", "automater.db") }],
      ["Write", { file_path: "dangling", content: "x" }], ["Write", { file_path: "link/w.txt", content: "x" }], ["Write", { file_path: path.join(b.root, "here.txt"), content: "x" }],
      ["Edit", { file_path: "link/s.txt", old_string: "hidden", new_string: "x" }], ["Glob", { pattern: "*", path: "link" }], ["Grep", { pattern: "hid", path: outside, output_mode: "content" }],
    ];
    rounds.push({ tools: no });
    await b.send("Look");
    await b.ended();
    const calls = await b.calls();
    assert.equal(calls.length, no.length);
    for (const c of calls) { assert.equal(c.isError, true, `${c.name} ${c.input}: ${c.result}`); assert.match(c.result, /allowed area/, c.input); }
    assert.deepEqual(fs.readdirSync(outside), ["s.txt"]);
    assert.equal(fs.readFileSync(path.join(outside, "s.txt"), "utf8"), "hidden");
    assert.equal(fs.existsSync(path.join(b.root, "here.txt")), false);
  });
});

test("Bash there: the cap of a long output, bytes that are no text, the deadline of the machine, nothing detached", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push(
      { tools: [bash("head -c 3000000 /dev/zero | tr '\\0' x; echo THE-END")] },
      { tools: [bash("i=0; while [ $i -lt 4000 ]; do printf '\\377\\376\\200%.0s' 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25; i=$((i+1)); done; echo; echo STILL-HERE")] },
      { tools: [bash("echo begun; sleep 1000", { timeout: 1000 })] },
      { tools: [bash("sleep 1000", { run_in_background: true })] },
      { tools: [bash("echo after")] },
    );
    await b.send("Work");
    await b.ended();
    const [long, bytes, late, detached, after] = await b.calls();
    assert.equal(long.isError, false);
    const told = resultsIn(b.seen.at(-1));
    for (const c of [long, bytes]) { assert.ok(told[c.id].length > 59_000 && told[c.id].length < 62_000, String(told[c.id].length)); assert.match(told[c.id], /characters truncated\]$/); }
    assert.equal(bytes.isError, false);
    assert.equal(b.machine.frames().filter((f) => f.t === "welcome").length, 1, "what counts as taken are the bytes that came: the connection holds");
    assert.match(late.result, /begun\n\[Deadline of 1000 ms expired/);
    assert.equal(detached.isError, true);
    assert.equal(after.result, "after");
    assert.deepEqual(starts(b).filter((f) => f.program === "shell").map((f) => f.deadlineMs), [120_000, 120_000, 1000, 120_000]);
  });
});

test("neither the key of the provider nor another secret of the server reaches the machine", () => {
  const rounds = [{ tools: [bash("env; ps -axo command 2>/dev/null | grep -c cbase; cat .mcp.json 2>/dev/null; true"), ["Write", { file_path: "x.txt", content: "x" }]] }];
  process.env.OPENAI_API_KEY = "sk-placeholder-of-the-server";
  return withEngineThere(rounds, async (b) => {
    await b.call("PUT", "/api/openrouter", { apiKey: "or-placeholder-key", onlyWithoutSaving: false, noDataUsage: false });
    await b.send("Work");
    await b.ended();
    assert.ok(b.engine.keys.includes("or-placeholder-key"), "the server uses it");
    const there = `${JSON.stringify(b.machine.frames())}\n${allBelow(b.machine.home)}\n${JSON.stringify(await b.calls())}`;
    for (const secret of ["or-placeholder-key", "sk-placeholder-of-the-server", b.dataRoot]) assert.ok(!there.includes(secret), secret);
  }).finally(() => { delete process.env.OPENAI_API_KEY; });
});

test("when things go wrong no secret stands in what a person or the model reads, in a log, or there", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    const secrets = ["or-placeholder-key", "mcp-placeholder-secret", "mcp-placeholder-header"];
    await b.call("PUT", "/api/openrouter", { apiKey: secrets[0], onlyWithoutSaving: false, noDataUsage: false });
    await b.call("POST", `/api/workspaces/${b.ws.id}/mcp-servers`, { name: "broken", transport: "stdio", command: process.execPath, args: ["-e", "process.exit(3)"], env: { TOKEN: secrets[1] } });
    await b.call("POST", `/api/workspaces/${b.ws.id}/mcp-servers`, { name: "far", transport: "http", url: "http://127.0.0.1:9/", headers: { Authorization: secrets[2] } });
    rounds.push({ tools: [bash(b.gate("one")), ["Write", { file_path: "/outside.txt", content: "x" }], ["WebFetch", { url: "http://127.0.0.1:9/" }]] }, { status: 500, body: { error: { code: 500, message: "broken" } } });
    await b.send("Work");
    await b.reached("one");
    await b.machine.crashNoted();
    await b.asked(2);
    await b.over();
    assert.ok(b.engine.keys.includes(secrets[0]), "the server uses it");
    const logs = fs.readdirSync(b.root).filter((n) => /^server-\d+\.log$/.test(n)).map((n) => fs.readFileSync(path.join(b.root, n), "utf8"));
    assert.ok(logs.join("").includes("cbase running"), "the log of the server");
    const said = `${logs.join("\n")}\n${JSON.stringify(await b.messages())}\n${JSON.stringify(b.seen)}\n${JSON.stringify(b.machine.frames())}\n${allBelow(b.machine.home)}`;
    for (const secret of secrets) assert.ok(!said.includes(secret), secret);
  });
});

test("WebFetch of a local address says whose it is, and asks nobody", () => {
  const rounds = [{ tools: [["WebFetch", { url: "http://localhost:4000/" }], ["WebFetch", { url: "http://127.0.0.1:4000/x" }]] }];
  return withEngineThere(rounds, async (b) => {
    await b.send("Look");
    await b.ended();
    for (const c of await b.calls()) { assert.equal(c.isError, true); assert.match(c.result, /is Fake machine here; use Bash with curl/); }
  });
});

test("what the person attaches reaches the model and lies there; the paths it is told are those of the machine, also in the next turn", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  let file = "";
  const rounds = [{ tools: [["mcp__cbase__cbase_agenda", {}]] }, null, () => ({ tools: [["Read", { file_path: file }]] })];
  return withEngineThere(rounds, async (b) => {
    const up = async (name, type, body) => { const r = await fetch(`${b.base}/api/chats/${b.chat.id}/attachments?name=${name}`, { method: "POST", headers: { "Content-Type": type, Connection: "close" }, body }); return r.json(); };
    await b.call("POST", `/api/chats/${b.chat.id}/message`, { text: "Look", attachments: [await up("p.png", "image/png", png), await up("plan.txt", "text/plain", "THE-PLAN")] });
    await b.ended();
    assert.equal((await b.calls())[0].isError, false);
    assert.ok(JSON.stringify(b.seen[0].messages).includes(png.toString("base64")), "the image itself");
    const chats = path.join(b.machine.home, "service", "chats");
    [file] = JSON.stringify(b.seen[0].messages).match(new RegExp(`${chats}[^"\\\\\\s]*plan[^"\\\\\\s]*`)) || [];
    assert.ok(file, "the path there");
    await b.send("Read it");
    await waitForTruthy(async () => (await b.calls())[1]?.result, "it is read");
    await b.over();
    assert.match((await b.calls())[1].result, /THE-PLAN/);
    assert.ok(!JSON.stringify(b.seen).includes(b.dataRoot), "the model is told no path of the server");
    await b.machine.forgotten();
  });
});

test("a machine that answers something else is held to the caps, and its answer is only text", async () => {
  const big = "y".repeat(3_000_000);
  const says = (answer) => ({ cwd: "/w", addDirs: [], env: {}, instance: { kind: "machine", machineId: "m", paths: "posix", root: "/w", identifier: "~/machine-c", run: { name: "M", whenThere: async () => { if (answer instanceof Error) throw answer; return answer; } } } });
  for (const [tool, args, answer] of [
    ["Glob", { pattern: "*" }, { total: 1, hits: [{ p: big, m: 1 }] }], ["Write", { file_path: "w.txt", content: "x" }, new Error(big)], ["Grep", { pattern: "x" }, { hits: "none" }],
    ["Read", { file_path: "a.txt" }, { kind: "file", size: 3, data: Buffer.from(big) }], ["Read", { file_path: "a.txt" }, { kind: "file", size: 3, data: Buffer.alloc(40 * 1024 * 1024, "y") }],
    ["Bash", { command: "ls" }, { content: big, isError: false }], ["Read", { file_path: "a.txt" }, {}],
  ]) {
    const r = await runBuiltinTool(tool, args, says(answer));
    assert.equal(typeof r.content, "string", tool);
    assert.ok(r.content.length < 70_000, `${tool}: ${r.content.length}`);
  }
});
