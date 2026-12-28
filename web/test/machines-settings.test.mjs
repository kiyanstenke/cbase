// "Your machines" in the settings, as a person uses it: the real page and its sheets, mounted; the answers of gateway and server come from
// fixtures/machines-world.mjs. The two ways with a real gateway and a real machine: server/backend/test/machine-whole.test.js.
//
//   (a) connecting with a code: name and system stand there before the yes; an unknown code says what to do
//   (b) allowing asks first, with the two sentences about what it means; what then stands there is a wish and says who confirms it
//   (c) taking a permission away under which chats work asks, and ends their turns with it, unless one does not want that; a wish nobody has
//       confirmed changes nothing about it, and where nobody can say who works there, that is what stands there
//   (d) somebody else changed the machine meanwhile: the change goes through on what holds now, and nobody's permission is lost
//   (e) the stop goes at once, also for a machine that is away; afterwards the way to start again stands there, not a button that could
//   (f) removing a machine ends the turns there, waits for their end and fetches the work first, also of folders without a chat; what fails, stays
//       behind or could not be read is said, and only an explicit yes goes on; a machine that is away hears of it later, and that is said too
//   (g) what is typed into the name is saved, a refusal is said and the old name stands again
//   (h) a list that could not be read is not an empty one; a machine that comes and goes changes the page
//   (j) a new machine is marked on every page until the list was looked at, also for somebody who never looked, and per account
//   (k) the page of a machine whose key can be copied says so
//   (m) what is loaded there, by whom ever it was asked for, and why it failed; a sign-in from elsewhere goes without a browser there; one that ends
//       soon is said a week before; what did not go along with a copy, or did not come back, stands at its folder, and that a person trusts it, which is taken back there
//   (l) a refusal of the gateway is said in the language of the person, by its code
//   (i) in the desktop app: connecting by a click; at another machine no button claims to start this one
//
// Sabotages, each built in with the check that has to notice it, stand beside the checks (`broken`).
//
// Run:  node --test web/test/machines-settings.test.mjs
import fs from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";
import { CHECKS, copyOf, grant, machinesWorld, ownMachine } from "./fixtures/machines-world.mjs";

const PAGE = `export { MachinesSettings } from "@/components/settings/MachinesSettings"; export { GatewayContext } from "@/lib/gateway-user"; export { PromptHost } from "@/components/Prompts";`;

async function page({ world, replace, shell, at, lang = "en", refuse = null } = {}) {
  const b = await bench({ entry: PAGE, replace, url: "http://localhost/workspaces/" });
  b.doc.documentElement.lang = lang;
  const w = machinesWorld(world);
  w.refuse = refuse;
  w.serve(b);
  if (shell) b.w.cbaseShell = { machine: shell };
  const { MachinesSettings, GatewayContext, PromptHost } = b.M;
  b.render(b.h(GatewayContext.Provider, { value: { user: { username: "ada", role: "user" }, logout() {}, info: {} } }, b.h(MachinesSettings, { at }), PromptHost ? b.h(PromptHost) : null));
  const q = (sel) => b.doc.querySelector(sel);
  const see = (sel) => b.until(() => q(sel), sel);
  return {
    b, w, q, see, press: async (sel) => { const el = await see(sel); await b.until(() => !el.disabled, `${sel} can be pressed`); b.click(el); },
    text: () => b.doc.body.textContent, says: (text) => b.until(() => b.doc.body.textContent.includes(text), text),
    sent: (method, re) => w.seen.filter((x) => x.method === method && re.test(x.path)),
    event: (e) => b.stream("/api/events").emit(e),
  };
}
const DETAIL = "components/machines/MachineDetail.tsx", ENDS = "components/machines/MachineEnds.tsx", ALLOW = "components/machines/AllowMachine.tsx", CONNECT = "components/machines/MachineConnect.tsx", PROGRAM = "components/machines/MachineProgram.tsx";
const CHAT = { id: "ch1", title: "Fix the cart" };
const inGerman = (key) => JSON.parse(fs.readFileSync(new URL("../src/lib/i18n-de.ts", import.meta.url), "utf8").split(`${JSON.stringify(key)}: `)[1].split(",\n")[0]);
const unread = (method, p) => (p === "/api/machines/copies" ? { status: 502, json: { error: "The container is busy." } } : null);
const working = () => ({ own: [ownMachine({ grants: [grant("project", "p1", "front"), grant("project", "p2", "orders")] })], copies: [copyOf("c1", "m1", { chats: [CHAT] })] });

