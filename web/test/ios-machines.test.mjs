// The connected machines on the iPhone say what the web says. mobile/CbaseMobile/Models/{MachineModels,MachineRules}.swift, COMPILED and run on the
// same cases as web/src/lib/machines.ts: the web is the reference, web/test/machines.test.mjs holds what it says.
//
//   (rules)     every rule gives the same answer in both, word for word: what may be chosen, permissions as a tree, the chats that lose theirs, the
//               line at a chat, a waiting turn, copies and notes, codes, data, sign-ins, files with secrets, refusals
//   (fields)    what the app reads is what the contract of the gateway names (server/gateway/machine-contract.js), and its numbers are those
//   (refusals)  every refusal of the gateway that the web translates is translated here, and those of a phone besides
//   (words)     the German of Kit/LocDEMachines.swift is the web's, word for word; no text names a make of computer
//
// SABOTAGES stand in `EDITS`: each is built into a copy of the rules and has to be noticed, on every run.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-machines.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import * as contract from "../../server/gateway/machine-contract.js";
import { bundle } from "./fixtures/component-bench.mjs";
import { CHECKS as MEASURED, copyOf, grant, ownMachine } from "./fixtures/machines-world.mjs";
import { APP, read, replaced, runSwift, SHIMS } from "./lib/swift-run.mjs";

