// The connected machine as it stands in real use, nothing in between played: the program `cbase-machine` with its own home (machine/test/bench.mjs),
// the real gateway as a process (server/gateway/machine-bench.mjs) and the server as a process in the place of the user's container. Only the two
// CLIs are fakes, laid where the service keeps the ones it set up, and Docker is the one of the gateway's tests. Every request of the person goes
// to the gateway with their cookie. Not a .test.js.
//
//   withAll(run, { paired, both, docker })   run({ gw, as, ctx, m, machineId, … }); `paired: false`: nobody has connected it yet, `arrived()` once somebody has.
//   `both`: the CLIs of the server behave like those there; `server` has their words. `docker`: both have a fake Docker (fake-machine-docker.mjs), `docker.here` and
//   `docker.there`. And:
//     as(method, path, body)        → { status, json } at the gateway
//     machine()                     the machine as the gateway shows it; until(check, what)
//     allow(...grants)              wished for at the gateway, confirmed at the machine, arrived in the server
//     chat(provider)                a chat of the workspace; there(chat, folder) puts it on the machine
//     code(chat)(method, way, body) its code view
//     orders(), mcp(), reached(n), open(n), said(chat, text), log(chat)   as in machine-bench.mjs
//     phone(name)                   an iPhone that scanned the code at the machine → { allow(...grants) } as above, signed by it instead of confirmed there
//     away(), back()                the network of the machine is gone, and there again
//     redeploy(o)                   the container is replaced: the server dies, the new one has another port
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withGateway } from "../../gateway/machine-bench.mjs";
import { newPhone } from "../../gateway/machine-device.mjs";
import { withMachine } from "../../../machine/test/bench.mjs";
import { LOCATION, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
import { dockerHere } from "./fake-machine-docker.mjs";
import { claudeThere, codexThere, wireTo, wordsOf } from "./machine-bench.mjs";

// What the service asks a CLI besides the turns: whether somebody is signed in (machine/checks.js).
const PACKAGES = {
  claude: ["@anthropic-ai/claude-code", claudeThere, { loggedIn: true, email: "person@example.com" }],
  codex: ["@openai/codex", codexThere, "Logged in using ChatGPT"],
};
const MODELS = { claude: "claude-haiku-4-5-20251001", codex: "gpt-5.6-sol" };

/** As `cbase-machine setup` leaves it behind. */
function layPrograms(m) {
  for (const [what, [name, source, status]] of Object.entries(PACKAGES)) {
    const dir = path.join(m.paths.service, "programs", `${what}-test`, "node_modules", ...name.split("/"));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", bin: { [what]: "cli.cjs" } }));
    fs.writeFileSync(path.join(dir, "turn.cjs"), source(m.home));
    fs.writeFileSync(path.join(dir, "cli.cjs"), `if (process.argv[3] === "status") console.log(${JSON.stringify(typeof status === "string" ? status : JSON.stringify(status))}); else require("./turn.cjs");`);
  }
  for (const d of ["gates", "pids"]) fs.mkdirSync(path.join(m.home, d));
}

export const withAll = (run, { paired = true, both = false, docker = false } = {}) => withGateway(async ({ gw, as }) => {
  const before = Object.fromEntries(["CBASE_USER_ID", "CLAUDE_CONFIG_DIR", "PATH"].map((k) => [k, process.env[k]]));
  process.env.CBASE_USER_ID = gw.ada.id;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-whole-")));
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude"); // the server looks for sessions there: never in the home of the person who runs the test
  const dockers = docker ? { here: dockerHere(path.join(dir, "here")), there: dockerHere(path.join(dir, "there")) } : null;
  if (dockers) process.env.PATH = `${dockers.here.bin}:${before.PATH}`;
  const line = await wireTo(gw.port); // between the machine and the gateway
  try {
    await withAgentsServer(async (ctx) => {
      const container = `cbase-u-${gw.ada.id}`;
      let wire = await wireTo(ctx.port);
      gw.container(container, { port: wire.port });
      const pairing = (await as("POST", "/gw/machines/pairings", {})).json;
      try {
        await withMachine(async (m) => {
          layPrograms(m);
          Object.assign(m.env, { CBASE_USER_ID: undefined, CLAUDE_CONFIG_DIR: undefined }); // what the server is told below is nothing a machine has of its own
          let machineId = null;
          const machine = async () => (await as("GET", "/gw/machines")).json.machines.find((x) => x.id === machineId);
          const until = (check, what) => waitForTruthy(async () => { const x = await machine(); return x && check(x) ? x : null; }, what);
          /** What is wished for at the gateway, noted by the machine once `confirm(grants, wishes)` has said yes. */
          const allowed = async (wishes, confirm) => {
            const { rev } = await machine();
            const { json } = await as("PUT", `/gw/machines/${machineId}/grants`, { rev, grants: wishes });
            await confirm(json.machine.grants);
            await until((x) => x.connected && x.grants.length === wishes.length && x.grants.every((g) => g.confirmed), "confirmed at the gateway");
          };
          // undefined too while the server is being replaced and the gateway has no answer of it.
          const inServer = async (query = "") => (await as("GET", `/api/machines${query}`)).json?.machines?.find((x) => x.id === machineId);
          const log = async (chat) => (await as("GET", `/api/chats/${chat.id}/log`)).json;
          const all = {
            gw, as, ctx, m, machine, until, inServer, log, docker: dockers, get machineId() { return machineId; }, ...wordsOf(m.home), server: wordsOf(ctx.root),
            async arrived() {
              machineId = m.state().id;
              m.run();
              await until((x) => x.connected, "connected");
            },
            allow: (...wishes) => allowed(wishes, async () => {
              await waitForTruthy(async () => (await m.ask({ do: "status" }))?.open.length === wishes.length, "the wishes at the machine");
              await m.ask({ do: "allow", grants: (await m.ask({ do: "status" })).open.map((g) => g.grant) });
            }),
            async phone(name) {
              let code = null;
              const shown = m.ask({ do: "phone" }, (c) => { code = c.text; });
              await waitForTruthy(() => code, "the code at the machine");
              const [, , id, secret] = code.split(":"), phone = newPhone({ id }, { name, secret: Buffer.from(secret, "base64url") });
              const approver = (await as("POST", `/gw/machines/${id}/approvers`, phone.enrol)).json.id;
              await shown;
              return { allow: (...wishes) => allowed(wishes, async (grants) => {
                const r = await as("POST", `/gw/machines/${id}/approvals`, phone.approve(approver, { what: "grants", items: grants.map(({ grant, kind, ref, name: of }) => ({ grant, kind, ref, name: of })) }));
                if (r.status !== 202) throw new Error(`not taken: ${r.text}`);
              }) };
            },
            async away() { line.cut(); await waitForTruthy(async () => (await inServer())?.connected === false, "the machine is away"); },
            async back() { line.mend(); await waitForTruthy(async () => (await inServer())?.connected === true, "the machine is back"); },
            async chat(provider) {
              const chat = (await as("POST", "/api/chats", { workspaceId: ctx.ws.id, provider, model: MODELS[provider], permissionMode: "bypassPermissions" })).json;
              await as("PATCH", `/api/chats/${chat.id}`, { title: `With ${provider}` });
              return chat;
            },
            there: (chat, folder, more = {}) => as("POST", `/api/chats/${chat.id}/place`, { place: machineId, folder, ...more }),
            async send(chat, text) {
              const r = await as("POST", `/api/chats/${chat.id}/message`, { text });
              if (r.status >= 300) throw new Error(`the message is refused: ${r.status} ${r.text}`); // whoever waits for its order would wait for ever
              return r;
            },
            code: (chat) => async (method, way, body) => { const { status, json } = await as(method, `/api/chats/${chat.id}/code${way}`, body); return { status, ...(Array.isArray(json) ? { list: json } : json) }; },
            said: (chat, text) => waitForTruthy(async () => (await log(chat)).some((x) => x.role === "assistant" && x.text === text), `"${text}" in the history`),
            active: async () => (await as("GET", "/api/runs/active")).json,
            over: () => waitForTruthy(async () => (await as("GET", "/api/runs/active")).json.runs === 0, "no turn runs"),
            async redeploy(o) {
              const old = wire;
              wire = await wireTo(ctx.port);
              const cut = old.close();
              await ctx.crash(o);
              gw.container(container, { port: wire.port });
              await cut;
            },
          };
          if (paired) {
            const connected = await m.connect();
            if (connected.code !== 0) throw new Error(`could not connect: ${connected.err}`);
            await all.arrived();
          }
          await run(all);
        }, { paired: false, bin: dockers ? { docker: dockers.there.source } : {}, at: { url: `http://127.0.0.1:${line.port}`, pairing: pairing.pairing, secret: pairing.secret } });
      } finally { await wire.close(); }
    }, { codex: both ? `#!/usr/bin/env node\n${codexThere(LOCATION)}` : true, ...(both ? { claude: claudeThere(LOCATION) } : {}), childProcess: true });
  } finally {
    await line.close();
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
