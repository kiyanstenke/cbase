// A server that was taken over, against a machine on which nothing is allowed: it ends no service, starts nothing, asks nobody in the network and
// learns nothing about the folders of the person. The log against such a server: log.test.mjs; the package: update.test.mjs.
//
// SABOTAGE (each seen red): a token taken as it comes, or the id of an operation without a length → "nothing the server says"; `allowed()` taken out of
// ports or of the checks of a project → "with nothing allowed"; the set-up without asking, or asked again after a no → "setting up"; the folder of a
// sign-in as the server names it → "signing in"; `up` never written, or left from before → "as far as its server"; the copies told to whom nothing is
// allowed, an id of any length taken, or no word to the backups → "a machine that is connected anew".
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { IN, allowed, came, withMachine } from "./bench.mjs";

const MiB = 1024 * 1024;
const TERMINAL = { purpose: "terminal", program: "claude", args: ["auth", "login"], pty: { cols: 80, rows: 24 }, workspaceId: "-", projectId: null };

test("nothing the server says ends the service or what it hosts", () => withMachine(async (m) => {
  const shop = m.grant();
  const l = await allowed(m, shop);
  l.node(1, m.watch.here("one"), IN);
  await m.watch.came("one");
  const { gateway } = m;
  /** The next connection that says hello, whatever came before it. */
  const hello = async () => { const next = await gateway.link(); assert.equal(next.hello.procs[0].state, "running"); return next; };
  const good = { ...gateway.state };
  const odd = [
    { token: "line\nbreak" }, { token: "" }, { token: 5 }, { token: "t".repeat(MiB) }, { url: 5 }, { user: { a: 1 }, name: { b: 2 }, maxChats: "many" },
    { package: { version: "99.0.0", sha256: ["x"] } }, { package: "x" }, { approvers: [{ id: "i", publicKey: "k", name: "n", mac: {} }], approvals: [{ approver: 1, body: {} }, 5] },
    { grants: [shop, m.grant({ ref: "r".repeat(1_200_000) })] }, { grants: [shop, ...Array.from({ length: 900 }, () => m.grant({ name: "n".repeat(3_000) }))] },
  ];
  let last = l;
  for (const more of odd) {
    let said = 0;
    gateway.answer = () => [200, { id: gateway.id, token: "token-placeholder", ...good, ...(said++ ? {} : more) }];
    last.ws.close();
    last = await hello(); // with this answer or with the next one, but it is the same service that comes back
    assert.ok(said > 0);
  }
  gateway.answer = null;
  last.ws.close();
  const l2 = await gateway.link({ resume: [{ ch: 1, out: "0", err: "0" }] });
  const text = (n) => JSON.stringify({ t: "op", id: "a", op: "x".repeat(n), args: {} });
  l2.raw(text(MiB - text(0).length)); // a frame as large as one may be
  assert.equal((await l2.result("a")).error.code, "OP_UNKNOWN");
  assert.equal((await l2.op("b", "place", { copyId: "c".repeat(900_000) })).error.code, "NOT_FOUND");
  l2.node(2, "", { ...IN, key: "k".repeat(900_000) });
  assert.equal((await l2.of("refused", 2)).error.code, "START_BAD");
  l2.raw(JSON.stringify({ t: "op", id: "i".repeat(MiB - 100), op: "place", args: {} }));
  assert.equal(await l2.closed(), 1002, "an operation that cannot be answered costs the connection");
  await hello();
  assert.deepEqual([m.watch.alive.has("one"), m.code], [true, undefined], "the first service, all the time");
}));

test("with nothing allowed the server hears what hello says anyway, and nothing is asked in the network", () => withMachine(async (m) => {
  const l = await m.gateway.link();
  const refused = async (id, op, args) => assert.equal((await l.op(id, op, args)).error?.code, "NOT_ALLOWED", op);
  await refused("a", "checks", { project: { programs: ["ssh"], images: ["192.0.2.1:5000/x"] } });
  await refused("b", "ports", { ports: [22] });
  const { body } = await l.op("c", "checks", {});
  assert.deepEqual([body.checks.copies, body.checks.project], [undefined, undefined]);
  assert.ok(!fs.readFileSync(path.join(m.home, "docker.txt"), "utf8").includes("inspect"), "Docker reaches out for no image");
  const next = await allowed(m);
  assert.deepEqual((await next.op("d", "checks", { project: { programs: ["sh"], images: ["192.0.2.1:5000/x"] } })).body.checks.project.programs, [{ name: "sh", found: true }]);
  assert.ok(fs.readFileSync(path.join(m.home, "docker.txt"), "utf8").includes("inspect"), "the dummy would have seen it");
}, { bin: { docker: "echo \"$*\" >> \"$HOME/docker.txt\"; case \"$1\" in version) echo linux/arm64;; *) exit 1;; esac" } }));

