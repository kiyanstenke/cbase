// The services of a project in the folder a chat works in on a machine: the REAL ChatPane against invented machines (fixtures/machines-chat-bench.mjs).
//
//   (a) one line says what runs there and where; opened, a service is started, its output read, and it is stopped, always in the copy of this chat
//   (b) an address is a link only on the machine itself, elsewhere it is text with the machine's name
//   (c) a port another copy holds: who has it is said, and one button stops it there and starts it here
//   (d) a stop that waits for the machine says so; what the network can reach is said; a project without a start command shows nothing
//   (e) the way back names what ends there, and says so when that could not be read
//   (f) a service that stands and has data there offers to decide about it anew
//
// Every case runs once as it is and once with its sabotage (second entry), which a check has to notice.
//
// Run:  node --test web/test/machines-services.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { at, inCopy } from "./fixtures/machines-chat-bench.mjs";

const LIST = "components/machines/MachineServices.tsx", API = "lib/api/machines.ts", COPY = "p1/machine-c1";
const service = (id, name, more = {}) => ({ id, name, kind: "web", port: null, startCommand: true, running: false, since: null, hasLog: false, away: false, address: null, exposed: [], waits: null, ...more });
const having = (services, more = {}) => ({ ...inCopy(), more: (b, w) => { w.services = services; }, ...more });
const row = (id, what) => `[data-machine-service="${id}"] [data-machine-service-${what}]`;
const opened = async (s, h) => { await s.go("A"); await h.press("[data-machine-services-toggle]"); };
const line = (h) => h.q("[data-machine-services-toggle]").textContent;
const onIt = (id) => () => ({ status: async () => ({ id, server: "http://localhost" }) });

