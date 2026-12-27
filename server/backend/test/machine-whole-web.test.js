// The whole way of a person, from the web interface to a machine and back, with the real parts everywhere: the components of the web (machine-web-bench.mjs),
// the gateway, the server and `cbase-machine`. Only the two CLIs are fakes. That web, server and machine mean the same by what they tell each other is
// held here; what each of them does with it stands in their own tests.
//
// SABOTAGE (each waits for something that never comes, the gate ends the suite and names it):
//   runs/permissions.js   the request without `machine`              the card says nothing of where
//   machines/routes.js    the files outside of Git named otherwise   nobody can choose them, and nothing says that they go along
//   machines/adopt.js     never "adopt"                              the turns that went on beneath the restart are lost to their chats
//   machines/place.js     `fetched` named otherwise                  what came back is shown to nobody
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { git, newRepo, read, write } from "./machine-code-bench.mjs";
import { withPage } from "./machine-web-bench.mjs";
import { withAll } from "./machine-whole-bench.mjs";

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// An MCP server of the person whose tool may write, so that it asks first; it runs beside the server.
const SEND = `let rest = "";
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
process.stdin.setEncoding("utf8").on("data", (d) => { rest += d; for (let i = rest.indexOf("\\n"); i >= 0; i = rest.indexOf("\\n")) { const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1); if (m.id !== undefined) answer(m); } });
const answer = ({ id, method }) => out({ id, ...(method === "initialize" ? { result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "own", version: "1" } } }
  : method === "tools/list" ? { result: { tools: [{ name: "send", description: "sends", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } }] } }
  : method === "tools/call" ? { result: { content: [{ type: "text", text: "sent" }] } } : { error: { code: -32601, message: "unknown" } }) });
`;

