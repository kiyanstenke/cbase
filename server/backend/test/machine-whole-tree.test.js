// A tree of chats over the server and a connected machine, with the real parts everywhere (machine-whole-bench.mjs): the gateway, the server, the web page of the
// person, `cbase-machine`, an iPhone that signs. Only the CLIs and the two Dockers are fakes. What each part does with it stands in its own tests; here, that
// they mean the same by it, and that a restart of the server in the middle takes nothing away.
//
// SABOTAGE (each seen red; the names are those of the tests; what waits for something that never comes hangs, the gate ends the suite and names it):
//   chats/child-chats.js   `machine` not handed on              → its child begins on the server (hangs)
//   machine/approval.js    no signature fits                    → nothing begins there although the phone signed (hangs)
//   machines/data.js       `copied` left out                    → no data of the server there (hangs)
//   machines/run.js        `mcpThere` left out for a turn that was found again → codex there: "nothing of the server on its command line"
//   chats/child-reports.js the report without the branches      → the chat that is woken does not know where the work is
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { commit, git, newRepo, read, write } from "./machine-code-bench.mjs";
import { DB, freePort, port } from "./machine-services-bench.mjs";
import { withPage } from "./machine-web-bench.mjs";
import { withAll } from "./machine-whole-bench.mjs";

const MODEL = { claude: "claude::claude-haiku-4-5-20251001", codex: "codex::gpt-5.6-sol" };
const ROWS = ["first order", "second order"];
const use = (text, ...calls) => `${text}\nUSE-TOOLS ${JSON.stringify(calls)}`;
const cbase = (tool, args, more = {}) => ({ server: "cbase", tool, args, ...more });
const answerOf = (words, n, tool) => waitForTruthy(() => words.mcp().find((x) => x.n === n && x.tool === tool && "text" in x), `order ${n}: the answer of ${tool}`);
// An MCP server of the person whose tool may write, so that it asks first; it runs beside the server.
const SEND = `let rest = "";
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
process.stdin.setEncoding("utf8").on("data", (d) => { rest += d; for (let i = rest.indexOf("\\n"); i >= 0; i = rest.indexOf("\\n")) { const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1); if (m.id !== undefined) answer(m); } });
const answer = ({ id, method }) => out({ id, ...(method === "initialize" ? { result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "own", version: "1" } } }
  : method === "tools/list" ? { result: { tools: [{ name: "send", description: "sends", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } }] } }
  : method === "tools/call" ? { result: { content: [{ type: "text", text: "sent" }] } } : { error: { code: -32601, message: "unknown" } }) });
`;