cases(test, assert, {
  "machines, services: started, read and stopped in the copy of this chat": [at(async (s, w, h) => {
    await opened(s, h);
    assert.match(line(h), /Services on Workbench · none is running/);
    await h.press(row(7, "start"));
    await h.b.until(() => /web localhost:3000/.test(line(h)), "it runs");
    await h.press(row(7, "log"));
    await h.b.until(() => /ready on 3000/.test(h.q("[data-machine-services]").textContent), "its output");
    await h.press(row(7, "stop"));
    await h.b.until(() => /none is running/.test(line(h)), "it has ended");
    assert.equal(JSON.stringify(w.asked), JSON.stringify([["start", 7, COPY], ["log", 7, COPY], ["stop", 7, COPY]]));
  }, having([service(7, "web", { port: 3000 })])), { [API]: [["${what}${query({ instance })}", "${what}?instance=main"]] }],

  "machines, services: another word of the server is shown at once": [at(async (s, w, h) => {
    await s.go("A");
    await h.see("[data-machine-services]");
    w.services = [service(7, "web", { running: true, address: "localhost:3000" })];
    h.event({ type: "machine_services", chatId: "A" });
    await h.b.until(() => /web localhost:3000/.test(line(h)), "it runs");
  }, having([service(7, "web")])), { [LIST]: [['evt.type === "machine_services"', "false"]] }],

  "machines, services: elsewhere an address is no link": [at(async (s, w, h) => {
    await opened(s, h);
    await h.b.until(() => /localhost:3000 on Workbench/.test(h.q("[data-machine-services] ul").textContent), "the address");
    assert.equal(Boolean(h.q("[data-machine-service-link]")), false);
  }, having([service(7, "web", { running: true, address: "localhost:3000" })], { shell: onIt("m2") })), { [LIST]: [["thisMachine === list.machine.id", "true"]] }],

  "machines, services: on the machine itself it is one": [at(async (s, w, h) => {
    await opened(s, h);
    assert.equal((await h.see("[data-machine-service-link]")).getAttribute("href"), "http://localhost:3000");
  }, having([service(7, "web", { running: true, address: "localhost:3000" })], { shell: onIt("m1") })), { [LIST]: [["thisMachine === list.machine.id", "false"]] }],

  "machines, services: a port another copy holds is given back by one button": [at(async (s, w, h) => {
    const by = { instance: "p1/machine-c2", projectId: "p1", serviceId: 7, service: "web", chatId: "B", chat: "Chat B" };
    w.refuse = (method, p) => (/start$/.test(p) && !w.asked.length ? { status: 409, json: { code: "PORT_OCCUPIED", error: "Port 3000 on Workbench is taken.", by } } : null);
    await opened(s, h);
    await h.press(row(7, "start"));
    await h.press("[data-machine-service-stop-there]");
    await h.b.until(() => w.asked.length === 2, "both are asked");
    assert.equal(JSON.stringify(w.asked), JSON.stringify([["stop", 7, "p1/machine-c2"], ["start", 7, COPY]]));
    await h.gone("[data-machine-service-stop-there]");
  }, having([service(7, "web")])), { [LIST]: [["await stop(by!.instance, by!.serviceId);", "await stop(instance, by!.serviceId);"]] }],

  "machines, services: a stop that has to wait says so, and what the network reaches is said": [at(async (s, w, h) => {
    w.refuse = (method, p) => (/stop$/.test(p) ? { status: 200, json: { killed: 0, stopped: false, error: "It ends there when Workbench is back." } } : null);
    await opened(s, h);
    assert.match(h.q("[data-machine-services]").textContent, /Everybody in the network of Workbench can reach port 3000\./);
    await h.press(row(7, "stop"));
    await h.b.until(() => /It ends there when Workbench is back\./.test(h.q("[data-machine-services]").textContent), "the reason");
  }, having([service(7, "web", { running: true, exposed: [{ port: 3000, program: "node" }] })])), { [LIST]: [["if (!r.stopped) throw", "if (false) throw"]] }],

  "machines, services: the way back names what ends there": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-instance-choice="main"]');
    assert.equal((await h.see("[data-machine-services-end]")).textContent, "Ends on Workbench: web");
  }, having([service(7, "web", { running: true }), service(8, "worker")])), { [LIST]: [["(read.value?.services ?? []).filter((s) => s.running)", "(read.value?.services ?? [])"]] }],

  "machines, services: the way back does not say that nothing ends when that could not be read": [at(async (s, w, h) => {
    let failing = false;
    w.refuse = (method, p) => (failing && /machine\/services$/.test(p) ? { status: 500, json: { error: "The server is busy." } } : null);
    await s.go("A");
    await h.menu();
    failing = true;
    await h.press('[data-chat-instance-choice="main"]');
    assert.match((await h.see('[data-unread="machine-services-end"]')).textContent, /The server is busy\./);
    failing = false;
    await h.press('[data-unread="machine-services-end"] button');
    assert.equal((await h.see("[data-machine-services-end]")).textContent, "Ends on Workbench: web");
  }, having([service(7, "web", { running: true })])), { [LIST]: [["if (read.reason)", "if (false)"]] }],

  "machines, services: what became of the data of one that stands can be decided anew": [at(async (s, w, h) => {
    await opened(s, h);
    assert.equal(Boolean(h.q(row(8, "data"))), false, "one that never had any");
    await h.press(row(7, "data"));
    await h.b.until(() => h.sent("POST", /machine\/data$/).length, "it is asked for");
    assert.equal(JSON.stringify(h.sent("POST", /machine\/data$/).map((x) => x.body)), JSON.stringify([{ ask: "7" }]));
  }, having([service(7, "web", { data: true }), service(8, "worker", { data: false })])), { [LIST]: [["askMachineData(chatId, s.id)", "startMachineService(instance, s.id)"]] }],

  "machines, services: nothing to start shows nothing": [at(async (s, w, h) => {
    await s.go("A");
    await h.b.settle();
    assert.equal(h.sent("GET", /machine\/services$/).length > 0, true);
    assert.equal(Boolean(h.q("[data-machine-services]")), false);
  }, having([service(7, "web", { startCommand: false })])), { [LIST]: [["|| !shown.length", ""]] }],
});