const RULES = read("Models", "MachineRules.swift");
const SOURCES = {
  "Shims.swift": `${SHIMS.replace(/func L\(.*\n/, "")}func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { p.reduce(s.components(separatedBy: "##")[0]) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value.description) } }\nstruct Chat: Decodable { let id: String }\n`,
  "JSONValue.swift": read("Models", "JSONValue.swift"), "DecodeHelpers.swift": read("Models", "DecodeHelpers.swift"), "MachineModels.swift": read("Models", "MachineModels.swift"),
};
const t = (key, p = {}) => key.replace(/##.*$/, "").replace(/\{(\w+)\}/g, (_, k) => p[k]);

// ── The cases, in the form the servers send ──────────────────────────────────────────────────────────────────────────────────
const place = (more = {}) => ({ id: "m1", name: "Workbench", platform: { os: "darwin", arch: "arm64", name: "macOS 27.0" }, can: ["terminal"], connected: true, lastSeenAt: 1000, stopped: false, setup: null, allowed: "yes", slots: { used: 1, max: 2 }, checks: MEASURED, isDefault: false, ...more });
const CHAT = { workspaceId: "w1", projectId: "p1" }, NO_PROJECT = { workspaceId: "w1", projectId: null };
const phone = (known) => ({ id: "a1", name: "iPhone", known, createdAt: 1 });
const wish = (kind, ref, name, more) => grant(kind, ref, name, { confirmed: false, ...more });
const GRANTS = [[], [grant("workspace", "w1", "Shop")], [grant("workspace", "w2", "Lab")], [grant("project", "p1", "front")], [grant("project", "p2", "orders")], [wish("project", "p1", "front")], [wish("project", "p1", "front", { approved: true })],
  [wish("workspace", "w1", "Shop"), grant("project", "p2", "orders")], [grant("project", "p1", "front"), grant("project", "p9", "old")]];
const own = (more) => ownMachine({ lastSeenAt: 500, ...more });
const OWN = [null, ...GRANTS.map((grants) => own({ grants })), own({ grants: GRANTS[6], approvers: [phone(true)] }), own({ grants: GRANTS[5], approvers: [phone(true)] }), own({ grants: GRANTS[5], approvers: [phone(false)] }),
  own({ state: "stopped", stopId: "s", approvers: [phone(true)] }), own({ state: "stopped", stopId: "s", approvers: [phone(true)], startApproved: true }), own({ startApproved: true })];
const PLACES = [place(), place({ connected: false }), place({ allowed: "no", connected: false }), place({ allowed: "unconfirmed" }), place({ allowed: null }), place({ stopped: true, allowed: "no" }), place({ allowed: null, connected: false, isDefault: true })];
const SHOP = [{ id: "w1", name: "Shop", projects: [{ id: "p1", name: "front" }, { id: "p2", name: "orders" }] }, { id: "w2", name: "Lab", projects: [] }];
const branch = (more) => ({ repo: "", branch: "machine/w/a/main", commits: 0, open: false, state: "new", ...more });
const COPIES = [
  copyOf("c1", "m1", { chatId: "a", state: "building", fetchedAt: null, root: "", begins: true }), copyOf("c2", "m1", { chatId: "b", state: "error", error: "no" }), copyOf("c3", "m1", { chatId: "b", createdAt: 3000, home: "machine/w/b", data: ["db", "cache"] }),
  copyOf("c4", "m1", { chatId: "c", state: "error", begins: true, machineId: "", machineName: "Attic", home: null }), copyOf("c5", "m1", { chatId: "d", branches: [branch({ commits: 2 })], chats: [{ id: "x", title: "X" }] }), copyOf("c6", "m1", { chatId: "d", createdAt: 1, branches: [branch({ open: true })] }),
  copyOf("c7", "m1", { chatId: "e", branches: [branch()], projectId: "p2", chats: [{ id: "e", title: "E" }] }), copyOf("c8", "m2", { chatId: "f", chats: [{ id: "f", title: "F" }] }),
  copyOf("c9", "m1", { kind: "folder", chatId: "g", projectId: null, state: "building", chats: [{ id: "g", title: "G" }] }), copyOf("c10", "m1", { dirty: true }), copyOf("c13", "m1", { dirty: true, state: "building" }), copyOf("c11", "m1", { dirty: undefined, fetchedAt: null }), copyOf("c12", "m1", { dirty: undefined }),
];
const KINDS = ["left-out", "left-out secret", "left-out large", "left-out unreadable", "left-out socket", "extra", "extra gone", "extra large", "worktree", "worktree broken", "pointer", "stash", "unfinished", "broken", "missing", "gone", "new-repo", "refused", "unheard-of", "more"];
const NOTES = [
  ...KINDS.map((k) => [{ kind: k.split(" ")[0], repo: "", ...(k.includes(" ") ? { reason: k.split(" ")[1] } : {}) }]), [], null,
  [{ kind: "stash", repo: "api", count: 2 }, { kind: "stash", repo: "", count: 1 }, { kind: "left-out", repo: "api", path: "a/.env", reason: "secret" }, { kind: "left-out", repo: "", path: "b.key", reason: "secret" }, { kind: "new-repo", repo: "tool", file: "tool.bundle" }, { kind: "refused", repo: "x", reason: "too big" }, { kind: "more", repo: "" }],
];
const STEPS = [null, { step: "send" }, { step: "files" }, { step: "build" }, { step: "fetch" }, { step: "read" }, { step: "send", done: 1, total: 3 }, { step: "send", done: 9, total: 3 }, { step: "send", done: 0, total: 0 }, { waits: true, done: 1, total: 2 }];
const RUNS = [null, { reachable: false, waits: false, since: 0 }, { reachable: false, waits: true, since: 7 }];
const service = (id, copies, there, bytes = 5) => ({ id, name: `${id} db`, copies, bytes, there });
const SERVICES = [[service("a", "dump", false), service("b", "dump", true), service("c", "none", false), service("d", "none", true, null)], []];
const NOW = 1_700_000_000_000, DAY = 86_400_000;
const signIn = (more) => ({ version: "1", offered: "1", bytes: 5, signedIn: true, account: null, endsAt: null, ...more });
const ENDS = [signIn(), signIn({ endsAt: NOW + 7 * DAY }), signIn({ endsAt: NOW + 7 * DAY - 1 }), signIn({ endsAt: new Date(NOW - 5).toISOString() }), signIn({ endsAt: NOW, signedIn: false }), signIn({ endsAt: NOW, signedIn: null }), signIn({ endsAt: "2099-01-01T00:00:00Z" })];
const cli = (claude, codex) => ({ cli: { claude, codex } });
const MISSING = [null, {}, cli(signIn(), signIn({ version: null })), cli(signIn({ signedIn: false }), signIn({ signedIn: false })), cli(signIn({ signedIn: null }), undefined)];
const every = (...lists) => lists.reduce((all, list) => all.flatMap((a) => list.map((x) => [...a, x])), [[]]);

const OUTSIDE = [..."abcdef"].map((path) => ({ path, size: 1, secret: true, chosen: false })).concat({ path: "x", size: 1, secret: false, chosen: false });

/** name → [the arguments of each case, what the web says]. What the app says comes from the case of the same name in the driver. */
const CASES = {
  copyId: [["machine-c1", "machine-", " machine-x ", "copy-a", "", null].map((v) => [v]), (M, v) => M.machineCopyId(v)],
  row: [every(PLACES, OWN, [CHAT, NO_PROJECT]), (M, m, o, s) => { const r = M.placeRow(m, o, s); return [r.id, r.name, r.situation, r.approved, r.phone, r.isDefault, M.situationText(r, s, t), M.startAgainText(r, t)]; }],
  tree: [GRANTS.map((g) => [SHOP, g]), (M, w, g) => { const { tree, rest } = M.grantTree(w, g); const say = (n) => [n.kind, n.ref, n.name, n.state, Boolean(n.covered)]; return [tree.map((x) => [say(x), x.projects.map(say)]), rest.map(say)]; }],
  with: [every(GRANTS.map((g) => g.map(({ kind, ref, name }) => ({ kind, ref, name }))), [{ kind: "project", ref: "p1", name: "f".repeat(130) }, { kind: "workspace", ref: "p1", name: "x" }], [true, false]), (M, g, w, on) => M.grantsWith(g, w, on)],
  without: [every([COPIES], ["m1", "m2"], GRANTS, GRANTS.map((g) => g.slice(0, 1).map(({ kind, ref, name }) => ({ kind, ref, name })))), (M, c, id, now, left) => M.chatsWithout(c, id, now, left)],
  holds: [COPIES.map((c) => [c]), (M, c) => M.holdsWork(c)],
  notice: [every([null, ...PLACES], [OWN[0], OWN[3], OWN[5], OWN[7], OWN[10], OWN[11], OWN[13], OWN[14]], RUNS, [true, false], [true, false], [CHAT, NO_PROJECT]), (M, machine, o, run, busy, onServer, scope) => {
    const n = M.noticeAt({ machine, own: o, run, busy, onServer, scope });
    return n && [n.kind, n.name, n.since, n.phone, n.approved, n.ofProject, M.noticeText(n, "10:12", t)];
  }],
  event: [[{ type: "machine_run", chatId: "a", reachable: false, waits: true, since: 7 }, { type: "machine_run", chatId: "a", reachable: false }, { type: "machine_run", chatId: "a", reachable: true, waits: true }, { type: "machine", chatId: "a", reachable: false }, { type: "machine_run", reachable: false }].map((e) => [e]),
    (M, e) => { const r = M.machineRunFrom(e); return r && [r.chatId, r.run && [r.run.waits, r.run.since]]; }],
  waits: [every(["places", "update", "copy", "MACHINE_OFFLINE", ""], [null, { name: "Workbench" }, { name: "Workbench", connected: false }, { name: "Workbench", connected: true, slots: { used: 1, max: 2 } }], ["", "14:20"]), (M, e, m, at) => M.waitText(e, m, at, t)],
  stays: [every([COPIES, []], ["p1", "p2", "p3"]), (M, c, id) => M.staysText(c, id, t)],
  moving: [["a", "b", "c", "d", "g", "zz"].map((id) => [COPIES, id]), (M, c, id) => M.movingAt(c, id)?.id ?? null],
  came: [every([COPIES], ["a", "d", "e"], [null, "copy-x", "machine-c5"]), (M, c, id, i) => M.cameBack(c, id, i)?.id ?? null],
  step: [every(STEPS, [true, false]), (M, s, on) => M.stepText(s, on, t)],
  notes: [NOTES.map((n) => [n]), (M, n) => { const { lines, more } = M.noteLines(n ?? undefined, "Workbench", t); return [lines.map((l) => [l.key, l.text, l.names]), more]; }],
  code: [["abcd efgh", "ABCD-EFGH", "abcdefg", "ABCD EFG0", "ABCDEFGHJ", "\u00c4BCDEFGH", ""].map((x) => [x]), (M, x) => M.typedCode(x)],
  install: [[["https://cbase.example.com"]], (M, o) => M.installLine(o)],
  platform: [[{ name: "Linux 6" }, { os: "linux", arch: "x64" }, { os: "win32" }, {}].map((p) => [p]), (M, p) => M.platformText(p)],
  fresh: [[0, 1000, 5000].map((n) => [[own({ createdAt: 1000 }), own({ id: "m2", createdAt: 2000 })], n]), (M, list, n) => M.newSince(list, n).map((m) => m.id)],
  data: [every(SERVICES, [null, { a: "empty", b: "copy", c: "empty", d: "empty" }]), (M, s, ways) => [M.dataFirst(s), M.dataChoices(s, ways ?? M.dataFirst(s))]],
  rule: [every(["Bash(npm test:*)", "Bash(npm test:*) @machine:m1", "WebFetch @machine:m9", "Read(a @machine:x) @machine:m1", "Read(a @machine:x)", "Read @machine:"], [null, [], [own({ name: "Laptop" })]], [null, [], [place()]]),
    (M, r, o, h) => { const { call, where } = M.permissionRule(r, o, h, t); return [call, where]; }],
  asks: [["desktop", "documents", "downloads", "local-network", "camera"].map((x) => [x]), (M, x) => M.permissionText(x, t)],
  guarded: [every([null, { permissions: [] }, { permissions: [{ id: "documents", state: "unasked" }, { id: "desktop", state: "ok" }, { id: "downloads", state: "denied" }, { id: "local-network", state: "unasked" }] }],
    ["", "~", "/", "/Users/ada", "/Users/ada/Documents", " /Users/ada/Documents/ ", "~/Documents/code", "/Users//Documents", "/Users/ada/Documents2", "/Users/ada/code/Documents", "/home/ada/Documents", "/Users/ada/Desktop/x", "/Users/ada/Downloads", "/Users/ada/documents"]), (M, c, p) => M.mayBeAsked(c, p)],
  ends: [ENDS.map((s) => [s]), (M, s) => M.signInEnds(s, NOW) === "soon"],
  missing: [every(MISSING, ["claude", "codex", "openrouter"]), (M, c, p) => { const m = M.cliMissing(c, p); return [M.worksOnServer(p), m && [m.what, M.missingText(m, t), M.missingWay(m, "Workbench", t)]]; }],
  secrets: [every([OUTSIDE], [[], ["a"], ["a", "b", "c", "d"], ["a", "b", "c", "d", "e", "f"], ["x", "f"]]), (M, files, chosen) => M.secretsText(files, chosen, t)],
  refusal: [[...Object.keys(contract.CODES), "UNKNOWN_HERE"].map((c) => [c]), (M, c) => M.refusalText({ code: c, message: "as it was sent" }, t)],
};
/** Refusals only a phone meets: the web has no sentence for them. */
const OF_A_PHONE = ["SIGNATURE", "STOP_OTHER", "GRANT_OTHER"];

const driver = `
typealias R = MachineRules
let cases = try JSONDecoder().decode([String: [[JSONValue]]].self, from: Data(base64Encoded: "GIVEN")!)
func read<T: Decodable>(_ v: JSONValue, _ type: T.Type = T.self) throws -> T { try JSONDecoder().decode(T.self, from: JSONEncoder().encode(v)) }
struct ScopeGiven: Decodable { let workspaceId: String; let projectId: String?; var scope: R.Scope { .init(workspaceId: workspaceId, projectId: projectId) } }
struct PlaceGiven: Decodable { let id, name: String; let projects: [PlaceGiven]?; var place: R.Place { .init(id: id, name: name, projects: (projects ?? []).map(\\.place)) } }
struct WaitedFor: Decodable { let name: String; let connected: Bool?; let slots: PlaceMachine.Slots? }
struct RunGiven: Decodable { let waits: Bool; let since: Double }
func or(_ v: Any?) -> Any { v ?? NSNull() }
func node(_ n: R.GrantNode) -> [Any] { [n.wish.kind, n.wish.ref, n.wish.name, n.state.rawValue, n.covered] }
func json<T: Encodable>(_ v: T) throws -> Any { try JSONSerialization.jsonObject(with: JSONEncoder().encode(v), options: .fragmentsAllowed) }
func say(_ name: String, _ a: [JSONValue]) throws -> Any {
  switch name {
  case "copyId": return or(R.copyId(a[0].stringValue))
  case "row":
    let s = try read(a[2], ScopeGiven.self).scope, r = R.placeRow(try read(a[0]), try read(a[1]), s)
    return [r.id, r.name, r.situation.rawValue, r.approved, r.phone, r.isDefault, R.situationText(r, projectId: s.projectId), R.startAgainText(name: r.name, phone: r.phone)] as [Any]
  case "tree":
    let (tree, rest) = R.grantTree(try read(a[0], [PlaceGiven].self).map(\\.place), try read(a[1]))
    return [tree.map { [node($0.node), $0.projects.map(node)] as [Any] }, rest.map(node)] as [Any]
  case "with": return try json(R.grants(try read(a[0]), with: try read(a[1]), on: try read(a[2])))
  case "without": return R.chatsWithout(try read(a[0]), machineId: try read(a[1]), now: try read(a[2]), left: try read(a[3])).map { ["id": $0.id, "title": $0.title] }
  case "holds": return R.holdsWork(try read(a[0]))
  case "notice":
    let run = try read(a[2], RunGiven?.self).map { R.Run(waits: $0.waits, since: $0.since) }
    guard let n = R.notice(machine: try read(a[0]), own: try read(a[1]), run: run, busy: try read(a[3]), onServer: try read(a[4]), scope: try read(a[5], ScopeGiven.self).scope) else { return NSNull() }
    return [n.kind.rawValue, n.name, n.since, n.phone, n.approved, n.ofProject, R.noticeText(n, when: "10:12")] as [Any]
  case "event": return or(R.run(from: a[0]).map { [$0.chatId, or($0.run.map { [$0.waits, $0.since] as [Any] })] as [Any] })
  case "waits": return R.waitText(try read(a[0]), try read(a[1], WaitedFor?.self).map { .init(name: $0.name, connected: $0.connected ?? true, slots: $0.slots) }, goesAt: a[2].stringValue ?? "")
  case "stays": return R.staysText(try read(a[0]), projectId: try read(a[1]))
  case "moving": return or(R.moving(try read(a[0]), chatId: try read(a[1]))?.id)
  case "came": return or(R.cameBack(try read(a[0]), chatId: try read(a[1]), instance: a[2].stringValue)?.id)
  case "step": return R.stepText(try read(a[0]), connected: try read(a[1]))
  case "notes": let (lines, more) = R.noteLines(try read(a[0]), name: "Workbench"); return [lines.map { [$0.key, $0.text, $0.names] as [Any] }, more] as [Any]
  case "code": return or(R.typedCode(try read(a[0])))
  case "install": return R.installLine(try read(a[0]))
  case "platform": return R.platformText(try read(a[0]))
  case "fresh": return R.new(try read(a[0]), since: try read(a[1])).map(\\.id)
  case "data":
    let s = try read(a[0], [MachineDataService].self), first = R.dataFirst(s), ways = try read(a[1], [String: String]?.self)?.compactMapValues(R.DataWay.init(rawValue:)) ?? first
    return [first.mapValues(\\.rawValue), try json(R.dataChoices(s, ways))] as [Any]
  case "rule": let r = R.permissionRule(try read(a[0]), own: try read(a[1]), here: try read(a[2])); return [r.call, r.place]
  case "asks": return R.permissionText(try read(a[0]))
  case "guarded": return R.mayBeAsked(try read(a[0], MachineChecks?.self), try read(a[1], String.self))
  case "ends": return R.signInEnds(try read(a[0]), now: Date(timeIntervalSince1970: ${NOW / 1000}))
  case "missing": let p = try read(a[1], String.self); return [R.worksOnServer(p), or(R.missing(try read(a[0]), provider: p).map { [$0.what.rawValue, $0.text, $0.way("Workbench")] })] as [Any]
  case "secrets": return R.secretsText(try read(a[0]), chosen: Set(try read(a[1], [String].self)))
  case "refusal": return R.refusalText(code: try read(a[0]), message: "as it was sent")
  default: return "no such case"
  }
}
var out: [String: Any] = [:]
for (name, list) in cases { out[name] = try list.map { try say(name, $0) } }
let formats = ["en_US", "de_DE"].flatMap { l in [0, 1_700_000_000_000, 1_699_000_000_000, 1_600_000_000_000].map { R.momentText($0, now: Date(timeIntervalSince1970: 1_700_000_100), locale: Locale(identifier: l)) } }
out["moments"] = formats
out["numbers"] = [R.codeLength, R.maxChats]
out["letters"] = R.codeLetters
print(String(data: try JSONSerialization.data(withJSONObject: out, options: .fragmentsAllowed), encoding: .utf8)!)
`;
const given = Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(CASES).map(([name, [cases]]) => [name, cases])))).toString("base64");
const run = (rules) => runSwift({ ...SOURCES, "MachineRules.swift": rules }, driver.replace("GIVEN", () => given));
const web = (async () => {
  const { outfile, dir } = await bundle('export * from "@/lib/machines";');
  try { const M = createRequire(import.meta.url)(outfile); return { M, said: Object.fromEntries(Object.entries(CASES).map(([name, [cases, say]]) => [name, JSON.parse(JSON.stringify(cases.map((c) => say(M, ...c) ?? null)))])) }; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})();
const differs = (app, said, name) => {
  const i = said[name].findIndex((x, n) => !(name === "refusal" && OF_A_PHONE.includes(CASES.refusal[0][n][0])) && JSON.stringify(sorted(x)) !== JSON.stringify(sorted(app[name][n])));
  return i < 0 ? "" : `${name} ${JSON.stringify(CASES[name][0][i]).slice(0, 600)}\n  web ${JSON.stringify(said[name][i])}\n  app ${JSON.stringify(app[name][i])}`;
};
/** Objects without the order of their fields. */
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);

