// What the interface makes of a connected machine (web/src/lib/machines.ts), run as it is, and the contracts it stands on.
//
//   (a) chosen: a machine can be chosen only where it is connected, not stopped, allowed AND confirmed; what is missing is named, the first thing first
//   (b) words: a wish is never called allowed; a phone is only named where the machine knows one
//   (c) tree: a workspace covers its projects; one switch changes one permission and keeps the others, also those of things that are gone
//       and a chat keeps its permission only through one the machine has confirmed
//   (d) notice: a chat whose machine cannot be reached: what goes on there and what waits, by where the model of the chat works; one that lost
//       its permission says so, and a stop somebody has lifted already is not asked for again
//   (e) code: a code is read as the gateway writes it
//   (f) place: the folder of a chat on a machine and its code view: nothing else is taken for one
//   (g) first: the data card begins with what loses nothing, and names only what is to change
//   (h) copies: a chat waits for a copy that is being made, or for its machine; what came back can be brought in once the chat works here again;
//       which copies hold work the server does not have
//   (j) cli: what is missing there before a turn of Claude or Codex can begin; OpenRouter needs nothing there
//   (k) refusals: every code of the gateway a page can meet has a sentence, and that one is translated
//   (i) the fields, limits and letters are those of server/gateway/machine-contract.js; no text names a make of computer
//
// The sabotages stand in BROKEN: each is built into a copy in memory and has to be noticed by the check named beside it, on every run.
//
// Run:  node --test web/test/machines.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as contract from "../../server/gateway/machine-contract.js";
import { bundle } from "./fixtures/component-bench.mjs";
import { copyOf, grant, machinesWorld, ownMachine, SHOP } from "./fixtures/machines-world.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = "lib/machines.ts";
const load = async (replace) => {
  const { outfile, dir } = await bundle('export * from "@/lib/machines";', { replace: replace ? { [FILE]: [replace] } : {} });
  try { return createRequire(import.meta.url)(outfile); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
const inGerman = () => new Map([...fs.readFileSync(path.join(web, "src/lib/i18n-de.ts"), "utf8").matchAll(/^ {2}("(?:[^"\\]|\\.)*"): (".*"),$/gm)].map((m) => [m[1], m[2]]));
const t = (key, p = {}) => key.replace(/##.*$/, "").replace(/\{(\w+)\}/g, (_, k) => p[k]);
const here = (more = {}) => ({ id: "m1", name: "Workbench", connected: true, stopped: false, allowed: "yes", isDefault: false, lastSeenAt: 5, ...more });
const CHAT = { workspaceId: "w1", projectId: "p1" };
const phone = { id: "a1", name: "iPhone", known: true, createdAt: 1 };

const CHECKS = {
  chosen(M) {
    const of = (m, own = null) => M.placeRow(here(m), own, CHAT).situation;
    assert.equal(of({}), "ready");
    assert.equal(of({ connected: false }), "away");
    assert.equal(of({ allowed: "unconfirmed", connected: false }), "unconfirmed");
    assert.equal(of({ allowed: "no", connected: false }), "forbidden");
    assert.equal(of({ stopped: true, allowed: "no", connected: false }), "stopped");
    // The gateway knew of the stop first.
    assert.equal(of({}, ownMachine({ state: "stopped" })), "stopped");
    // The server was not asked for a chat: the wishes say it.
    assert.equal(of({ allowed: null }, ownMachine()), "forbidden");
    assert.equal(of({ allowed: null }, ownMachine({ grants: [grant("workspace", "w1", "Shop")] })), "ready");
    assert.equal(of({ allowed: null }, ownMachine({ grants: [grant("workspace", "w2", "Lab")] })), "forbidden");
    assert.equal(of({ allowed: null }, ownMachine({ grants: [grant("project", "p2", "orders")] })), "forbidden");
  },
  words(M) {
    const text = (m, own, scope = CHAT) => M.situationText(M.placeRow(here(m), own, scope), scope, t);
    const wished = (more, approvers = []) => ownMachine({ approvers, grants: [grant("project", "p1", "front", { confirmed: false, ...more })] });
    assert.equal(text({}, null), "");
    assert.equal(text({ allowed: "unconfirmed" }, wished({})), "Confirm on Workbench");
    assert.equal(text({ allowed: "unconfirmed" }, wished({}, [{ ...phone, known: false }])), "Confirm on Workbench");
    assert.equal(text({ allowed: "unconfirmed" }, wished({}, [phone])), "Confirm on Workbench or your iPhone");
    assert.equal(text({ allowed: "unconfirmed" }, wished({ approved: true }, [phone])), "Approved. Takes effect when Workbench connects.");
    assert.equal(text({ allowed: "no" }, ownMachine()), "Not allowed for this project");
    assert.equal(text({ allowed: "no" }, ownMachine(), { workspaceId: "w1", projectId: null }), "Not allowed for this workspace");
    assert.equal(M.startAgainText({ name: "Workbench", phone: false }, t), "Start again only on Workbench");
  },
  tree(M) {
    const states = (grants) => M.grantTree([SHOP], grants).tree.flatMap((w) => [w.state, ...w.projects.map((p) => `${p.ref} ${p.state}${p.covered ? " covered" : ""}`)]).join(", ");
    assert.equal(states([]), "off, p1 off, p2 off");
    assert.equal(states([grant("project", "p1", "front", { confirmed: false })]), "off, p1 wished, p2 off");
    assert.equal(states([grant("project", "p1", "front", { confirmed: false, approved: true })]), "off, p1 approved, p2 off");
    assert.equal(states([grant("workspace", "w1", "Shop", { confirmed: false }), grant("project", "p2", "orders")]), "wished, p1 wished covered, p2 on");
    const gone = grant("project", "p9", "old");
    assert.equal(M.grantTree([SHOP], [gone]).rest.map((g) => g.ref).join(), "p9");
    const kept = M.grantsWith([gone, grant("project", "p1", "front")], { kind: "project", ref: "p2", name: "orders" }, true);
    assert.equal(JSON.stringify(kept), JSON.stringify([{ kind: "project", ref: "p9", name: "old" }, { kind: "project", ref: "p1", name: "front" }, { kind: "project", ref: "p2", name: "orders" }]));
    assert.equal(M.grantsWith(kept, { kind: "project", ref: "p1", name: "front" }, false).map((g) => g.ref).join(), "p9,p2");
    // The same reference of the other kind is another permission.
    assert.equal(M.grantsWith([grant("workspace", "x", "a")], { kind: "project", ref: "x", name: "b" }, false).length, 1);
    const copies = [copyOf("c1", "m1", { chats: [{ id: "a", title: "A" }] }), copyOf("c2", "m1", { projectId: "p2", chats: [{ id: "b", title: "B" }] }), copyOf("c3", "m2", { chats: [{ id: "c", title: "C" }] })];
    const [front, orders, shop] = [["project", "p1"], ["project", "p2"], ["workspace", "w1"]].map(([kind, ref]) => grant(kind, ref, ""));
    const lose = (now, left) => M.chatsWithout(copies, "m1", now, left).map((c) => c.id).join();
    assert.equal(lose([front, orders], [orders]), "a");
    assert.equal(lose([front, shop], [shop]), "");
    assert.equal(lose([orders], []), "b", "the chat of the other project had no permission before either");
    const wished = { ...shop, confirmed: false };
    assert.equal(lose([front, wished], [wished]), "a", "what is only wished for covers nobody");
    assert.equal(lose([wished], []), "");
  },
  notice(M) {
    const kind = (x) => M.noticeAt({ machine: here(), own: null, run: null, busy: false, onServer: false, scope: CHAT, ...x })?.kind ?? null;
    const away = here({ connected: false });
    assert.equal(kind({}), null);
    assert.equal(kind({ busy: true }), null);
    assert.equal(kind({ machine: away }), "away");
    assert.equal(kind({ machine: away, busy: true }), "running");
    assert.equal(kind({ machine: away, busy: true, onServer: true }), "waiting");
    // What the server said about the turn counts more than what is guessed from the provider.
    assert.equal(kind({ machine: away, busy: true, onServer: true, run: { reachable: false, waits: false, since: 1 } }), "running");
    assert.equal(kind({ busy: true, run: { reachable: false, waits: true, since: 1 } }), "waiting");
    assert.equal(kind({ machine: here({ stopped: true, connected: false }), busy: true }), "stopped");
    assert.equal(kind({ machine: null }), "gone");
    // The list of the server is not asked for a chat, so the wishes say it; without them nothing is claimed.
    const own = (more) => ({ machine: here({ allowed: null }), own: ownMachine(more) });
    assert.equal(kind(own({ grants: [grant("project", "p1", "front")] })), null);
    assert.equal(kind(own({ grants: [] })), "forbidden");
    assert.equal(kind(own({ grants: [grant("project", "p1", "front", { confirmed: false })] })), "unconfirmed");
    const said = (more, scope = CHAT) => M.noticeText(M.noticeAt({ ...own(more), run: null, busy: false, onServer: false, scope }), "", t);
    assert.equal(said({ grants: [] }), "This project is no longer allowed on Workbench. Nothing new of this chat starts there.");
    assert.match(said({ grants: [] }, { workspaceId: "w1", projectId: null }), /^This workspace is no longer allowed/);
    assert.equal(said({ grants: [grant("project", "p1", "front", { confirmed: false })], approvers: [phone] }), "Confirm on Workbench or your iPhone. Until then nothing new of this chat starts there.");
    const halted = { state: "stopped", stopId: "s", approvers: [phone] };
    assert.equal(said(halted), "Everything on Workbench is stopped. Start again only on Workbench or with your iPhone.");
    assert.equal(said({ ...halted, startApproved: true }), "Everything on Workbench is stopped. Approved. Takes effect when Workbench connects.");
    const n = M.noticeAt({ machine: away, own: null, run: { reachable: false, waits: true, since: 7 }, busy: true, onServer: true, scope: CHAT });
    assert.equal(n.since, 7);
    assert.match(M.noticeText(n, "10:12", t), /Workbench is not reachable since 10:12\. The running command finishes there; the next step waits/);
    assert.equal(M.machineRunFrom({ type: "machine_run", chatId: "a", reachable: true }).run, null);
    assert.equal(M.machineRunFrom({ type: "machine", chatId: "a", reachable: false }), null);
  },
  copies(M) {
    const at = (more) => copyOf("c1", "m1", { chatId: "a", ...more });
    const moving = (...list) => M.movingAt(list, "a")?.state ?? null;
    assert.equal(moving(at({ state: "building" })), "building");
    assert.equal(moving(at({ state: "building", chatId: "b" })), null);
    assert.equal(moving(at({ state: "error" })), "error");
    assert.equal(moving(at({ state: "error" }), copyOf("c2", "m1", { chatId: "a", createdAt: 3000 })), null, "a later one stands");
    assert.equal(moving(at({ state: "ready" })), null);
    const work = [{ repo: "", branch: "machine/w/a/main", commits: 2, open: false, state: "new" }];
    assert.equal(M.cameBack([at({ branches: work })], "a", null)?.id, "c1");
    assert.equal(M.cameBack([at({ branches: work })], "a", "machine-c1"), null, "it still works there");
    assert.equal(M.cameBack([at({ branches: [{ ...work[0], commits: 0 }] })], "a", null), null, "nothing was done there");
    const waits = (evidence, m, goesAt = "") => M.waitText(evidence, m, goesAt, t);
    const w = { name: "Workbench", connected: true, slots: { used: 3, max: 3 } };
    assert.equal(waits("places", w), "Waits for a free place on Workbench (3 of 3)");
    assert.equal(waits("copy", w), "Begins as soon as the copy on Workbench stands.");
    assert.equal(waits("copy", { ...w, connected: false }), "Waits until Workbench is connected again.");
    assert.equal(waits("MACHINE_OFFLINE", { ...w, connected: false }, "14:20"), "Waits for Workbench. If it is still away at 14:20, the chat goes on on the server.");
    assert.equal(waits("copy", { ...w, connected: false }, "14:20"), "Waits until Workbench is connected again.", "it is only made there");
    assert.equal(waits("copy", null), "Waits for its machine.", "never a limit");
    assert.equal(M.stepText({ step: "send", done: 1, total: 3 }, true, t), "33 %");
    assert.equal(M.stepText(null, true, t), "prepares");
    assert.equal(M.stepText({ step: "send", done: 1, total: 3 }, false, t), "waits until it is connected again");
    assert.equal(M.stepText({ waits: true }, true, t), "waits until it is connected again");
    const holds = (more) => M.holdsWork(at(more));
    assert.equal([holds({ dirty: true }), holds({ dirty: false, fetchedAt: null }), holds({ dirty: undefined, fetchedAt: null }), holds({ dirty: undefined })].join(), "true,false,true,false");
    assert.equal([holds({ dirty: true, kind: "folder" }), holds({ dirty: true, state: "error" })].join(), "false,false");
  },
  cli(M) {
    const of = (cli, provider) => { const m = M.cliMissing(cli && { cli }, provider); return m && `${m.what} ${m.name}`; };
    const none = { version: null, signedIn: null }, out = { version: "1", signedIn: false }, inside = { version: "1", signedIn: true }, silent = { version: "1", signedIn: null };
    for (const [id, name, account] of [["claude", "Claude Code", "Claude"], ["codex", "Codex", "Codex"]]) {
      assert.equal(of({ [id]: none }, id), `load ${name}`);
      assert.equal(of({ [id]: out }, id), `signin ${account}`);
      assert.equal(of({ [id]: inside }, id), null);
      assert.equal(of({ [id]: silent }, id), null, "nobody could be asked: nothing is claimed");
      assert.equal(M.worksOnServer(id), false);
    }
    assert.equal(of({ codex: none }, "claude"), null, "not measured");
    assert.equal(of(null, "claude"), null);
    assert.equal(of({ claude: none, codex: none }, "openrouter"), null);
    assert.equal(M.worksOnServer("openrouter"), true);
  },
  notes(M) {
    // Every kind and reason the two ways of the code write has a sentence of its own; what nobody knows here is shown as it came.
    const read = (f) => fs.readFileSync(new URL(`../../server/backend/electron/server/machines/${f}.js`, import.meta.url), "utf8");
    const kinds = new Set(["code-out", "code-back"].flatMap((f) => [...read(f).split("\n").filter((l) => !l.startsWith("//")).join("\n").matchAll(/kind: (?:e \? )?"([a-z-]+)"(?: : "([a-z-]+)")?, repo/g)].flatMap((m) => m.slice(1).filter(Boolean))));
    assert.ok(kinds.size > 9, [...kinds].join());
    for (const kind of kinds) if (kind !== "more") assert.ok(M.NOTES[kind], kind);
    const { lines, more } = M.noteLines([{ kind: "left-out", repo: "api", path: "a", reason: "special" }, { kind: "left-out", repo: "", path: "b", reason: "secret" }, { kind: "missing", repo: "" }, { kind: "strange", repo: "x" }, { kind: "more" }], "Desk", (k, p) => (p ? k.replace("{name}", p.name) : k));
    assert.equal(lines.map((l) => `${l.text}: ${l.names.join()}`).join(" | "), "No ordinary file: api/a | Looks like a secret: b | A repository Desk does not have any more: . | strange: x");
    assert.equal(more, true);
    assert.equal(M.noteLines(undefined, "Desk", t).lines.length, 0);
    const ends = (days, more) => M.signInEnds({ signedIn: true, endsAt: days === null ? null : 1e12 + days * 86_400_000, ...more }, 1e12);
    assert.equal([ends(8), ends(6), ends(null), ends(1, { signedIn: false })].join(), ",soon,,");
  },
  refusals(M) {
    // Only a machine, a phone or the app itself meets these.
    const elsewhere = ["SIGNATURE", "PAGE", "PAIRING_UNKNOWN", "NO_PACKAGE", "KEY_USED", "STOP_OTHER", "GRANT_OTHER"];
    assert.equal(Object.keys(M.REFUSALS).sort().join(), Object.keys(contract.CODES).filter((c) => !elsewhere.includes(c)).sort().join());
    assert.match(M.REFUSALS.FULL, new RegExp(`\\b${contract.LIMITS.machines} machines`));
    assert.equal(M.refusalText({ code: "NAME", message: "raw" }, (k) => `de(${k})`), "de(Another machine has this name already.)");
    assert.equal(M.refusalText(Object.assign(new Error("Die Platte ist voll."), { code: "MACHINE_BUSY" }), t), "Die Platte ist voll.", "the server of the person speaks for itself");
  },
  code(M) {
    assert.equal(M.typedCode(" abcd-efgh "), "ABCDEFGH");
    assert.equal(M.typedCode("ABCD EFG"), null);
    assert.equal(M.typedCode("ABCD EFG0"), null, "a letter the gateway never writes");
    assert.equal(M.CODE_LETTERS, contract.CODE_LETTERS);
    assert.equal(M.CODE_LENGTH, contract.CODE_LENGTH);
  },
  place(M) {
    assert.equal(M.machineCopyId("machine-c1"), "c1");
    for (const no of [null, undefined, "", "machine-", "copy-machine-1", "main"]) assert.equal(M.machineCopyId(no), null, String(no));
    assert.equal(M.chatOfMachineBase(M.machineBase("ch1")), "ch1");
    for (const no of ["/api/projects/p1", "/api/chats/ch1", "/api/chats/ch1/code/files", "/api/chats/a/b/code"]) assert.equal(M.chatOfMachineBase(no), null, no);
  },
  first(M) {
    const s = (id, copies, there) => ({ id, name: id, copies, there, bytes: 1 });
    const services = [s("db", "dump", false), s("cache", "none", false), s("old", "dump", true)];
    const ways = M.dataFirst(services);
    assert.equal(JSON.stringify(ways), JSON.stringify({ db: "copy", cache: "empty", old: "keep" }));
    assert.equal(JSON.stringify(M.dataChoices(services, ways)), JSON.stringify([{ id: "db", way: "copy" }, { id: "cache", way: "empty" }]));
    assert.equal(JSON.stringify(M.dataChoices(services, { old: "copy" })), JSON.stringify([{ id: "old", way: "copy", replace: true }]));
  },
};
const BROKEN = [
  ["chosen", 'm.stopped || own?.state === "stopped" ? "stopped" : ', ""],
  ["chosen", 'allowed === "unconfirmed" ? "unconfirmed" : ', ""],
  ["chosen", 'm.connected ? "ready" : "away"', '"ready"'],
  ["chosen", 'g.kind === "workspace" ? g.ref === workspaceId : projectId', 'g.kind === "workspace" ? true : projectId'],
  ["words", "isDefault: m.isDefault, phone: Boolean(own?.approvers.some((a) => a.known))", "isDefault: m.isDefault, phone: Boolean(own?.approvers.length)"],
  ["words", 'r.approved ? t("Approved.', 'false ? t("Approved.'],
  ["tree", 'g.confirmed ? "on"', '"on" ? "on"'],
  ["tree", 'const covered = state !== "off" && mine !== "on";', "const covered = false;"],
  ["tree", "!(g.kind === wish.kind && g.ref === wish.ref)", "g.ref !== wish.ref"],
  ["tree", "c.machineId === machineId && ", ""],
  ["tree", "covered(c, now) && ", ""],
  ["tree", 'allowedBy(list, c) === "yes"', 'allowedBy(list, c) !== "no"'],
  ["notice", 'run ? (run.waits ? "waiting" : "running") : ', ""],
  ["notice", 'onServer ? "waiting" : "running", ...base', '"running", ...base'],
  ["notice", 'row.situation === "forbidden" || ', ""],
  ["notice", 'n.approved ? confirmText(n, t) : `${startAgainText(n, t)}.`', "`${startAgainText(n, t)}.`"],
  ["copies", "!connected || step?.waits", "false"],
  ["copies", "(c.dirty ?? !c.fetchedAt)", "!c.fetchedAt"],
  ["cli", '!cli.version ? { what: "load"', 'false ? { what: "load"'],
  ["cli", "cli.signedIn === false", "!cli.signedIn"],
  ["refusals", '  NAME: "Another machine has this name already.",\n', ""],
  ["refusals", "known ? t(known) : ", ""],
  ["notes", '  "gone": "A repository that is no longer in the project here",\n', ""],
  ["notes", "NOTES[own] ? own : n.kind", "n.kind"],
  ["notes", "at - now < 7", "at - now < 0"],
  ["copies", '.sort((a, b) => b.createdAt - a.createdAt)[0];\n  return last', '[0];\n  return last'],
  ["copies", "if (machineCopyId(instance) !== null) return null;", ""],
  ["copies", "b.open || b.commits > 0", "true"],
  ["code", "[...code].every((c) => CODE_LETTERS.includes(c))", "true"],
  ["place", "v.startsWith(PREFIX) && ", ""],
  ["first", 's.there ? "keep" : ', ""],
  ["first", "...(s.there ? { replace: true } : {})", ""],
];

test("machines: what may be chosen, what a permission waits for, what stands at a chat, what is typed and sent", async (tt) => {
  const M = await load();
  for (const [name, check] of Object.entries(CHECKS)) await tt.test(name, () => check(M));
});

test("machines: every sabotage is noticed by its check", async () => {
  for (const [name, old, fresh] of BROKEN) {
    const M = await load([old, fresh]);
    assert.throws(() => CHECKS[name](M), undefined, `unnoticed (${name}): ${old}`);
  }
});

test("machines: the fields and the greatest numbers are those of the contract", () => {
  const source = fs.readFileSync(path.join(web, "src/lib/api/machines.ts"), "utf8");
  const sorted = (list) => [...list].sort().join();
  const [one] = machinesWorld({ own: [ownMachine({ grants: [grant("project", "p1", "front")], approvers: [phone] })] }).own;
  assert.equal(sorted(Object.keys(one)), sorted(contract.MACHINE_FIELDS), "the world of the tests answers like the gateway");
  assert.equal(sorted(Object.keys(one.grants[0])), sorted(contract.GRANT_FIELDS));
  assert.equal(sorted(Object.keys(one.approvers[0])), sorted(contract.APPROVER_FIELDS));
  const type = /export type OwnMachine = \{([\s\S]*?)\n\};/.exec(source)[1].replace(/\{[^}]*\}/g, "");
  assert.equal(sorted([...type.matchAll(/(\w+):/g)].map((m) => m[1])), sorted(contract.MACHINE_FIELDS));
  assert.match(source, new RegExp(`MAX_CHATS = ${contract.LIMITS.maxChats};`));
});

test("machines: no text names a make of computer or of system", () => {
  const folder = path.join(web, "src/components/machines");
  const files = [...fs.readdirSync(folder).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(folder, f)), path.join(web, "src/components/settings/MachinesSettings.tsx"), path.join(web, "src/lib/machines.ts")];
  const keys = files.flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")/g)].map((m) => m[1]));
  assert.ok(keys.length > 80, `${keys.length} texts read`);
  const german = inGerman();
  const texts = keys.flatMap((k) => [k, german.get(k) ?? ""]);
  assert.equal(texts.filter((x) => /\b(Macs?|MacBook|macOS|Windows|Linux|Finder|Keychain)\b/.test(x)).join("\n"), "");
});

test("machines: every refusal of the gateway is translated", async () => {
  const { REFUSALS } = await load(), german = inGerman();
  assert.equal(Object.values(REFUSALS).filter((text) => !german.has(JSON.stringify(text))).join("\n"), "");
});
