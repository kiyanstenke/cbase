// The connected machines, in memory. What the gateway and the person's server answer about them is the world the web's own tests use (web/test/fixtures/
// machines-world.mjs, held against the contract in web/test/machines.test.mjs); here is only what it does not have: the iPhone that confirms, judged by
// the machine's own code (machine/approval.js), the sign-in in a terminal, and the main chat that changes its place. Without a machine set by a test
// there is none, and nothing of them shows anywhere.
//   POST /fixture/machines { own?, copies?, defaults?, files?, large?, checks?, … }   laid over the world, field by field
//   POST /fixture/machines { open: { "<code>": { name, platform, createdAt } } }     a machine shows this code
//   POST /fixture/machines { refuse: { end: "/place", json: { code, error, … } } | null }   409 for the routes that end like this
//   POST /fixture/machines { instance: "machine-<copy>" | null }   where the main chat works
//   POST /fixture/machines { slow: true } · { takes: true }        the machine takes a new phone up only when told · it does now
//   POST /fixture/machines { services: [{ id, name, … }] }         the services of the project in the folder of the main chat; one starts on its port
//   POST /fixture/machines { older: true | false }                 a server from before the machines · one that knows them
//   POST /fixture/machines { say: { … }, atChat?: true }           an event to everybody, or on the stream of the chat
//   GET  /fixture/machines                                         { seen: [{ method, path, body }], places, verdicts, own }
import { approverFits, judge } from "../../../machine/approval.js";
import { machinesWorld } from "../../../web/test/fixtures/machines-world.mjs";
import { S, json, body, chatEvent, chatId, globalEvent, terminalId, workspace, NEXT } from "./state.mjs";

/** The code on the screen of every machine here: `cbase-approver:1:<machine>:<these 32 bytes>` (MachinesUITests.swift). */
export const PHONE_SECRET = Buffer.from("fixture-secret-of-exactly-32-byt");
let world, phones, slow, verdicts, older;
/** What the machine does with a yes that was signed, once the app has seen that it is only approved: with a real one the two never come together. */
let takesUp;
export function resetMachines() {
  world = machinesWorld({ own: [], workspaces: [workspace] });
  phones = new Map(); // approver → { machine, publicKey }
  slow = older = false;
  takesUp = null;
  verdicts = [];
  delete S.chat.instance;
}
resetMachines();

const change = (id, next) => { world.own = world.own.map((m) => (m.id === id ? { ...m, ...next(m), rev: m.rev + 1 } : m)); globalEvent({ type: "machine", id, connected: world.own.find((m) => m.id === id)?.connected === true, stopped: false, can: [] }); };
const taken = (id, approver) => change(id, (m) => ({ approvers: m.approvers.map((a) => (a.id === approver ? { ...a, known: true } : a)) }));

async function phone(ctx, machine, what) {
  const b = await body(ctx.req);
  world.seen.push({ method: "POST", path: ctx.path, body: b });
  if (what === "approvers") {
    const id = `phone-${phones.size + 1}`, fits = approverFits(PHONE_SECRET, { machine: machine.id, publicKey: b.publicKey, name: b.name, mac: b.mac });
    phones.set(id, { machine: machine.id, publicKey: b.publicKey });
    change(machine.id, (m) => ({ approvers: [...m.approvers, { id, name: b.name, known: false, createdAt: Date.now() }] }));
    if (fits && !slow) taken(machine.id, id);
    return json(ctx.res, 200, { id });
  }
  const verdict = judge(b, { machine: machine.id, now: Date.now(), approvers: [...phones].filter(([, p]) => p.machine === machine.id).map(([id, p]) => ({ id, publicKey: p.publicKey })), wishes: machine.grants, stopId: machine.stopId });
  verdicts.push(verdict);
  if (verdict.refused) return json(ctx.res, 400, { error: `refused: ${verdict.refused}`, code: "SIGNATURE" });
  const there = machine.connected, noted = (fields) => (m) => ({ grants: m.grants.map((g) => (verdict.grants.includes(g.grant) ? { ...g, ...fields } : g)) });
  // The gateway cuts the channel, so that the machine asks anew and hears of it.
  change(machine.id, (m) => ({ ...noted({ approved: true })(m), ...(verdict.start ? { startApproved: true } : {}), connected: false }));
  if (there) takesUp = () => change(machine.id, (m) => ({ ...noted({ approved: false, confirmed: true })(m), ...(verdict.start ? { state: "ok", stopId: null, startApproved: false } : {}), connected: true }));
  return json(ctx.res, 202, { ok: true });
}