const app = run(RULES);
test("iPhone, machines: every rule answers as the web's", async (tt) => {
  const { said } = await web;
  for (const name of Object.keys(CASES)) await tt.test(name, () => assert.equal(differs(app, said, name), ""));
});

/** [the case that has to notice, what stands there, what stands there instead] */
const EDITS = [
  ["rule", 'here == nil ? L("Only on a connected machine") : L("Only on a machine that was removed")', 'L("Only on a machine that was removed")'],
  ["rule", "own?.first { $0.id == id }?.name ?? ", ""],
  ["rule", ', options: .backwards) else', ") else"],
  ["copyId", " && v.count > prefix.count", ""],
  ["row", 'm.stopped || own?.stopped == true ? .stopped\n            : may == "no" ? .forbidden', 'may == "no" ? .forbidden : m.stopped || own?.stopped == true ? .stopped'],
  ["row", '?? "yes"\n', '?? "no"\n'],
  ["row", "fitting.contains { $0.confirmed }", "!fitting.isEmpty"],
  ["row", "scope.projectId != nil && $0.ref == scope.projectId", "$0.ref == scope.projectId || $0.kind != \"\""],
  ["tree", "whole != .off && mine != .on", "whole != .off"],
  ["with", "$0.kind == wish.kind && $0.ref == wish.ref", "$0.ref == wish.ref"],
  ["with", ".prefix(120)", ".prefix(130)"],
  ["without", "covered($0, now) && !covered($0, stays)", "!covered($0, stays)"],
  ["holds", '&& c.state == "ready" && (c.dirty', "&& (c.dirty"],
  ["notice", "if machine.connected && run == nil { return nil }", "if machine.connected { return nil }"],
  ["notice", "run.map(\\.waits) ?? onServer", "onServer"],
  ["event", '== false else { return (chatId, nil) }', "!= nil else { return (chatId, nil) }"],
  ["waits", 'evidence == "places"', 'evidence == "place"'],
  ["waits", 'if evidence == "copy", m.connected {', 'if evidence == "copy" {'],
  ["stays", ' && $0.state != "error" }.map { c in', " }.map { c in"],
  ["stays", 'c.root.isEmpty ? L("a copy that is not finished") : c.root', "c.root"],
  ["moving", " && !c.chats.contains { $0.id == chatId } }.max { $0.createdAt < $1.createdAt }", " }.max { $0.createdAt > $1.createdAt }"],
  ["came", "guard copyId(instance) == nil else { return nil }", ""],
  ["step", "if !connected || step?.waits == true", "if step?.waits == true"],
  ["notes", 'where n.kind != "more"', ""],
  ["code", " && code.allSatisfy(codeLetters.contains)", ""],
  ["fresh", "$0.createdAt > looked", "$0.createdAt >= looked"],
  ["data", "replace: s.there ? true : nil", "replace: nil"],
  ["data", '$0.there ? .keep : ', ""],
  ["ends", "guard s.signedIn == true, ", "guard "],
  ["guarded", ' && $0.state == "unasked"', ""],
  ["guarded", " && !parts[2].isEmpty", ""],
  ["missing", 'if (cli.version ?? "").isEmpty { return Missing(what: .load, name: program) }', ""],
  ["secrets", "$0.secret == true && chosen.contains", "chosen.contains"],
  ["secrets", "paths.count - named", "paths.count"],
  ["refusal", 'case "NAME": L("Another machine has this name already.")', ""],
];
test("iPhone, machines: every sabotage is noticed by its case", async () => {
  const { said } = await web;
  const unnoticed = EDITS.filter(([name, old, fresh]) => differs(run(replaced(RULES, [old, fresh])), said, name) === "");
  assert.deepEqual(unnoticed.map(([name, old]) => `${name}: ${old}`), []);
});