test("setting up a CLI with nothing allowed: a person at the machine has to want it, and a no is not asked about again", () => withMachine(async (m) => {
  const l = await m.gateway.link();
  const asked = () => m.starter().filter((x) => x.verb === "confirm" && x.input.startsWith("set up")).length;
  const mac = process.platform === "darwin"; // elsewhere there is nobody to ask, and that is a no
  fs.writeFileSync(path.join(m.home, "confirm.txt"), "no");
  for (const id of ["a", "b"]) {
    const { error } = await l.op(id, "setup", { what: "codex" });
    assert.deepEqual([error.code, /cbase-machine setup codex/.test(error.text)], ["NOT_ALLOWED", true]);
  }
  assert.equal(asked(), mac ? 1 : 0);
  fs.writeFileSync(path.join(m.home, "confirm.txt"), "yes");
  await assert.rejects(m.ask({ do: "setup", what: "codex" }), /brings no list/, "asked for here it goes as far as it can from the repository");
  await assert.rejects(m.ask({ do: "setup", what: "constructor" }), /nothing to set up/);
  assert.equal((await (await allowed(m)).op("c", "setup", { what: "codex" })).error.code, "PROGRAM_MISSING");
}));

test("signing in happens in the chats' own folder, whatever folder the server names", () => withMachine(async (m) => {
  const lay = path.join(m.paths.service, "programs", "claude-000000000000", "node_modules", "@anthropic-ai", "claude-code");
  fs.mkdirSync(lay, { recursive: true });
  fs.writeFileSync(path.join(lay, "package.json"), JSON.stringify({ version: "1.0.0", bin: { claude: "cli.js" } }));
  fs.writeFileSync(path.join(lay, "cli.js"), "if (process.argv[3] === 'login') console.log(`<${process.cwd()}>`);");
  const own = path.join(m.home, "own project");
  fs.mkdirSync(own);
  const l = await m.gateway.link();
  l.start({ ch: 1, ...TERMINAL, cwd: own });
  await l.of("exit", 1);
  assert.ok(l.text(1).includes(`<${l.hello.roots.chats}>`), l.text(1));
  l.start({ ch: 2, ...TERMINAL, pty: null });
  assert.equal((await l.of("refused", 2)).error.code, "NOT_ALLOWED");
}));

test("the starter can tell a service that came as far as its server", () => withMachine(async (m) => {
  const up = path.join(m.paths.service, "up");
  await m.gateway.link();
  assert.equal(await came(() => fs.existsSync(up) && fs.readFileSync(up, "utf8")), String(m.pid()));
  await m.end();
  m.gateway.answer = () => [500, {}];
  m.run();
  await m.gateway.ask();
  assert.ok(!fs.existsSync(up), "the next one has to come as far itself");
}));

test("a machine that is connected anew says which copies lie on it, once something is allowed; its folder is left out of backups", () => withMachine(async (m) => {
  const copy = path.join(m.paths.copies, "shop", "chat");
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, ".cbase-copy"), "{\"copyId\":\"copy1\"}");
  // What somebody at work in a copy can write into that file: `hello` names the ids, and is one frame.
  fs.mkdirSync(path.join(m.paths.copies, "odd"));
  fs.writeFileSync(path.join(m.paths.copies, "odd", ".cbase-copy"), JSON.stringify({ copyId: "c".repeat(2 * MiB) }));
  const first = await m.gateway.link();
  assert.equal((await first.op("a", "checks", {})).body.checks.copies, undefined);
  assert.deepEqual((await (await allowed(m)).op("b", "checks", {})).body.checks.copies, ["copy1"]);
  // Asked for both at once: whichever starter comes first.
  if (process.platform === "darwin") assert.deepEqual((await came(() => { const all = m.starter().filter((x) => x.verb === "no-backup").map((x) => x.args[0]); return all.length > 1 && all; })).sort(), [m.paths.copies, m.paths.service].sort());
}));