const CASES = {
  renamed: {
    broken: [[DETAIL, "useProjectRenamed((r) => read.change((l) => renamedInWorkspaces(l, r)));", ""]],
    run: async (o) => {
      const x = await page({ ...o, world: { own: [ownMachine({ grants: [grant("project", "p1", "front")] })] }, at: "m1" });
      try {
        await x.see('[data-machine-grant="project:p1"]');
        assert.match(x.q('[data-machine-grant="project:p1"]').textContent, /front/);
        x.event({ type: "project_renamed", workspaceId: "w1", projectId: "p1", name: "source code" });
        await x.b.until(() => /source code/.test(x.q('[data-machine-grant="project:p1"]').textContent), "the new name");
        assert.equal(x.sent("PUT", /./).length, 0, "the permission is the same one");
      } finally { await x.b.close(); }
    },
  },
  code: {
    run: async (o) => {
      const x = await page({ ...o, world: { own: [] } });
      try {
        await x.says("No machine is connected.");
        await x.press("[data-machine-connect-code]");
        x.b.type(await x.see("[data-machine-code]"), "zzzz zzzz");
        await x.press("[data-machine-code-look]");
        await x.says("This code is unknown or has run out.");
        x.w.pairings.set("ABCDEFGH", { name: "Workbench", platform: { name: "macOS 27.0" }, createdAt: 1 });
        x.b.type(x.q("[data-machine-code]"), "abcd-efgh");
        await x.press("[data-machine-code-look]");
        assert.match((await x.see("[data-machine-pairing]")).textContent, /macOS 27\.0.*ABCD EFGH/);
        assert.match(x.text(), /Connect Workbench\?.*Only confirm a code you see on your own machine right now/);
        assert.equal(x.sent("POST", /approve$/).length, 0, "nothing is confirmed before the yes");
        await x.press("[data-machine-code-yes]");
        await x.says("Now go on at Workbench");
        assert.equal(x.sent("POST", /approve$/).map((s) => s.path).join(), "/gw/machines/pairings/ABCDEFGH/approve");
      } finally { await x.b.close(); }
    },
    broken: [[CONNECT, "setFound({ code, pairing: await readPairing(code) })", "(setFound({ code, pairing: await readPairing(code) }), await approvePairing(code))"], [CONNECT, "setError(refusalText(e, t));\n      if", "setError(errorFields(e).text);\n      if"]],
  },
  allow: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1" });
      try {
        await x.press('[data-machine-grant="project:p1"] [role="switch"]');
        const reach = (await x.see("[data-machine-reach]")).textContent;
        assert.match(reach, /it can read and change what you can.*any agent outside a project container on this server can reach Workbench/);
        assert.equal(x.sent("PUT", /grants$/).length, 0, "nothing is wished for before the yes");
        await x.press("[data-machine-allow-yes]");
        await x.press("[data-machine-allow-done]");
        assert.equal(JSON.stringify(x.sent("PUT", /grants$/)[0].body.grants), JSON.stringify([{ kind: "project", ref: "p1", name: "front" }]));
        const row = x.q('[data-machine-grant="project:p1"]');
        assert.equal(row.dataset.machineGrantState, "wished");
        assert.match(row.textContent, /Confirm on Workbench/);
        // The machine has noted it: the event brings the list again.
        x.w.own = x.w.own.map((m) => ({ ...m, grants: m.grants.map((g) => ({ ...g, confirmed: true })) }));
        x.event({ type: "machine", id: "m1", connected: true });
        await x.b.until(() => x.q('[data-machine-grant="project:p1"]').dataset.machineGrantState === "on", "confirmed");
      } finally { await x.b.close(); }
    },
    broken: [[DETAIL, 'if (n.state === "off") { onSheet({ kind: "allow", wish }); return; }', 'if (n.state === "off") { void putGrant(machine, wish, true); return; }'], ["lib/machines-store.ts", 'if (evt.type === "machine") {', 'if (evt.type === "never") {']],
  },
  take: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: working() });
      try {
        x.w.turns = ["ch1", "elsewhere"];
        await x.press('[data-machine-grant="project:p1"] [role="switch"]');
        assert.match((await x.see("[data-machine-chats]")).textContent, /Fix the cart/);
        await x.press("[data-machine-end-yes]");
        await x.b.until(() => !x.q("[data-machine-chats]"), "the sheet is closed");
        assert.equal(x.sent("PUT", /grants$/)[0].body.grants.map((g) => g.ref).join(), "p2");
        assert.equal(x.w.stopped.join(), "ch1");
        // Nobody works under the other one: it goes without a question.
        await x.press('[data-machine-grant="project:p2"] [role="switch"]');
        await x.b.until(() => x.sent("PUT", /grants$/).length === 2, "the second is taken away");
        assert.equal(x.sent("PUT", /grants$/)[1].body.grants.length, 0);
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, "    if (halt && chats) {", "    if (!halt && chats) {"], [ENDS, "chats.filter((c) => running.has(c.id))", "chats.filter((c) => !running.has(c.id))"], [DETAIL, "if (!chats || chats.length)", "if (!chats)"]],
  },
  takeWished: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: { ...working(), own: [ownMachine({ grants: [grant("project", "p1", "front"), grant("workspace", "w1", "Shop", { confirmed: false })] })] } });
      try {
        await x.press('[data-machine-grant="project:p1"] [role="switch"]');
        assert.match((await x.see("[data-machine-chats]")).textContent, /Fix the cart/);
        assert.equal(x.sent("PUT", /grants$/).length, 0);
      } finally { await x.b.close(); }
    },
    broken: [["lib/machines.ts", 'allowedBy(list, c) === "yes"', 'allowedBy(list, c) !== "no"']],
  },
  takeUnread: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: working(), refuse: unread });
      try {
        assert.match((await x.see('[data-unread="machine-copies"]')).textContent, /The container is busy\./, "the page says why no folder stands there");
        await x.press('[data-machine-grant="project:p1"] [role="switch"]');
        assert.match((await x.see("[data-machine-unknown]")).textContent, /Which chats work there could not be read: The container is busy\..*what runs there now goes on/);
        assert.equal(x.sent("PUT", /grants$/).length, 0, "nothing goes without a yes");
        await x.press("[data-machine-end-yes]");
        await x.b.until(() => x.sent("PUT", /grants$/).length === 1, "taken away");
      } finally { await x.b.close(); }
    },
    broken: [[DETAIL, "if (!chats || chats.length)", "if (chats?.length)"], ["lib/machines-store.ts", "? { copies: null, reason: held.copiesReason }", "? { copies: [], reason: \"\" }"], [DETAIL, 'reason: copiesReason, again', 'reason: "", again']],
  },
  meanwhile: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: working() });
      try {
        await x.see('[data-machine-grant="project:p2"] [role="switch"]');
        // Another window allowed the workspace; this page does not know it yet.
        x.w.own = x.w.own.map((m) => ({ ...m, rev: 7, grants: [...m.grants, grant("workspace", "w1", "Shop")] }));
        await x.press('[data-machine-grant="project:p2"] [role="switch"]');
        await x.b.until(() => x.sent("PUT", /grants$/).length === 2, "asked once more");
        assert.equal(x.w.own[0].grants.map((g) => g.ref).join(), "p1,w1");
      } finally { await x.b.close(); }
    },
    broken: [[ALLOW, "after = await put(now);", "after = await put({ ...machine, rev: now.rev });"], [ALLOW, 'errorFields(e).code !== "REV" || !now', "true"]],
  },
  stop: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: { own: [ownMachine({ connected: false })] } });
      try {
        await x.press("[data-machine-stop]");
        await x.says("Workbench is not connected: it stops as soon as it hears of this.");
        await x.press("[data-machine-end-yes]");
        const line = (await x.see("[data-machine-stopped]")).textContent;
        assert.match(line, /Everything on Workbench is stopped\. Workbench has not heard of it yet\./);
        x.w.own = x.w.own.map((m) => ({ ...m, connected: true, stopId: "s1", approvers: [{ id: "a1", name: "iPhone", known: true, createdAt: 1 }] }));
        x.event({ type: "machine", id: "m1", connected: true, stopped: true });
        await x.says("Start again only on Workbench or with your iPhone.");
        assert.equal(x.q("[data-machine-start]"), null, "a page cannot start it again");
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, "{!machine.connected && <Hint", "{machine.connected && <Hint"], [DETAIL, "{!machine.stopId ? t(", "{false ? t("], [DETAIL, '{isThis && shellMachineCan(window, "start") && ', "{"]],
  },
  remove: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: working() });
      try {
        x.w.refuse = (method, p) => (/\/fetch$/.test(p) ? { status: 409, json: { code: "MACHINE_BUSY", error: "The folder is in use." } } : null);
        await x.press("[data-machine-remove]");
        assert.match((await x.see("[data-machine-chats]")).textContent, /Fix the cart/);
        await x.press("[data-machine-end-yes]");
        await x.says("The folder is in use. Remove it anyway and the work that was not fetched stays only in its folders on Workbench.");
        assert.equal(x.sent("DELETE", /./).length, 0, "nothing is removed while work would be lost");
        await x.press("[data-machine-end-yes]");
        await x.says("No machine is connected.");
        assert.equal(x.sent("DELETE", /./).map((s) => s.path).join(), "/gw/machines/m1");
        assert.equal(x.sent("POST", /fetch$/).length, 1);
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, "if (failed || !after.copies || after.copies.some(holdsWork)) {", "if (false) {"], [ENDS, "if (machine.connected && !anyway && !unknown) {", "if (false) {"]],
  },
  removeRunning: {
    run: async (o) => {
      const alone = copyOf("c2", "m1", { root: "/Users/ada/cbase/shop/left", chatId: "ch2", dirty: true, fetchedAt: null });
      const x = await page({ ...o, at: "m1", world: { ...working(), copies: [...working().copies, alone, copyOf("c3", "m2", { chatId: "ch3", dirty: true })] } });
      try {
        x.w.turns = ["ch1", "elsewhere"];
        await x.press("[data-machine-remove]");
        await x.see('[data-machine-chat-runs="ch1"]');
        assert.match((await x.see("[data-machine-alone]")).textContent, /shop\/left/);
        assert.match(x.q("[data-machine-first]").textContent, /The turns that run there end first, then the work is fetched\./);
        await x.press("[data-machine-end-yes]");
        await x.says("Waits until the turns there have ended");
        await x.b.settle();
        const done = () => x.w.seen.filter((s) => s.method !== "GET").map((s) => `${s.method} ${s.path}`).join(", ");
        assert.equal(done(), "POST /api/chats/ch1/stop", "nothing is fetched while the agent still writes");
        x.w.turns = ["elsewhere"];
        x.event({ type: "run", chatId: "ch1", running: false });
        await x.says("No machine is connected.");
        assert.equal(done(), "POST /api/chats/ch1/stop, POST /api/machines/copies/c1/fetch, POST /api/machines/copies/c2/fetch, DELETE /gw/machines/m1");
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, "      await stopTurns(inside.map((c) => c.id));\n", ""], [ENDS, "(c.chats.length || holdsWork(c))", "c.chats.length"], [ENDS, "if (!ids.some((id) => now.has(id))) {", "if (true) {"], [ENDS, "{alone.length > 0 && (", "{false && ("]],
  },
  removeLeft: {
    run: async (o) => {
      // Somebody still writes there: no fetch has all of it.
      const x = await page({ ...o, at: "m1", world: { own: [ownMachine()], copies: [copyOf("c2", "m1", { root: "/Users/ada/cbase/shop/left", dirty: true, fetchedAt: null })] } });
      x.w.writes = true;
      try {
        await x.press("[data-machine-remove]");
        await x.see("[data-machine-alone]");
        await x.press("[data-machine-end-yes]");
        await x.says("Remove it anyway and the work that was not fetched stays only in its folders on Workbench.");
        assert.equal(x.sent("DELETE", /./).length, 0);
        await x.press("[data-machine-end-yes]");
        await x.says("No machine is connected.");
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, " || after.copies.some(holdsWork)", ""]],
  },
  removeCancelled: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: working() });
      try {
        x.w.turns = ["ch1"];
        await x.press("[data-machine-remove]");
        await x.press("[data-machine-end-yes]");
        await x.says("Waits until the turns there have ended");
        x.b.click(x.b.button("Cancel"));
        await x.b.until(() => !x.q("[data-machine-end-yes]"), "the sheet is closed");
        x.w.turns = [];
        x.event({ type: "run", chatId: "ch1", running: false });
        await x.b.settle();
        assert.equal(x.sent("DELETE", /./).length, 0, "somebody thought better of it");
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, "    if (closed.current) return; // thought better of it while the turns ended\n", ""]],
  },
  removeUnread: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: working(), refuse: unread });
      try {
        await x.press("[data-machine-remove]");
        assert.match((await x.see("[data-machine-unknown]")).textContent, /could not be read: The container is busy\..*stays only in its folders on Workbench/);
        assert.equal(x.q("[data-machine-end-yes]").textContent, "Remove anyway");
        await x.press("[data-machine-end-yes]");
        await x.says("No machine is connected.");
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, "{unknown && <div", "{false && <div"], [ENDS, 'yes={anyway || unknown ?', "yes={anyway ?"]],
  },
  removeAway: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", world: { own: [ownMachine({ connected: false })], copies: [copyOf("c1", "m1", { kind: "folder", chats: [CHAT], fetchedAt: null })] } });
      try {
        x.w.turns = ["ch1"];
        await x.press("[data-machine-remove]");
        await x.says("Workbench is not connected: it hears of this when it connects again, and what runs there goes on until then.");
        assert.ok(!x.text().includes("never fetched"), "a folder of the person has nothing to fetch");
        await x.press("[data-machine-end-yes]");
        await x.says("No machine is connected.");
        assert.equal(x.w.stopped.length + x.sent("POST", /fetch$/).length, 0, "nobody waits for a machine that is away");
      } finally { await x.b.close(); }
    },
    broken: [[ENDS, "{!machine.connected && (", "{!machine.connected && states.length > 0 && ("]],
  },
  fresh: {
    run: async (o) => {
      const b = await bench({ entry: `${PAGE} export { NewMachine } from "@/components/machines/NewMachine";`, replace: o?.replace, url: "http://localhost/workspaces/" });
      try {
        const w = machinesWorld({ own: [ownMachine({ createdAt: 5000 })] });
        w.serve(b);
        const { MachinesSettings, GatewayContext, NewMachine } = b.M, mark = () => b.doc.querySelector("[data-machine-new-mark]");
        const show = (username, at) => b.render(b.h(GatewayContext.Provider, { key: username, value: { user: { username, role: "user" }, logout() {}, info: {} } }, b.h(NewMachine), at !== undefined ? b.h(MachinesSettings, { at }) : null));
        show("ada");
        await b.until(mark, "a machine nobody here has seen is new, also for somebody who never looked");
        assert.match(mark().textContent, /New machine connected: Workbench/);
        show("ada", "m1");
        await b.until(() => b.doc.querySelector('[data-machine="m1"]'), "one machine");
        await b.settle();
        assert.ok(mark(), "one machine is not the list");
        b.click(b.button("Your machines"));
        await b.until(() => b.doc.querySelector('[data-machine-row="m1"] [data-machine-new]'), "it stays marked in the list while that is open");
        await b.until(() => !mark(), "looked at");
        w.own = [...w.own, ownMachine({ id: "m2", name: "Stranger", createdAt: 9000 })];
        b.stream("/api/events").emit({ type: "machine", id: "m2", connected: true });
        await b.until(() => b.doc.querySelector('[data-machine-row="m2"]'), "it is in the list");
        await b.settle();
        assert.ok(!mark(), "it came while somebody looked");
        show("ben");
        await b.until(mark, "another account in the same browser has seen nothing");
      } finally { await b.close(); }
    },
    broken: [["lib/machines-store.ts", "let before = lookedHere.get(key) ?? 0;", "let before = lookedHere.get(key) ?? Infinity;"], ["lib/machines-store.ts", "const key = `${LOOKED}:${account}`;", "const key = LOOKED;"],
      ["components/settings/MachinesSettings.tsx", "if (own && !one) lookedAtMachines", "if (own) lookedAtMachines"]],
  },
  header: {
    run: async (o) => {
      const b = await bench({ entry: `export { TopNav } from "@/components/TopNav"; export { PromptProvider } from "@/components/Prompts"; export { GatewayContext } from "@/lib/gateway-user"; export { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";`, replace: o?.replace, url: "http://localhost/workspaces/" });
      try {
        machinesWorld({ own: [ownMachine({ createdAt: 5000 })] }).serve(b);
        const show = (value) => b.render(b.h(b.M.GatewayContext.Provider, { value }, b.h(b.M.PathnameContext.Provider, { value: "/workspaces/" }, b.h(b.M.PromptProvider, null, b.h(b.M.TopNav)))));
        show(null);
        await b.until(() => b.button("Settings"), "the gear");
        await b.settle();
        assert.equal(b.calls.filter((c) => /machines/.test(c.path)).length, 0, "without a gateway nobody asks for machines");
        show({ user: { username: "ada", role: "user" }, logout() {}, info: {} });
        await b.until(() => b.button("Settings").querySelector("[data-machine-new-mark]"), "the point at the gear, on every page");
        assert.ok(b.button("Settings").querySelector("[data-machine-new-mark]").classList.contains("flex"), "without it the point has no size");
        b.click(b.button("Settings"));
        await b.until(() => b.doc.querySelector('[data-set-page="machines"] [data-machine-new-mark]'), "the point at the entry");
        b.click(b.doc.querySelector('[data-set-page="machines"]'));
        await b.until(() => !b.doc.querySelector("[data-machine-new-mark]"), "looked at");
      } finally { await b.close(); }
    },
    broken: [["components/machines/NewMachine.tsx", "`flex ${className}`", "className"], ["components/TopNav.tsx", '{gw && <NewMachine className="absolute right-1 top-1" />}', ""], ["components/TopNav.tsx", "{gw && <NewMachine", "{<NewMachine"], ["components/settings/SettingsModal.tsx", '{s.key === "machines" && <NewMachine', "{false && <NewMachine"]],
  },
  key: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1" });
      try {
        await x.see("[data-machine-check]");
        assert.equal(x.q("[data-machine-key-copyable]"), null);
        x.w.can.m1 = ["terminal"];
        x.event({ type: "machine", id: "m1", connected: true });
        await x.see("[data-machine-key-copyable]");
        await x.says("Whoever copies the folder of the service can appear as this machine.");
        x.w.can.m1 = []; // a server that has not heard of it yet
        x.event({ type: "machine", id: "m1", connected: true });
        await x.b.until(() => !x.q("[data-machine-key-copyable]"), "nothing is claimed");
      } finally { await x.b.close(); }
    },
    broken: [[DETAIL, '!here.can.includes("hardware-key")', "false"], [DETAIL, "here.can.length > 0 && ", ""]],
  },
  there: {
    run: async (o) => {
      const missing = { ...CHECKS, cli: { ...CHECKS.cli, claude: { ...CHECKS.cli.claude, endsAt: Date.now() + 5 * 86_400_000 } } };
      const notes = [{ kind: "left-out", repo: "", path: "key.pem", reason: "secret" }, { kind: "extra", repo: "", path: "dump.sql", reason: "large" }, { kind: "stash", repo: "api", count: 2 }, { kind: "more", repo: "" }];
      const missed = [{ kind: "new-repo", repo: "tools", file: "tools.bundle" }, { kind: "refused", repo: "", path: "topic", reason: "too large" }];
      const x = await page({ ...o, at: "m1", world: { copies: [copyOf("c1", "m1", { notes, missed, trust: "yes" }), copyOf("c2", "m1", { root: "/clean" })] } });
      try {
        await x.see("[data-machine-check]");
        x.w.checks.m1 = missing;
        x.event({ type: "machine", id: "m1", connected: true });
        assert.match((await x.see('[data-machine-signin-ends="claude"]')).textContent, /until .*Sign in again before that/);
        assert.equal(x.q('[data-machine-signin-ends="codex"]'), null);
        assert.ok(x.q('[data-machine-signin="claude"]'), "with the way to do it");
        await x.press('[data-machine-setup="lsp"]');
        await x.see('[data-machine-setup-running="lsp"]');
        x.w.setup = { what: "lsp", state: "failed", error: "The disk there is full." };
        x.event({ type: "machine", id: "m1", connected: true });
        await x.says("Language servers could not be loaded: The disk there is full.");
        await x.see('[data-machine-setup="lsp"]');
        const lines = [...x.b.doc.querySelectorAll("[data-machine-note]")].map((n) => `${n.dataset.machineNote}: ${n.querySelector("span")?.textContent}`);
        assert.equal(lines.join(" | "), "left-out secret: key.pem | extra large: dump.sql | stash: api: 2 | new-repo file: tools: tools.bundle | refused: topic: too large");
        assert.equal(x.b.doc.querySelectorAll("[data-machine-stayed]").length, 2, "nothing at the folder that has all of it");
        assert.equal(x.q('[data-machine-copy-distrust="c2"]'), null);
        await x.press('[data-machine-copy-distrust="c1"]');
        await x.b.until(() => !x.q("[data-machine-copy-distrust]"), "taken back");
        assert.equal(x.sent("DELETE", /copies/).map((s) => s.path).join(), "/api/machines/copies/c1/trust");
        await x.press('[data-machine-signin="codex"]');
        await x.b.until(() => x.sent("POST", /signin$/).length, "asked for");
        assert.equal(JSON.stringify(x.sent("POST", /signin$/)[0].body), JSON.stringify({ provider: "codex", remote: true }));
        // The terminal itself, not the sentence that there is none (what the real route answers: server/backend/test/machine-forms.test.js).
        await x.b.until(() => x.b.stream("/api/terminal/t-codex/stream"), "the console listens to the terminal the server started");
      } finally { await x.b.close(); }
    },
    broken: [[DETAIL, "await takeTrustBack(c.id);", ""], [PROGRAM, "...(isThis ? {} : { remote: true })", ""], ["components/AuthLoginConsole.tsx", "sess.available === false", "!sess.rows"], [PROGRAM, 'here.setup?.state === "running" && here.setup.what === what', "false"], [PROGRAM, 'here.setup?.state === "failed" ? here.setup : null', "null"], [DETAIL, 'here.setup?.state === "failed" && ', "false && "], [DETAIL, "signInEnds(s, Date.now()) !== null", "false"],
      ["lib/machines.ts", "n.file ? \"file\" : ", ""], ["components/machines/parts.tsx", "if (!lines.length) return null;", ""]],
  },
  name: {
    run: async (o) => {
      const x = await page({ ...o, at: "m1", lang: "de" });
      try {
        const field = await x.see("[data-machine-name]");
        const enter = (text) => { field.focus(); x.b.type(x.q("[data-machine-name]"), text); x.q("[data-machine-name]").blur(); };
        x.w.refuse = (method) => (method === "PATCH" ? { status: 409, json: { code: "NAME", error: "Another machine has this name already" } } : null);
        enter("Desk");
        await x.says(inGerman("Another machine has this name already."));
        await x.b.until(() => x.q("[data-machine-name]").value === "Workbench", "the name that holds stands again");
        x.w.refuse = null;
        x.q("[data-machine-name]").focus();
        enter("  Desk ");
        await x.b.until(() => x.w.own[0].name === "Desk", "the new name");
        await x.b.until(() => !x.text().includes(inGerman("Another machine has this name already.")), "the refusal is over");
      } finally { await x.b.close(); }
    },
    broken: [[DETAIL, "if (!(await onName(v))) setText(name);", "await onName(v);"], [DETAIL, "catch (e) { setError(refusalText(e, t)); return false; }", "catch (e) { setError(errorFields(e).text); return false; }"]],
  },
  unread: {
    run: async (o) => {
      const b = await bench({ entry: PAGE, replace: o?.replace, url: "http://localhost/workspaces/" });
      try {
        const w = machinesWorld();
        w.refuse = (method, p) => (p === "/gw/machines" ? { status: 502, json: { error: "The gateway does not answer." } } : null);
        w.serve(b);
        b.render(b.h(b.M.GatewayContext.Provider, { value: { user: { username: "ada", role: "user" }, logout() {}, info: {} } }, b.h(b.M.MachinesSettings, {})));
        await b.until(() => b.doc.body.textContent.includes("The gateway does not answer."), "the reason");
        assert.ok(!b.doc.body.textContent.includes("No machine is connected."), "not read is not none");
        w.refuse = null;
        b.stream("/api/events").emit({ type: "machine", id: "m1", connected: true });
        await b.until(() => b.doc.querySelector('[data-machine-row="m1"] [data-machine-state="connected"]'), "the machine");
        assert.ok(!b.doc.body.textContent.includes("No machine is connected."));
        w.own = [ownMachine({ connected: false })];
        b.stream("/api/events").emit({ type: "machine", id: "m1", connected: false });
        await b.until(() => b.doc.querySelector('[data-machine-row="m1"] [data-machine-state="away"]'), "it is away");
      } finally { await b.close(); }
    },
    broken: [["lib/machines-store.ts", "= { own: null,", "= { own: [],"], ["components/settings/MachinesSettings.tsx", "{own.length === 0 && ", "{"]],
  },
  shell: {
    run: async (o) => {
      let id = null;
      const did = [];
      const x = await page({ ...o, world: { own: [] }, shell: { status: async () => ({ id, server: "http://localhost" }), connect: async () => { did.push("connect"); id = "m1"; x.w.own = [ownMachine({ state: "stopped", stopId: "s1" }), ownMachine({ id: "m2", name: "Laptop", state: "stopped", stopId: "s2" })]; }, start: async () => { did.push("start"); } } });
      try {
        await x.press("[data-machine-connect-here]");
        await x.b.until(() => /This machine/.test(x.q('[data-machine-row="m1"]')?.textContent ?? ""), "it knows itself");
        assert.ok(!/This machine/.test(x.q('[data-machine-row="m2"]').textContent));
        await x.press('[data-machine-row="m2"]');
        await x.see("[data-machine-stopped]");
        assert.equal(x.q("[data-machine-start]"), null, "this app cannot start the other machine");
        x.b.click(x.b.button("Your machines"));
        await x.press('[data-machine-row="m1"]');
        await x.press("[data-machine-start]");
        await x.b.until(() => did.join() === "connect,start", did.join());
      } finally { await x.b.close(); }
    },
    broken: [["components/settings/MachinesSettings.tsx", "isThis={thisMachine === one.id}", "isThis"]],
  },
};

for (const [name, { run }] of Object.entries(CASES)) test(`machines in the settings: ${name}`, () => run({}));

test("machines in the settings: every sabotage is noticed", async () => {
  for (const [name, { run, broken }] of Object.entries(CASES)) {
    for (const [file, old, fresh] of broken) {
      await assert.rejects(run({ replace: { [file]: [[old, fresh]] } }), (e) => { if (/anchor not exactly once|Build failed/.test(e.message)) throw e; return true; }, `unnoticed (${name}): ${old}`);
    }
  }
});
