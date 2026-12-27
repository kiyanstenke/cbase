// The whole way of a connected machine: the real service, the real gateway, the real backend. Paired and signed in at the gateway, its channel comes
// out in the container of its user, named by the gateway; what runs there is not disturbed when the container is replaced and has another port,
// and a backend that belongs to somebody else gets nothing.
//
// Two things only show here: the backend answers the gateway's question on the channel's own connection with its user and then takes the
// upgrade on it (server/gateway/proxy.js connectTo), and what the gateway calls the channel and the machine is what the backend listens for.
//
// Sabotages, each seen red: the header x-cbase-user struck in server.js; MACHINE_HEADER or BACKEND_CHANNEL named otherwise in
// server/gateway/machine-contract.js; `user` out of the answer to an approved pairing in machine-routes.js, `code` out of the one that opens it; the port kept from the first look in machine-routes.js; the refusal of the own port struck in tunnel.js.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import WebSocket from "ws";
import { withMachine } from "../../../machine/test/bench.mjs";
import { withGateway } from "../../gateway/machine-bench.mjs";
import * as contract from "../../gateway/machine-contract.js";
import { openChannel, pairedMachine } from "../../gateway/machine-device.mjs";
import { MACHINE_HEADER, machineOnline, onArrival, startOnMachine } from "../electron/server/machines/channel.js";
import { MACHINE_UPGRADE } from "../electron/server/runtime/upgrade-way.js";
import { wireTo } from "./machine-bench.mjs";
import { startFakeMachine } from "./machine-harness.mjs";
import { withServer } from "./server-harness.mjs";

/** What the port tunnel says: the first bytes of the service behind it, or the status it is refused with. */
async function throughTunnel(gw, as, query) {
  const { ticket } = (await as("POST", "/gw/tunnel-ticket", {})).json;
  const ws = new WebSocket(`ws://127.0.0.1:${gw.port}/api/tunnel?${query}&ticket=${ticket}`);
  try {
    return await new Promise((resolve, reject) => {
      ws.on("message", (d) => resolve(String(d)));
      ws.on("unexpected-response", (_req, res) => { res.resume(); resolve(res.statusCode); });
      // Open to the backend: it has nothing to say before it is asked.
      ws.on("open", () => { ws.send("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"); });
      ws.on("error", reject);
    });
  } finally { ws.terminate(); }
}

test("gateway and backend call the channel and the machine the same", () => {
  assert.deepEqual([contract.MACHINE_HEADER, contract.BACKEND_CHANNEL], [MACHINE_HEADER, MACHINE_UPGRADE]);
});

test("a machine without the app: its code is confirmed in cbase, and only the yes in its terminal connects it", () => withGateway(({ gw, as }) => withMachine(async (m) => {
  const machines = async () => (await as("GET", "/gw/machines")).json.machines;
  const t = await m.typed(["connect", gw.base, "--name", "Laptop"]);
  const [, code] = await t.shows(/\n {4}([A-Z2-9]{8})\r?\n/);
  assert.equal((await as("GET", `/gw/machines/pairings/${code}`)).json.name, "Laptop");
  assert.equal((await as("POST", `/gw/machines/pairings/${code}/approve`, {})).status, 200);
  await t.shows(/Connect this machine to ada on /);
  assert.deepEqual(await machines(), [], "the person at the machine has not said yes");
  t.type("y\r");
  assert.equal(await t.over, 0);
  assert.deepEqual((await machines()).map((x) => [x.name, x.id, x.grants]), [["Laptop", m.state().id, []]]);
}, { paired: false, at: { url: gw.base } })));

test("the service reaches its user's backend through the gateway, and what runs there outlives a container with another port", () => withGateway(async ({ gw, as }) => {
  const before = process.env.CBASE_USER_ID;
  process.env.CBASE_USER_ID = gw.ada.id;
  const name = `cbase-u-${gw.ada.id}`;
  try {
    await withServer(async ({ base }) => {
      const wire = await wireTo(new URL(base).port), next = await wireTo(new URL(base).port);
      gw.container(name, { port: wire.port });
      const m = await pairedMachine(gw, as);
      const { token } = await m.session();
      const arrived = () => new Promise((r) => { const off = onArrival((id) => { if (id === m.id) { off(); r(); } }); });
      const first = arrived();
      const machine = await startFakeMachine({ url: `ws://127.0.0.1:${gw.port}/gw/machine/channel`, headers: { authorization: `Bearer ${token}`, [MACHINE_HEADER]: "forged00" }, limits: { retryFirstMs: 20 } });
      try {
        await first;
        assert.deepEqual([machineOnline(m.id), machineOnline("forged00")], [true, false]);
        const gate = path.join(machine.home, "gates", "go");
        const child = startOnMachine(m.id, {
          key: "chat-1:1:1", purpose: "run", chatId: "chat-1", runId: "run-1", projectId: null, workspaceId: "workspace-1", program: "node",
          args: ["-e", 'process.stdout.write("one "); const t = setInterval(() => { if (!require("node:fs").existsSync(process.argv[1])) return; clearInterval(t); process.stdout.write("two"); }, 20);', gate],
          cwd: machine.home, env: {}, pty: null, deadlineMs: null, low: false, out: "0", err: "0",
        }, {});
        let said = "";
        const heard = (text) => new Promise((r) => { const look = () => { if (said.includes(text)) r(); }; child.stdout.on("data", look); look(); });
        child.stdout.on("data", (d) => { said += d; });
        await heard("one ");
        // A deploy: the container is gone, the new one has another port.
        const again = arrived();
        gw.container(name, { port: next.port });
        wire.cut();
        await again;
        fs.writeFileSync(gate, "");
        await new Promise((r) => child.once("close", r));
        assert.equal(said, "one two");
        // The port tunnel is raw TCP into the container. To the backend itself it would carry this very header, written by the client.
        const own = Number(new URL(base).port), beside = net.createServer((s) => s.end("beside"));
        await new Promise((r) => beside.listen(0, "127.0.0.1", r));
        try {
          for (const query of [`port=${own}`, `port=${own}&instance=`]) assert.equal(await throughTunnel(gw, as, query), 403, query);
          assert.equal(await throughTunnel(gw, as, `port=${beside.address().port}&instance=`), "beside");
        } finally { beside.close(); }
        // The same port, but the container behind it is somebody else's.
        process.env.CBASE_USER_ID = "somebody-else";
        assert.equal((await openChannel(gw, token)).status, 502);
        assert.equal(machineOnline(m.id), true, "the one that stands is not touched");
      } finally { await machine.close(); await wire.close(); await next.close(); }
    });
  } finally { if (before === undefined) delete process.env.CBASE_USER_ID; else process.env.CBASE_USER_ID = before; }
}));
