// The whole way of a sign-in in two processes, for login-gateway.test.js and login-gateway-browser.test.js: the real gateway
// (server/gateway/gateway-harness.mjs, a child process) in front of the real backend with its real routes; an agent of the agent harness asks through
// the real MCP tool, a device (vault-device.mjs) approves. The CLI and docker are played; the browser half is whatever the test hands in.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { prepareSetup } from "../../gateway/gateway-harness.mjs";
import { boundData, sealFill } from "../../gateway/vault-crypto.js";
import { newDevice, passwordKeys } from "../../gateway/vault-device.mjs";
import * as store from "../electron/server/store.js";
import { fakeClaude, json, withAgentsServer } from "./agent-harness.mjs";
import { withLogin } from "./login-harness.mjs";

const PASSWORD = "anchor velvet cactus orbit tulip";
export const VALUE = "placeholder-in-transit";
export const TOTP = { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 };
const claude = fakeClaude({ main: `
  fs.appendFileSync(path.join(LOCATION, "inputs"), JSON.stringify(text) + "\\n");
  let word = "read";
  if (text.startsWith("sign in ")) {
    say({ type: "assistant", message: { id: "m" + process.pid, content: [{ type: "tool_use", id: "toolu_" + process.pid, name: "mcp__cbase__cbase_login", input: { reason: "to read the invoice" } }] } });
    word = textOf(await mcpCall("cbase_login", { reason: "to read the invoice" }));
    fs.writeFileSync(path.join(LOCATION, "answer-" + text.split(" ")[2]), word);
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_" + process.pid, content: word }] } });
  }
  finished();
  say({ type: "result", result: "over", session_id: "main-session" });` });

/**
 * A gateway in a process of its own, the backend, a device that is signed in and has a vault. `fn(w)`: `w.d` the device (another one after a restart
 * of the gateway), `w.half` the browser half, `w.path` where the sign-in page is, and the steps the tests are made of.
 */
export async function world(half, fn) {
  const gw = await prepareSetup();
  const said = [], real = console.error;
  console.error = (...a) => { said.push(a.map(String).join(" ")); real(...a); };
  try {
    await withLogin(half, () => withAgentsServer(async (ctx) => {
      const { base, chat, root, waitForTruthy } = ctx;
      fs.writeFileSync(path.join(gw.state, "port"), String(ctx.port));
      const keys = await passwordKeys(PASSWORD);
      gw.users.createUser({ username: "ada", proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
      await gw.start();
      const w = { gw, said, half, ctx, d: newDevice(gw.base) };
      await w.d.signIn("ada", PASSWORD);
      assert.equal((await w.d.createVault(keys)).status, 200);

      let asked = "";
      const url = (name) => `https://${name}.example.com`;
      const grace = (ms) => { process.env.CBASE_LOGIN_GRACE_MS = String(ms); process.env.CBASE_LOGIN_CALL_MS = "3600000"; };
      const add = async (name, more = {}) => { const r = await w.d.add({ sites: [url(name)], password: VALUE, ...more }); assert.equal(r.status, 200, r.text); return r.id; };
      const STANDING = { standing: { password: VALUE, totp: null } };
      const signIn = async (name) => { asked = name; await json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: `sign in ${name}` }) }); };
      const answer = async (name) => JSON.parse(await waitForTruthy(() => { try { return fs.readFileSync(path.join(root, `answer-${name}`), "utf8"); } catch { return null; } }, `answer ${name}`));
      const open = (name) => waitForTruthy(() => store.openLogins(chat.id).find((l) => l.origin === url(name)), `request ${name}`);
      const quiet = () => waitForTruthy(async () => (await json(`${base}/api/runs/active`)).runs === 0, "no turn");
      const inputs = () => { try { return fs.readFileSync(path.join(root, "inputs"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
      const woken = (name, status) => waitForTruthy(() => inputs().some((i) => i.includes(`"status":"${status}"`) && i.includes(`"site":"${name}.example.com"`)), `woken: ${name} ${status}`);
      const fills = async (name) => (await w.d.ask("GET", "/gw/vault/log")).json.rows.filter((r) => r.kind === "fill" && r.site === url(name)).reverse();
      const booked = (name, ...outcomes) => waitForTruthy(async () => { const l = (await fills(name)).map((r) => r.outcome); return l.join() === outcomes.join() || null; }, `log ${name}: ${outcomes}`);
      const entry = async (id) => (await w.d.ask("GET", "/gw/vault")).json.entries.find((e) => e.id === id);
      // What a device does: opens the request, checks the website against what it knows, seals (`sealedFor`), approves.
      const sealedFor = async (name, entryId, value = { username: "ada", password: VALUE }) => {
        const { id } = await open(name);
        const o = await w.d.ask("POST", `/gw/vault/requests/${id}/open`, {});
        assert.equal(o.status, 200, o.text);
        const { grant, request, candidates } = o.json;
        assert.deepEqual([request.origin, request.chatId, request.workspaceId, candidates.map((c) => c.entryId)], [url(name), chat.id, ctx.ws.id, [entryId]]);
        const sealed = sealFill(value, request.publicKey, boundData("fill", { grantId: grant.id, nonce: grant.nonce, origin: request.origin, entryId }));
        return { grant: grant.id, send: () => w.d.vault("POST", `/gw/vault/grants/${grant.id}/approve`, { entryId, sealed }) };
      };
      const approve = async (...what) => {
        const { grant, send } = await sealedFor(...what);
        assert.deepEqual((await send()).json, { ok: true, confirmed: true });
        return grant;
      };
      const outcomeOf = (grant, outcome) => waitForTruthy(async () => (await w.d.ask("GET", `/gw/vault/grants/${grant}`)).json.outcome === outcome, `grant ${outcome}`);
      // The first request of a person wakes the container; from then on the gateway listens on its event stream.
      const listens = async () => { await w.d.ask("GET", "/api/chats"); };
      await listens();
      await fn(Object.assign(w, { url, siteNow: () => asked, grace, add, STANDING, signIn, answer, open, quiet, woken, fills, booked, entry, sealedFor, approve, outcomeOf, listens }));
    }, { claude }));
  } finally {
    console.error = real;
    delete process.env.CBASE_LOGIN_GRACE_MS;
    delete process.env.CBASE_LOGIN_CALL_MS;
    await gw.end();
  }
}
/** Every text the two processes and the browser left behind: what they wrote to the log, and the files of `dirs`. */
export function leftBehind({ gw, said }, dirs) {
  const texts = [["gateway log", gw.log()], ["backend log", said.join("\n")]];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) texts.push([p, fs.readFileSync(p, "latin1")]); } };
  for (const dir of new Set(dirs)) walk(dir);
  return texts;
}