test("iPhone, machines: a moment is the time today, else its day", () => {
  const [zero, today, month, year, , german] = app.moments;
  assert.equal(zero, "?");
  assert.match(today, /^\d\d?:\d\d\s?[AP]M$/);
  assert.match(month, /Nov 3/);
  assert.match(year, /2020/);
  assert.match(german, /^\d\d:\d\d$/);
});

test("iPhone, machines: fields, letters and numbers are those of the contract", () => {
  const models = read("Models", "MachineModels.swift");
  const fields = (name) => [...new RegExp(`struct ${name}: [^{]*\\{\\n([\\s\\S]*?)\\n\\}`).exec(models)[1].matchAll(/^ {4}(?:let|var) (\w+): [^{\n]*$/gm)].map((m) => m[1]).sort().join();
  assert.equal(fields("OwnMachine"), [...contract.MACHINE_FIELDS].sort().join());
  assert.equal(fields("MachineGrant"), [...contract.GRANT_FIELDS].sort().join());
  assert.equal(fields("MachineApprover"), [...contract.APPROVER_FIELDS].sort().join());
  assert.deepEqual(app.numbers, [contract.CODE_LENGTH, contract.LIMITS.maxChats]);
  assert.equal(app.letters, contract.CODE_LETTERS);
});

test("iPhone, machines: the refusals of the gateway are translated, also those only a phone meets", async () => {
  const { M } = await web;
  const answered = Object.fromEntries(CASES.refusal[0].map(([c], i) => [c, app.refusal[i]]));
  assert.deepEqual([...Object.keys(M.REFUSALS), ...OF_A_PHONE].filter((c) => answered[c] === "as it was sent"), []);
  assert.deepEqual(OF_A_PHONE.filter((c) => !(c in contract.CODES)), []);
});

test("iPhone, machines: the German is the web's, and no text names a make of computer", () => {
  const entries = (text) => new Map([...text.matchAll(/^\s*("(?:[^"\\]|\\.)*"):\s*("(?:[^"\\]|\\.)*"),/gm)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]));
  const german = entries(fs.readFileSync(path.join(APP, "..", "..", "web", "src", "lib", "i18n-de.ts"), "utf8")), table = entries(read("Kit", "LocDEMachines.swift"));
  assert.ok(table.size > 150, `${table.size} texts read`);
  assert.deepEqual([...table].filter(([k, v]) => german.has(k) && german.get(k) !== v), []);
  // What only the phone says: scanning, its key, its own yes. A word the web has under another name would stand here.
  const mine = [...table.keys()].filter((k) => !german.has(k));
  assert.ok(mine.length < 40, `${mine.length} texts the web does not know:\n${mine.join("\n")}`);
  assert.deepEqual([...table].flat().filter((x) => /\b(Macs?|MacBook|macOS|Windows|Linux|Finder|Keychain|Schl\u00fcsselbund)\b/.test(x)), []);
});
