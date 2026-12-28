// What the iPhone holds of the connected machines and does with them (Models/MachinesStore.swift, MachineRemoval.swift), COMPILED out of the app's
// sources (lib/machines-phone.mjs) and driven against the world of the web's tests (fixtures/machines-world.mjs) over HTTP. The same against a real
// gateway and a real machine: ios-machines-whole.test.mjs. The rules themselves: ios-machines.test.mjs.
//
//   (lists)   a list that was not read is unknown and not empty; what was read stays after a failure, with the reason; an answer of the session before counts for nothing;
//             a server that does not know machines is called older, and no other refusal is
//   (events)  which event reads what again; what holds for the turn of a chat; a percent more reads nothing
//   (change)  somebody else was faster: once more on what holds now; every refusal in the person's words
//   (phone)   added only with the code of this machine; its key is taken off again where it cannot be kept; signed only by what the machine knows
//   (anew)    a key that no longer signs, a signature that was not taken and a code that ran out: this iPhone can be added again, in place of what it was
//   (stands)  a sheet for the way back says what holds now, and once the chat has left what stood there last
//   (back)    a machine that comes back while its removal is asked about has its work fetched first, also after a try that failed because it was away
//   (remove)  the turns end first, then the work comes, then it goes; what cannot be fetched or is unknown is asked about once more; thinking better of it holds
//   (services) what runs in the folder there, in the words of the web; every order goes to the copy of the chat, a port another copy holds names it
//   (folders) asked for the chat, else the project, else the workspace; what a server of another age says about fields is not shown, every other sentence is
//   (new)     what connected since the last look
//
// SABOTAGES stand in `EDITS`: each is built into a copy and noticed by the case it names, on every run.
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-machines-store.test.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { copyOf, grant, machinesWorld, ownMachine } from "./fixtures/machines-world.mjs";
import { phone, SOURCES } from "./lib/machines-phone.mjs";
import { replaced } from "./lib/swift-run.mjs";

const WS = [{ id: "w1", name: "Bakery", path: "/x", projects: [{ id: "p1", name: "Shop", path: "/x/shop" }] }];
const CODE = "cbase-approver:1:m1:" + "A".repeat(43);
const chat = (id) => ({ id, title: id });