for (const [top, below] of [["claude", "codex"], ["codex", "claude"]]) {
  test(`${top} on the server gives a task of the board to ${below} on a machine: signed by an iPhone, with a service and the data of the server, over a restart, and back`, () => withAll(async (a) => {
    const { ctx, as, server, docker } = a;
    const folder = path.join(fs.realpathSync(ctx.root), "shop"), WEB = await freePort(), STORE = await freePort();
    const services = { web: { image: "shop/web:1", ports: [port(WEB)], depends_on: { db: { condition: "service_healthy", required: true } } }, db: { ...DB, ports: [port(STORE, 5432)] } };
    newRepo(folder, { "a.txt": "one\n", "compose.yaml": JSON.stringify({ services, volumes: { dbdata: {} } }) });
    write(folder, "open.txt", "open here\n");
    docker.here.runs({ project: "shop", service: "db", root: folder, env: { POSTGRES_USER: "app", POSTGRES_PASSWORD: "of-the-server", POSTGRES_DB: "shop" }, dbs: { postgres: { size: 7, rows: [] }, shop: { size: 5000, rows: ROWS } } });
    const project = await ctx.projectWithoutInstance({ name: "Shop", path: folder });
    const ok = async (...x) => { const r = await as(...x); assert.ok(r.status < 300, `${x[0]} ${x[1]}: ${r.status} ${r.text}`); return r.json; };
    const web = await ok("POST", "/api/project-services", { projectId: project.id, name: "web", port: WEB, startCommand: "docker compose up -d web" });
    fs.writeFileSync(path.join(ctx.root, "own.cjs"), SEND);
    const own = await ok("POST", `/api/workspaces/${ctx.ws.id}/mcp-servers`, { name: "own", transport: "stdio", command: process.execPath, args: [path.join(ctx.root, "own.cjs")] });
    assert.deepEqual((await ok("POST", `/api/mcp-servers/${own.id}/tools`)).markers, ["send"]);
    const lead = await a.chat(top);
    await ok("PATCH", `/api/chats/${lead.id}`, { projectId: project.id });
    const { entry } = await ok("POST", `/api/chats/${lead.id}/board`, { title: "Cart", text: "Build the cart.", status: "open" });
    const task = async () => (await ok("GET", `/api/chats/${lead.id}/board`)).entries.find((x) => x.id === entry.id);
    const begin = use("Have it built", cbase("cbase_child_chat", { action: "start", title: "The cart", entry: entry.id, machine: "Laptop", model: MODEL[below], task: use("Build the cart",
      cbase("cbase_service_start", { id: web.id }), { server: "own", tool: "send" }, cbase("cbase_child_chat", { action: "report", state: "done", text: "The cart stands.", entry: entry.id }, { at: "built" })) }));

    // Nobody has allowed it there yet: the agent hears that, and nothing is begun. Then an iPhone signs exactly this project.
    await a.send(lead, begin);
    const no = await answerOf(server, 1, "cbase_child_chat");
    assert.deepEqual([no.isError, /not allowed for this project/.test(no.text)], [true, true], no.text);
    server.open(1);
    await a.over();
    assert.deepEqual([(await task()).status, (await ok("GET", "/api/machines/copies")).copies], ["open", []]);
    const phone = await a.phone("Ada's phone");
    await phone.allow({ kind: "project", ref: project.id, name: "Shop" });

    await a.send(lead, begin);
    const yes = await answerOf(server, 2, "cbase_child_chat");
    assert.equal(yes.isError, false, yes.text);
    server.open(2);
    const [order] = await waitForTruthy(() => a.orders().length && a.orders(), "its child works there");
    const [copy] = (await ok("GET", "/api/machines/copies")).copies, child = copy.chats[0];
    assert.deepEqual([fs.realpathSync(order.cwd), read(copy.root, "open.txt"), (await task()).status], [fs.realpathSync(copy.root), "open here\n", "in_progress"]);
    assert.ok(order.text.includes("The chat that started you chose this place"), order.text);

    await withPage(a, { projects: [{ id: project.id, name: "Shop", path: folder, createdAt: 1 }] }, async (p) => {
      await p.go(child);
      // The service waits for the person, who sees what comes along; the tool of the person waits for a yes, and the card says where.
      assert.equal((await answerOf(a, 1, "cbase_service_start")).isError, false);
      await p.press("[data-machine-data-copy]");
      const card = () => p.q("[data-permission]");
      const { permission: asked } = (await waitForTruthy(card, "the card of its question")).dataset;
      // The chat that gave the task hears that its child stands and waits for the person.
      const heard = await waitForTruthy(() => server.orders()[2], "the chat on the server is told");
      assert.match(heard.text, /It waits for an answer from the person/);
      await server.reached(3);
      server.open(3);
      const there = () => docker.there.state();
      await waitForTruthy(() => there().containers.filter((c) => c.running).length === 2, "the service and its database run there");
      assert.deepEqual(there().volumes[`cbase-${copy.id}_dbdata`]?.dbs.shop.rows, ROWS);
      assert.ok(docker.here.state().containers.every((c) => c.service === "db" && c.running), "nothing of it runs here, and the database here is as it was");
      commit(copy.root, "cart.txt", "made there\n");
      await waitForTruthy(async () => (await a.active()).runs === 1, "only the child is at work");

      // The server is replaced while its question stands. It is asked once more, the yes reaches the agent there, and that reports to the new server.
      await a.redeploy();
      await waitForTruthy(() => card() && card().dataset.permission !== asked, "the new server asks");
      p.b.click([...card().querySelectorAll("button")].find((x) => x.textContent === "Allow" || x.textContent === "Approve"));
      assert.equal((await answerOf(a, 1, "send")).text, "sent");
      assert.equal((await p.see("[data-approval] [data-approval-machine]")).textContent, "on Laptop");
      a.open("1.built");
      const said = await answerOf(a, 1, "cbase_child_chat");
      assert.equal(said.isError, false, said.text);
      const state = async () => (await ok("GET", `/api/chats/${child.id}/machine/services`)).services.find((s) => s.id === web.id);
      await waitForTruthy(async () => { const s = await state(); return s.running && !s.away; }, "the service goes on, and the new server knows it");
      await a.reached(1);
      a.open(1);
      // What became of the data and the service reaches it as its next message, with the tools and the prompt it had: only then is it done.
      const next = await waitForTruthy(() => a.orders()[1], "it is told of the service");
      assert.match(next.text, /db was copied from the server\. The service has been started/);
      assert.ok(next.text.includes("# Where you work") || below === "claude", "in the prompt of a new process");
      assert.deepEqual(next.argv.filter((x) => x.includes(ctx.root) || x.includes("cbase-mcp")), [], "nothing of the server on its command line");
      await a.reached(2);
      a.open(2);

      // Its report wakes the chat that gave the task, with the branch the work stands on.
      const branch = `machine/laptop/${child.id.slice(0, 8)}/main`;
      const woken = await waitForTruthy(() => server.orders().slice(3).find((o) => o.text.includes("The cart stands.")), "the chat on the server is woken");
      assert.ok(woken.text.includes(branch), woken.text);
      assert.deepEqual([git(folder, "show", `${branch}:cart.txt`), read(folder, "a.txt"), fs.existsSync(path.join(folder, "cart.txt")), (await task()).status], ["made there", "one\n", false, "done"]);
      await server.reached(woken.n);
      server.open(woken.n);
      await a.over();
      assert.deepEqual([a.orders().length, server.orders().length], [2, 4], "nothing is done twice");

      // It is brought back by the person: its services end with it, its data stays with the folder.
      await p.menu();
      await p.press('[data-chat-instance-choice="main"]');
      await p.press("[data-machine-move]");
      await p.see('[data-machine-came="open"]');
      await waitForTruthy(() => there().containers.every((c) => !c.running), "nothing of it runs there any more");
      assert.deepEqual(there().volumes[`cbase-${copy.id}_dbdata`]?.dbs.shop.rows, ROWS);
    });
  }, { both: true, docker: true }));
}