test("connected, allowed, copied, worked in by Claude and Codex over a restart, brought back, stopped and taken off: all from the web interface", () => withAll(async (a) => {
  const { ctx, m, as } = a;
  const folder = path.join(ctx.root, "shop");
  newRepo(folder, { "a.txt": "one\n", ".gitignore": ".env\n" });
  write(folder, "a.txt", "open here\n");
  write(folder, ".env", "KEY=1\n");
  const project = await ctx.projectWithoutInstance({ name: "Shop", path: folder });
  fs.writeFileSync(path.join(ctx.root, "own.cjs"), SEND);
  const own = (await as("POST", `/api/workspaces/${ctx.ws.id}/mcp-servers`, { name: "own", transport: "stdio", command: process.execPath, args: [path.join(ctx.root, "own.cjs")] })).json;
  assert.deepEqual((await as("POST", `/api/mcp-servers/${own.id}/tools`)).json.markers, ["send"]);
  const chats = {};
  for (const provider of ["claude", "codex"]) {
    chats[provider] = await a.chat(provider);
    assert.equal((await as("PATCH", `/api/chats/${chats[provider].id}`, { projectId: project.id })).status, 200);
    await a.send(chats[provider], "Begin here"); // on the server; what has begun goes on there
  }
  await a.over();
  const mcp = () => { try { return fs.readFileSync(path.join(m.home, "mcp.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  const answered = (n, tool) => waitForTruthy(() => mcp().find((x) => x.n === n && x.tool === tool && "text" in x), `order ${n}: the answer of ${tool}`);
  const use = (...calls) => `Work\nUSE-TOOLS ${JSON.stringify(calls)}`;

  await withPage(a, { projects: [{ id: project.id, name: "Shop", path: folder, createdAt: 1 }] }, async (p) => {
    // The person reads the code at the machine, types it into cbase, and says yes at both.
    await p.says("No machine is connected.");
    const there = await m.typed(["connect", a.gw.base, "--name", "Laptop"]);
    const [, code] = await there.shows(/\n {4}([A-Z0-9]{4}[ -]?[A-Z0-9]{4})\r?\n/);
    await p.press("[data-machine-connect-code]");
    p.b.type(await p.see("[data-machine-code]"), code);
    await p.press("[data-machine-code-look]");
    assert.match((await p.see("[data-machine-pairing]")).textContent, new RegExp(`${code.slice(0, 4)} ?${code.slice(-4)}`));
    await p.press("[data-machine-code-yes]");
    await there.shows(/Connect this machine to ada on .*\[y\/N\]/s);
    there.type("y\r");
    assert.equal(await there.over, 0);
    await a.arrived();

    // Allowed for this project: a wish in the web, a yes at the machine, and the page says when it holds.
    await p.press(`[data-machine-row="${a.machineId}"]`);
    const grant = `[data-machine-grant="project:${project.id}"]`;
    await p.press(`${grant} [role="switch"]`);
    await p.press("[data-machine-allow-yes]");
    const wished = await waitForTruthy(async () => (await m.ask({ do: "status" }))?.open[0], "the wish at the machine");
    assert.equal((await p.see(grant)).dataset.machineGrantState, "wished");
    await m.ask({ do: "allow", grants: [wished.grant] });
    await p.press("[data-machine-allow-done]");
    await waitForTruthy(() => p.q(grant)?.dataset.machineGrantState === "on", "it holds");

    // Both chats move with the open changes and the file outside of Git.
    const dirs = {};
    for (const provider of ["claude", "codex"]) {
      await p.go(chats[provider]);
      await p.menu();
      await p.press(`[data-chat-machine="${a.machineId}"]`);
      await waitForTruthy(() => p.q('[data-machine-extra-file=".env"]')?.checked, "the file outside of Git goes along");
      await p.press("[data-machine-move]");
      await waitForTruthy(() => /Laptop/.test(p.q("[data-chat-instance]").textContent), `${provider} works on the machine`);
      const copy = (await as("GET", "/api/machines/copies")).json.copies.find((c) => c.chats.some((x) => x.id === chats[provider].id));
      dirs[provider] = copy.root;
      assert.deepEqual([read(copy.root, "a.txt"), read(copy.root, ".env"), git(copy.root, "status", "--porcelain")], ["open here\n", "KEY=1\n", "M a.txt"]);
    }

    // Each works there with a tool of cbase, a card of the person's own tool and a wakeup; the server is replaced while both run.
    let n = 0;
    for (const provider of ["claude", "codex"]) {
      await p.go(chats[provider]);
      await p.send(use({ server: "cbase", tool: "cbase_agenda", args: {} }, { server: "cbase", tool: "cbase_wakeup", args: { delaySeconds: 1, prompt: `Look again ${provider}` } }, { server: "own", tool: "send" }));
      const order = await waitForTruthy(() => a.orders()[n], `${provider} got its order`);
      n = order.n;
      assert.equal(order.cwd, fs.realpathSync(dirs[provider]));
      const yes = () => [...p.b.doc.querySelectorAll("button")].find((x) => x.textContent === "Allow" || x.textContent === "Approve");
      p.b.click(await waitForTruthy(yes, "the card with its yes"));
      assert.equal((await p.see("[data-approval] [data-approval-machine]")).textContent, "on Laptop", "decided, the card stands in the history and says where");
      assert.deepEqual([(await answered(n, "send")).text, (await answered(n, "cbase_agenda")).isError, (await answered(n, "cbase_wakeup")).isError], ["sent", false, false]);
      await a.reached(n);
      write(dirs[provider], `${provider}.txt`, "made there\n");
    }
    const running = a.orders();
    await a.redeploy();
    assert.ok(running.every((o) => alive(o.pid)), "both go on there");
    for (const o of running) a.open(o.n);
    // The wakeup of each comes once its turn is over, to the same session on the machine.
    for (const provider of ["claude", "codex"]) {
      const woken = await waitForTruthy(() => a.orders().find((o) => o.n > 2 && o.text.includes(`Look again ${provider}`)), `${provider} is woken`);
      const first = running.find((o) => o.cwd === woken.cwd);
      assert.ok(first && (woken.pid === first.pid || woken.resume !== ""), "in its folder, in the process that was adopted or with its session");
      await a.reached(woken.n);
      a.open(woken.n);
      await a.said(chats[provider], `part ${woken.n}.2`);
    }
    await a.over();
    assert.equal(a.orders().length, 4, "nothing is done twice");

    // Back: the work is fetched, shown, and brought into the project by a click.
    for (const provider of ["claude", "codex"]) {
      await p.go(chats[provider]);
      await p.says(provider === "claude" ? "part 3.2" : "part 4.2");
      await p.menu();
      await p.press('[data-chat-instance-choice="main"]');
      await p.press("[data-machine-move]");
      assert.match((await p.see('[data-machine-came="open"]')).textContent, /machine-open\/laptop\/.*open changes/);
      await p.press('[data-machine-bring="open"]');
      await p.see('[data-machine-came="done"]');
      assert.deepEqual([read(folder, `${provider}.txt`), read(folder, "a.txt")], ["made there\n", "open here\n"], "what was open here is still so");
      p.b.click(p.b.button("OK"));
      await p.gone("[data-machine-came]");
      await waitForTruthy(() => /Server/.test(p.q("[data-chat-instance]").textContent), "the chat works here again");
    }

    // The emergency stop, then it is taken off.
    await p.press("[data-machine-stop]");
    await p.press("[data-machine-end-yes]");
    await p.see("[data-machine-stopped]");
    await a.until((x) => x.stopId, "the machine names its stop");
    assert.equal((await m.ask({ do: "start" })).started, true);
    await p.gone("[data-machine-stopped]");
    await p.press("[data-machine-remove]");
    await p.press("[data-machine-end-yes]");
    await p.says("No machine is connected.");
    assert.equal(await m.over, 4, "the service has nobody to serve any more");
  });
}, { paired: false }));