/** The world behind HTTP: `w.fail` ("/end" → [status, body]) refuses, `w.hold` ("/end" → a promise) lets a request wait, `w.asked` are all of them. */
async function served(world, run, { sources = SOURCES, keys } = {}) {
  const w = machinesWorld({ workspaces: WS, own: [ownMachine({ grants: [grant("project", "p1", "Shop")] })], ...world });
  Object.assign(w, { fail: {}, hold: {}, asked: [] }, world);
  const server = http.createServer(async (req, res) => {
    let text = ""; for await (const c of req) text += c;
    const at = `${req.method} ${req.url}`, body = text ? JSON.parse(text) : {};
    w.asked.push(at);
    const own = (o) => Object.entries(o).find(([end]) => req.url.endsWith(end))?.[1];
    // What was answered is what stood there when it was asked.
    let answer = own(w.fail) ?? null, m;
    if (answer) answer = { status: answer[0], json: answer[1] };
    else if (req.url === "/api/active-runs") answer = { status: 200, json: { items: w.turns.map((id) => ({ id, kind: "chat", chatId: id, phase: "running" })), counts: {}, now: 1 } };
    else if ((m = /^\/api\/chats\/([^/]+)\/stop$/.exec(req.url))) { w.stopped.push(m[1]); answer = { status: 200, json: { ok: true } }; }
    else if (req.url.endsWith("/approvers")) { const id = `a${w.phones = (w.phones ?? 0) + 1}`; w.own = w.own.map((x) => ({ ...x, approvers: [...x.approvers, { id, name: body.name, known: !w.silent, createdAt: 1 }] })); answer = { status: 200, json: { id } }; }
    else if (req.url.endsWith("/approvals")) { w.approvals = [...(w.approvals ?? []), body]; answer = { status: 202, json: {} }; }
    else answer = JSON.parse(JSON.stringify(w.answer(req.method, req.url, body) ?? { status: 404, json: { error: `no route ${at}` } }));
    await own(w.hold);
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(JSON.stringify(answer.json));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try { return await phone({ base: `http://127.0.0.1:${server.address().port}`, sources, keys }, (say) => run(say, w)); }
  finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
}
const ids = (r) => r.state.own === "unread" ? "unread" : r.state.own.map((m) => m.id).join();
const reads = (w, what) => w.asked.filter((x) => x === what).length;
const gate = () => { let open; const shut = new Promise((r) => { open = r; }); return { shut, open }; };
const until = async (check) => { while (!(await check())) await new Promise((r) => setImmediate(r)); };

const CASES = {
  async lists(o) {
    await served({ fail: { "/gw/machines": [500, { error: "boom" }] } }, async (say, w) => {
      await say("attach");
      const first = await say("read");
      assert.deepEqual([ids(first), first.state.here, first.state.reason, first.state.copies], ["unread", ["m1"], "boom", "unread"]);
      w.fail = {};
      assert.deepEqual([ids(await say("read")), (await say("read")).state.reason], ["m1", ""]);
      w.fail = { "/gw/machines": [500, { error: "again" }] };
      const later = await say("read");
      assert.deepEqual([ids(later), later.state.reason], ["m1", "again"], "what was read stays");
      // Another account: what the first one's question brings then is not theirs.
      const held = gate(); w.fail = {}; w.hold = { "/gw/machines": held.shut };
      const before = reads(w, "GET /gw/machines");
      await say("readLater");
      await until(() => reads(w, "GET /gw/machines") > before);
      w.hold = {}; w.own = [];
      await say("attach", { name: "bob" });
      assert.equal(ids(await say("read")), "");
      held.open();
      assert.equal(ids(await say("join")), "");
      assert.equal(ids(await say("detach")), "unread");
    }, o);
    const OLDER = "This server is older than the app and does not know connected machines yet. Ask its administrator to update it.";
    const unknown = [404, { error: "unknown gateway endpoint" }];
    for (const [fail, older, reason] of [[{ "/gw/machines": unknown, "/api/machines": unknown }, true, OLDER], [{ "/api/machines": unknown }, true, OLDER], [{ "/gw/machines": [404, { error: "gone", code: "NOT_FOUND" }] }, false, "gone"], [{ "/gw/machines": [502, { error: "away" }] }, false, "away"]]) {
      await served({ fail }, async (say, w) => {
        await say("attach");
        const { state } = await say("read");
        assert.deepEqual([state.older, state.reason], [older, reason]);
        w.fail = {};
        assert.deepEqual([(await say("read")).state.older, (await say("read")).state.reason], [false, ""], "it was updated");
      }, o);
    }
  },
  async events(o) {
    await served({ copies: [copyOf("c1", "m1", { chats: [chat("k1")] })] }, async (say, w) => {
      const tell = (event) => say("tell", { event });
      await say("attach");
      await say("readAgain");
      // Read once more by hand, everything asked for meanwhile is through: what is over this one read was asked for by the event.
      let n;
      const seen = () => [reads(w, "GET /gw/machines"), reads(w, "GET /api/machines/copies")];
      const more = async () => { await say("readAgain"); const now = seen(); return now.map((x, i) => x - n[i] - 1); };
      n = seen();
      await tell({ type: "init" });
      await say("tellChat", { event: { type: "machine_run", chatId: "k1", reachable: false, waits: true, since: 1 } });
      assert.deepEqual((await say("tellChat", { event: { type: "machine_run", chatId: "k2", reachable: false, waits: false, since: 1 } })).state.runs, { k1: "true", k2: "false" });
      assert.deepEqual(await more(), [0, 0], "the first word of a stream says nothing new");
      // A percent more is only a number; a row that is done is read.
      n = seen();
      assert.deepEqual((await tell({ type: "machine_copy", id: "c1", state: "ready", step: "fetch", done: 1, total: 2 })).state.steps, { c1: "fetch" });
      assert.deepEqual(await more(), [0, 0]);
      n = seen();
      assert.deepEqual((await tell({ type: "machine_copy", id: "c1", state: "ready" })).state.steps, {});
      assert.deepEqual(await more(), [0, 1]);
      // It is back: the turns there are reachable, those of another machine not.
      n = seen();
      assert.deepEqual((await tell({ type: "machine", id: "m1", connected: true })).state.runs, { k2: "false" });
      assert.deepEqual(await more(), [1, 1]);
      assert.deepEqual((await tell({ type: "machine_data", chatId: "k1" })).state.ticks, { "": 2, k1: 1 });
      // The stream was gone for a while: nobody says again what was missed.
      n = seen();
      assert.deepEqual((await tell({ type: "init" })).state.runs, {});
      assert.deepEqual(await more(), [1, 1]);
      // A folder nobody has heard of is asked for once, and only then it is gone.
      assert.equal((await say("on", { text: "machine-c9" })).is, " false -");
      n = seen();
      await say("look", { text: "machine-c9" }); await say("look", { text: "machine-c9" });
      assert.deepEqual([(await say("on", { text: "machine-c9" })).is, (await say("on", { text: "machine-c1" })).is, (await say("on", { text: "copy-k1" })).is, seen()[1] - n[1]], [" true -", `Workbench true ${w.copies[0].root}`, "server", 1]);
    }, o);
  },
  async change(o) {
    await served({}, async (say, w) => {
      await say("attach");
      await say("read");
      w.own = w.own.map((m) => ({ ...m, rev: 7, name: "Renamed elsewhere", maxChats: 5 }));
      const r = await say("change", { id: "m1", n: 3 });
      assert.deepEqual([r.no, r.state.own[0].name, r.state.own[0].max], [undefined, "Renamed elsewhere", 3]);
      const more = await say("grant", { id: "m1", kind: "workspace", ref: "w1", name: "Bakery", on: true });
      assert.deepEqual(more.state.own[0].grants, ["project Shop on", "workspace Bakery wished"]);
      w.fail = { "/m1": [409, { error: "in English", code: "NAME" }], "/stop": [500, { error: "as it came" }] };
      assert.deepEqual((await say("change", { id: "m1", name: "Attic" })).no, { text: "Another machine has this name already.", code: "NAME", kind: "" });
      assert.equal((await say("stop", { id: "m1" })).no.text, "as it came");
    }, o);
  },
  async phone(o) {
    await served({}, async (say, w) => {
      await say("attach");
      await say("read");
      assert.equal((await say("addPhone", { id: "m1", text: CODE.replace(":m1:", ":m2:"), name: "Ada" })).no.text, "This code belongs to another machine.");
      assert.equal((await say("confirm", { id: "m1" })).no.code, "APPROVER_UNKNOWN");
      assert.equal(reads(w, "POST /gw/machines/m1/approvers") + reads(w, "POST /gw/machines/m1/approvals"), 0);
      w.fail = { "/approvers": [409, { error: "full", code: "FULL" }] };
      assert.equal((await say("addPhone", { id: "m1", text: CODE, name: "Ada" })).no.text, "At most 5 iPhones can confirm for a machine. Remove one first.");
      w.fail = {};
      const added = await say("addPhone", { id: "m1", text: CODE, name: "Ada" });
      assert.deepEqual([added.no, added.state.own[0].phone, added.state.keys], [undefined, "ready", ["m1 a1"]]);
      w.own = w.own.map((m) => ({ ...m, grants: [...m.grants, grant("workspace", "w1", "Bakery", { confirmed: false })] }));
      await say("read");
      await say("confirm", { id: "m1" });
      const { approver, body } = w.approvals[0], text = JSON.parse(body);
      assert.deepEqual([approver, text.machine, text.items.map((i) => i.name)], ["a1", "m1", ["Bakery"]]);
      // Another person at this phone has none of it, and it is there again for the first one.
      assert.deepEqual((await say("attach", { name: "bob" })).state.keys, []);
      assert.deepEqual((await say("attach")).state.keys, ["m1 a1"]);
      await say("read");
      assert.deepEqual((await say("removePhone", { id: "m1" })).state.keys, []);
    }, o);
    await served({ own: [ownMachine({ grants: [grant("project", "p1", "Shop", { confirmed: false })], approvers: [] })] }, async (say, w) => {
      await say("attach"); await say("read");
      await say("addPhone", { id: "m1", text: CODE, name: "Ada" });
      assert.equal((await say("confirm", { id: "m1" })).no.kind, "cancelled");
      assert.equal(w.approvals, undefined, "nothing is sent for a question that was closed");
    }, { ...o, keys: "cancelled" });
  },
  async anew(o) {
    const wished = () => ({ own: [ownMachine({ grants: [grant("project", "p1", "Shop", { confirmed: false })], approvers: [] })] });
    const add = (say) => say("addPhone", { id: "m1", text: CODE, name: "Ada" });
    const at = (r) => [r.state.own[0].phone, r.state.own[0].phones.length, r.state.keys];
    await served(wished(), async (say, w) => {
      await say("attach"); await say("read"); await add(say);
      const refused = await say("confirm", { id: "m1" });
      assert.deepEqual([refused.no.kind, ...at(refused)], ["changed", "none", 1, ["m1 a1"]], "it stays in the list until another one takes its place");
      assert.equal(w.approvals, undefined);
      const again = await add(say);
      assert.deepEqual([again.no, ...at(again)], [undefined, "ready", 1, ["m1 a2"]]);
      assert.equal((await say("confirm", { id: "m1" })).no, undefined);
      assert.equal(w.approvals[0].approver, "a2");
    }, { ...o, keys: "changed" });
    await served(wished(), async (say, w) => {
      await say("attach"); await say("read"); await add(say);
      // Refused for another reason it stays what it is.
      w.fail = { "/approvals": [500, { error: "busy" }] };
      assert.equal((await say("confirm", { id: "m1" })).state.own[0].phone, "ready");
      w.fail = { "/approvals": [400, { error: "no", code: "SIGNATURE" }] };
      assert.deepEqual(at(await say("confirm", { id: "m1" })), ["none", 1, ["m1 a1"]]);
      // Taken off meanwhile, and nobody told this iPhone.
      w.fail = {}; w.own = w.own.map((m) => ({ ...m, approvers: [] }));
      assert.deepEqual(at(await add(say)), ["ready", 1, ["m1 a2"]]);
      w.fail = { "/approvals": [404, { error: "no", code: "APPROVER_UNKNOWN" }] }; w.own = w.own.map((m) => ({ ...m, approvers: [] }));
      assert.equal((await say("confirm", { id: "m1" })).state.own[0].phone, "none");
    }, o);
    // The code had run out: the machine passes over it in silence, and the next one takes its place.
    await served({ ...wished(), silent: true }, async (say, w) => {
      await say("attach"); await say("read");
      assert.deepEqual(at(await add(say)), ["waiting", 1, ["m1 a1"]]);
      w.silent = false;
      assert.deepEqual(at(await add(say)), ["ready", 1, ["m1 a2"]]);
    }, o);
  },
  async stands(o) {
    await served({ copies: [copyOf("c1", "m1", { chats: [chat("k1")] })] }, async (say, w) => {
      await say("attach"); await say("readAgain"); await say("opens", { text: "machine-c1" });
      assert.equal((await say("still", { chat: "machine-c1" })).is, "Workbench true c1");
      w.own = w.own.map((m) => ({ ...m, connected: false }));
      await say("read");
      assert.equal((await say("still", { chat: "machine-c1" })).is, "Workbench false c1");
      assert.equal((await say("still", { chat: "" })).is, "Workbench true c1");
      assert.equal((await say("still", { chat: "machine-c2" })).is, "Workbench true c1");
    }, o);
  },
  async back(o) {
    const copies = () => [copyOf("c1", "m1", { chats: [chat("k1")], dirty: true })];
    const fetched = (w) => reads(w, "POST /api/machines/copies/c1/fetch"), here = (w, connected) => { w.own = w.own.map((m) => ({ ...m, connected })); };
    await served({ own: [ownMachine({ connected: false })], copies: copies() }, async (say, w) => {
      await say("attach"); await say("readAgain"); await say("asks", { id: "m1" });
      here(w, true);
      await say("read");
      assert.deepEqual([(await say("removes")).is.gone, fetched(w)], [true, 1]);
    }, o);
    // Tried and failed because it went away: once it is there again, the next yes fetches again.
    await served({ copies: copies(), fail: { "/c1/fetch": [409, { error: "It is not connected.", code: "MACHINE_OFFLINE" }] } }, async (say, w) => {
      await say("attach"); await say("readAgain"); await say("asks", { id: "m1" });
      assert.equal((await say("removes")).is.anyway, true);
      here(w, false); await say("read");
      assert.equal((await say("turned")).is.anyway, true, "away, nothing else can be done");
      w.fail = {}; here(w, true); await say("read");
      const now = (await say("turned")).is;
      assert.deepEqual([now.anyway, now.error], [false, ""]);
      assert.deepEqual([(await say("removes")).is.gone, fetched(w)], [true, 2]);
    }, o);
  },
  async remove(o) {
    const copies = () => [copyOf("c1", "m1", { chats: [chat("k1")], fetchedAt: null, dirty: true }), copyOf("c2", "m1", { dirty: true }), copyOf("c3", "m1", { kind: "folder", chats: [chat("k2")] })];
    await served({ copies: copies() }, async (say, w) => {
      await say("attach"); await say("readAgain");
      w.turns = ["k1", "k9"];
      const { is } = await say("asks", { id: "m1" });
      assert.deepEqual([is.unknown, is.chats, is.runs, is.alone], [false, ["k1", "k2"], ["k1"], ["c2"]]);
      await say("removesLater");
      await until(() => w.stopped.length);
      assert.deepEqual([w.stopped, w.seen.filter((x) => x.path.endsWith("/fetch")).length], [["k1"], 0], "only its own, and nothing is fetched while it runs");
      const goes = () => reads(w, "DELETE /gw/machines/m1");
      await until(() => reads(w, "GET /api/active-runs") >= 3 || goes());
      assert.equal(goes(), 0);
      w.turns = ["k9"];
      await say("tell", { event: { type: "run" } });
      await say("join");
      assert.deepEqual(w.seen.filter((x) => x.path.endsWith("/fetch")).map((x) => x.path), ["/api/machines/copies/c1/fetch", "/api/machines/copies/c2/fetch"]);
      assert.equal(ids(await say("read")), "");
    }, o);
    // What cannot be fetched is asked about once more, and the second yes means that.
    await served({ copies: copies(), fail: { "/c2/fetch": [500, { error: "The disk is full." }] } }, async (say) => {
      await say("attach"); await say("readAgain"); await say("asks", { id: "m1" });
      const first = await say("removes");
      assert.deepEqual([first.is.gone, first.is.anyway, first.is.error, ids(first)], [false, true, "The disk is full. Remove it anyway and the work that was not fetched stays only in its folders on Workbench.", "m1"]);
      assert.deepEqual([(await say("removes")).is.gone, ids(await say("read"))], [true, ""]);
    }, o);
    // Nobody can say who works there: that is what stands there, and the yes is one to that.
    await served({ copies: copies() }, async (say, w) => {
      await say("attach"); await say("readAgain"); await say("asks", { id: "m1" });
      w.fail = { "/api/active-runs": [502, { error: "no answer" }] };
      const said = await say("removes");
      assert.deepEqual([said.is.gone, said.is.unknown, w.seen.some((x) => x.path.endsWith("/fetch")), ids(said)], [false, true, false, "m1"]);
      assert.equal((await say("removes")).is.gone, true);
    }, o);
    // Thought better of it while the turns end.
    await served({ copies: copies() }, async (say, w) => {
      await say("attach"); await say("readAgain");
      w.turns = ["k1"];
      await say("asks", { id: "m1" });
      await say("removesLater");
      await until(() => w.stopped.length);
      await say("closes");
      w.turns = [];
      await say("tell", { event: { type: "run" } });
      await say("join");
      assert.equal(reads(w, "DELETE /gw/machines/m1"), 0);
    }, o);
  },
  async services(o) {
    const COPY = "p1/machine-c1", service = (id, name, more = {}) => ({ id, name, kind: "web", port: null, startCommand: true, running: false, since: null, hasLog: false, away: false, address: null, exposed: [], waits: null, ...more });
    const by = { instance: "p2/machine-c2", projectId: "p2", serviceId: 8, service: "web", chatId: "k2", chat: "Chat" };
    const services = [service(7, "web", { running: true, address: "localhost:3000", exposed: [{ port: 3000, program: "node" }] }), service(8, "worker"), service(9, "notes", { startCommand: false }), service(10, "db", { waits: "data" }), service(11, "api", { running: true, away: true, address: "localhost:1" }), service(12, "jobs", { startCommand: false, running: true })];
    await served({ fail: { "/k1/machine/services": [200, { machine: { id: "m1", name: "Workbench" }, instance: COPY, services }], "/k2/machine/services": [404, { error: "no route" }], "/services/7/start?instance=p1/machine-c1": [409, { code: "PORT_OCCUPIED", error: "Port 3000 on Workbench is taken.", by }],
      "/services/8/stop?instance=p2/machine-c2": [200, { killed: 1, stopped: true }], "/services/7/stop?instance=p1/machine-c1": [200, { killed: 0, stopped: false, error: "It ends there when Workbench is back." }], "/services/12/stop?instance=p1/machine-c1": [200, { stopped: false }], "/services/7/log?instance=p1/machine-c1": [200, { log: "ready" }] } }, async (say, w) => {
      await say("attach");
      assert.deepEqual((await say("services", { chat: "k1" })).is, { instance: COPY, shown: ["7 web localhost:3000: localhost:3000 on Workbench [3000]", "8 worker: not running []", "10 db: waits for an answer about its data []", "11 api localhost:1: Workbench is not connected []", "12 jobs: running []"] });
      assert.equal((await say("services", { chat: "k2" })).is, "nothing", "a server that does not know them yet");
      const taken = (await say("startService", { n: 7, place: COPY })).no;
      assert.deepEqual([taken.text, taken.by], ["Port 3000 on Workbench is taken.", "8 p2/machine-c2"]);
      assert.equal((await say("stopService", { n: 8, place: "p2/machine-c2" })).no, undefined);
      assert.ok(w.asked.includes("POST /api/projects/p2/services/8/stop?instance=p2/machine-c2"), w.asked.join());
      assert.equal((await say("stopService", { n: 7, place: COPY })).no.text, "It ends there when Workbench is back.");
      assert.equal((await say("stopService", { n: 12, place: COPY })).no.text, "It did not end.");
      assert.equal((await say("serviceLog", { n: 7, place: COPY })).is, "ready");
      assert.deepEqual((await say("tell", { event: { type: "machine_services", chatId: "k1" } })).state.ticks, { k1: 1 });
    }, o);
  },
  async folders(o) {
    await served({}, async (say, w) => {
      await say("attach");
      for (const more of [{ chat: "k1", ref: "p1" }, { ref: "p1" }, {}]) assert.deepEqual((await say("folders", { id: "m1", folder: "", text: "w1", ...more })).is, ["shop", "tools"]);
      assert.deepEqual(w.asked.filter((x) => x.includes("/folders")), ["chatId=k1", "projectId=p1", "workspaceId=w1"].map((q) => `GET /api/machines/m1/folders?${q}`));
      w.before = true;
      assert.equal((await say("folders", { id: "m1", folder: "", text: "w1" })).no.text, "The folders cannot be listed here. Type the path.");
      w.fail = { "/k1/place": [400, { code: "PLACE_INVALID", error: "unknown fields: folder (allowed: place)" }] };
      assert.match((await say("move", { chat: "k1", place: "m1", folder: "/x" })).no.text, /do not understand each other here/);
      w.fail = { "/k1/place": [409, { code: "MACHINE_PLACE", error: "The project is only a part of a repository." }] };
      assert.equal((await say("move", { chat: "k1", place: "m1", folder: "/x" })).no.text, "The project is only a part of a repository.");
    }, o);
  },
  async new(o) {
    await served({ own: [ownMachine({ createdAt: 1000 }), ownMachine({ id: "m2", name: "Garage", createdAt: 2000 })] }, async (say, w) => {
      await say("attach");
      assert.deepEqual((await say("read")).state.new, ["m1", "m2"]);
      assert.deepEqual((await say("saw")).state.new, []);
      w.own = [...w.own, ownMachine({ id: "m3", name: "Attic", createdAt: 3000 })];
      assert.deepEqual((await say("read")).state.new, ["m3"]);
      await say("attach", { name: "bob" });
      assert.equal((await say("read")).state.new.length, 3, "another person has seen none of them");
    }, o);
  },
};
for (const [name, run] of Object.entries(CASES)) test(`iPhone, what it holds of the machines: ${name}`, () => run({}));

/** [the case that has to notice, the file, what stands there, what stands there instead] */
const EDITS = [
  ["lists", "MachinesStore.swift", "            guard mine == self.session else { return }\n            if case .success(let list) = gateway", "            if case .success(let list) = gateway"],
  ["lists", "MachinesStore.swift", 'if case .success(let list) = gateway { self.own = list.machines; self.packages = list.packages }', "self.own = (try? gateway.get())?.machines ?? []"],
  ["events", "MachinesStore.swift", "            guard inits > 1 else { return }\n", ""],
  ["events", "MachinesStore.swift", "if !going || row?.state", "if row?.state == nil || row?.state"],
  ["events", "MachinesStore.swift", "runs = runs.filter { !there.contains($0.key) }", "runs = [:]"],
  ["events", "MachinesStore.swift", "(copy != nil || lookedFor.contains(id))", "true"],
  ["change", "MachinesStore.swift", 'where no.code == "REV" && no.machine != nil', 'where no.code == "NEVER"'],
  ["phone", "MachinesStore.swift", "        guard code.machine == m.id else { throw MachineRefused(code: nil, text: L(\"This code belongs to another machine.\")) }\n", ""],
  ["phone", "MachinesStore.swift", ".filter { $0.account == account }", ""],
  ["lists", "MachinesStore.swift", "error.status == 404 && error.code == nil", "error.status == 404"],
  ["lists", "MachinesStore.swift", "error.status == 404 && error.code == nil", "false"],
  ["anew", "MachinesStore.swift", 'error as? MachineKeyError == .changed || code == "SIGNATURE"', 'code == "SIGNATURE"'],
  ["anew", "MachinesStore.swift", 'error as? MachineKeyError == .changed || code == "SIGNATURE"', "error as? MachineKeyError == .changed"],
  ["anew", "MachinesStore.swift", 'if error as? MachineKeyError == .changed || code == "SIGNATURE" {', "if true {"],
  ["anew", "MachinesStore.swift", "do { try await removePhone(m.id, old) }", "do { if false { try await removePhone(m.id, old) } }"],
  ["anew", "MachinesStore.swift", '            if code == "APPROVER_UNKNOWN" { await read() }\n', ""],
  ["stands", "MachinesStore.swift", ", now.copyId == opened.copyId else { return opened }\n        return now", " else { return opened }\n        return now"],
  ["stands", "MachinesStore.swift", ", now.copyId == opened.copyId else { return opened }\n        return now", ", now.copyId == opened.copyId else { return opened }\n        return opened"],
  ["back", "MachineRemoval.swift", "var machine: OwnMachine { store.machine(opened.id) ?? opened }", "var machine: OwnMachine { opened }"],
  ["back", "MachineRemoval.swift", 'if machine.connected { anyway = false; error = "" }', ""],
  ["back", "MachineRemoval.swift", 'if machine.connected { anyway = false; error = "" }', 'anyway = false; error = ""'],
  ["remove", "MachineRemoval.swift", "        try await store.stopAndWait(inside)\n", "        try await store.stop(inside)\n"],
  ["remove", "MachineRemoval.swift", "            anyway = true\n", ""],
  ["remove", "MachineRemoval.swift", "guard let copies = now.copies, let running = now.running else { return false }", "let copies = now.copies ?? [], running = now.running ?? []"],
  ["remove", "MachineRemoval.swift", "            guard !closed else { return false }\n", ""],
  ["services", "MachinesStore.swift", "if said.stopped != true", "if said.stopped == nil"],
  ["services", "MachinesStore.swift", '\\(instance.split(separator: "/").first ?? "")/services', "p1/services"],
  ["services", "MachinesStore.swift", 'case "machine_data", "machine_services":', 'case "machine_data":'],
  ["services", "MachineModels.swift", "services.filter { $0.startCommand || $0.running }", "services"],
  ["services", "MachineModels.swift", "        if away {", "        if false {"],
  ["services", "MachinesStore.swift", 'body?["by"]', 'body?["holder"]'],
  ["folders", "MachinesStore.swift", "Self.scope(chatId, projectId, workspaceId)", "Self.scope(chatId, projectId)"],
  ["folders", "MachinesStore.swift", '["BODY", "PLACE_INVALID"].contains(no.code)', 'no.code == "NEVER"'],
  ["folders", "MachinesStore.swift", '["BODY", "PLACE_INVALID"].contains(no.code)', "no.code != nil"],
  ["new", "MachinesStore.swift", "        looked = newest\n", ""],
];
for (const name of Object.keys(CASES)) test(`iPhone, what it holds of the machines: the sabotages of "${name}" are noticed`, async () => {
  const quiet = [];
  for (const [, file, old, fresh] of EDITS.filter(([n]) => n === name)) {
    const sources = { ...SOURCES, [file]: replaced(SOURCES[file], [old, fresh]) };
    if (await CASES[name]({ sources }).then(() => true, (e) => { if (/does not compile/.test(e.message)) throw e; return false; })) quiet.push(old);
  }
  assert.deepEqual(quiet, []);
});