/** The services in the folder there: the answers of server/backend/electron/server/machines/routes.js. An order counts only for the copy the chat works in. */
async function services(ctx) {
  const { req, res, path, url, method } = ctx, instance = `${S.chat.projectId}/${S.chat.instance}`;
  if (method === "GET" && /^\/api\/chats\/[^/]+\/machine\/services$/.test(path)) return json(res, 200, world.services ? { machine: { id: "m1", name: "Workbench" }, instance, services: world.services } : { machine: null, instance: null, services: [] });
  const at = /^\/api\/projects\/([^/]+)\/services\/(\d+)\/(start|stop|log)$/.exec(path), asked = url.searchParams.get("instance") ?? "";
  if (!at || !asked.includes("/machine-")) return NEXT;
  const b = method === "GET" ? null : await body(req), id = Number(at[2]);
  world.seen.push({ method, path, body: { ...b, instance: asked } });
  const no = world.refuse?.(method, path);
  if (no) return json(res, no.status, no.json);
  if (at[3] === "log") return json(res, 200, { log: `Listening on http://localhost:3000\n${"GET / 200\n".repeat(40)}` });
  if (asked === instance) world.services = world.services.map((s) => (s.id === id ? { ...s, running: at[3] === "start", hasLog: true, address: at[3] === "start" && s.port ? `localhost:${s.port}` : null } : s));
  globalEvent({ type: "machine_services", chatId });
  return at[3] === "start" ? json(res, 202, { mode: "simple", pid: null }) : json(res, 200, { killed: 1, stopped: true });
}

export async function routesMachines(ctx) {
  const { req, res, path, url, method } = ctx;
  if (path === "/fixture/machines" && method === "GET") return json(res, 200, { seen: world.seen, places: world.places, verdicts, own: world.own });
  if (path === "/fixture/machines" && method === "POST") {
    const { instance, say, atChat, takes, slow: later, older: before, open, refuse, ...more } = (await body(req)) || {};
    if (instance !== undefined) S.chat = { ...S.chat, instance };
    if (later !== undefined) slow = later;
    if (before !== undefined) older = before;
    for (const [code, pairing] of Object.entries(open ?? {})) world.pairings.set(code, pairing);
    if (refuse !== undefined) world.refuse = refuse && ((_method, at) => (at.endsWith(refuse.end) ? { status: 409, json: refuse.json } : null));
    if (takes) for (const [id, p] of phones) taken(p.machine, id);
    Object.assign(world, more);
    if (say) (atChat ? chatEvent : globalEvent)(say);
    return json(res, 200, { ok: true });
  }
  if (older && /^\/(gw|api)\/machines(\/|$)/.test(path)) return json(res, 404, { error: "unknown gateway endpoint" });
  if (path === "/gw/machines" && takesUp) {
    const next = takesUp;
    takesUp = null;
    res.on("finish", next);
  }
  let at = path.match(/^\/gw\/machines\/([^/]+)\/(approvers|approvals)$/);
  if (at && method === "POST") {
    const machine = world.own.find((m) => m.id === at[1]);
    return machine ? phone(ctx, machine, at[2]) : json(res, 404, { error: "Unknown machine", code: "MACHINE_UNKNOWN" });
  }
  // One terminal for everything here: what the program there prints is no matter of these tests.
  if (/^\/api\/machines\/[^/]+\/signin$/.test(path) && method === "POST") {
    const { status, json: answer } = world.answer(method, path, await body(req));
    return json(res, status, { terminal: { ...answer.terminal, id: terminalId } });
  }
  // Whose turn runs: only the main chat has one here.
  if (path === "/api/active-runs" && method === "GET") return json(res, 200, { items: S.running ? [{ id: chatId, kind: "chat", chatId, phase: "running" }] : [], counts: {}, now: Date.now() });
  const served = await services(ctx);
  if (served !== NEXT) return served;
  if (/^\/(gw|api)\/machines(\/|$)|^\/api\/(chats\/[^/]+\/(place|machine\/)|projects\/[^/]+\/machine(-files)?$)/.test(path)) {
    const b = method === "GET" ? null : (await body(req)) ?? {};
    world.chats[chatId] = { workspaceId: S.chat.workspaceId, projectId: S.chat.projectId, instance: S.chat.instance ?? null };
    const answer = world.answer(method, path + url.search, b);
    if (!answer) return NEXT;
    if (path.endsWith("/place") && answer.status === 200) {
      S.chat = { ...S.chat, instance: answer.json.chat.instance };
      answer.json = { ...answer.json, chat: S.chat };
    }
    return json(res, answer.status, answer.json);
  }
  return NEXT;
}
