// A change whose failure nobody sees: a tap without an answer, a switch that shows what the server never took. Each client has ONE way to
// send a change from a click and to say its failure where it was offered: web `told(work, say)` (src/lib/told.ts), iOS `Told` with
// `ToldLine` (mobile/CbaseMobile/Kit/Told.swift). Here every write of both clients is found and followed to whoever hears its failure
// (lib/silent-writes-web.mjs through the TypeScript checker, lib/silent-writes-swift.mjs by source).
//
// What stays silent on purpose is listed with its reason. A new entry needs one: "nobody is there any more to be told", "it is sent again
// by itself", "it only reads". An entry that no longer applies is red.
//
// Run:  node --test web/test/silent-writes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { silentWrites } from "./lib/silent-writes-web.mjs";
import { silentSwiftWrites, swiftSources, untoldTolds } from "./lib/silent-writes-swift.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ios = path.resolve(web, "..", "mobile", "CbaseMobile");

const WEB_ON_PURPOSE = {
  "components/CodePane.tsx:CodePane": "only reads (who wrote a line is asked for by POST)",
  "components/code/git-gutter.ts:useGitBase": "only reads (the diff is asked for by POST)",
  "components/codemap/codemapData.ts:flush": "what did not arrive goes back to pending and is sent again with the next change",
  "lib/api/lsp.ts:post": "questions to the language server and the buffers it answers from; no file is changed",
  "components/terminal-input.tsx:endTerminalBehind": "the terminal's surface is gone, there is no place left to say it",
  "components/settings/ProviderSettings.tsx:leave": "the page is gone in the middle of a sign-in; the account created for it stands in the list and can be removed there",
  "lib/language-report.ts:report": "the language of the app that is used: nobody chose anything, the next time it is used it is sent again",
  "lib/gateway.tsx:startEnvironment": "every request of the app goes to that environment and says itself what is wrong with it",
  "lib/tts.ts:toggleSpeak": "changes nothing; without the server's voice the system's reads",
  "components/vault/FreshSheet.tsx:go": "the refusal that led there is said; a password that could not be taken back stands among the suggested ones, with a button for it",
  "lib/vault/offer.ts:keep": "the password is in the login by then; one that is still suggested, too, stands in that list",
  "lib/vault/vault.ts:replacePassword": "the refusal that led there is thrown on; what was set aside for it goes by itself after a while",
};
const IOS_ON_PURPOSE = {
  "Chat/SpeechService.swift:toggle": "changes nothing; without the server's voice the system's reads",
  "Code/GitPane.swift:showDiff": "only reads (the diff is asked for by POST)",
  "Models/BrowserLogins.swift:sheetClosed": "the sheet is gone and nothing was sent; a request nobody answers runs out by itself",
  "Models/LoginStore.swift:send": "no answer: the card says that nobody knows whether it arrived, and the gateway is asked (ios-login-gateway.test.mjs (4))",
  "Models/ProviderAccounts.swift:leave": "as on the web: the page is gone in the middle of a sign-in, the account stands in the list and can be removed there",
  "Models/SessionStore.swift:holds": "only asks, after a password change without a clear answer; what cannot be found out is said (ios-vault-password.test.mjs (3))",
  "Models/SessionStore.swift:deleteAccount": "the deletion right after it takes the server's row of this device along",
  "Models/SessionStore.swift:registerPushToken": "nobody chose anything, every start registers again",
  "Models/SessionStore.swift:reportLanguage": "nobody chose anything, every start and every return to the app reports it again",
  "Models/VaultStore.swift:keep": "the date a device was last used, for the list of devices; opening the vault does not hang on it",
  "Settings/ProviderSettings.swift:leave": "the sign-in is over or its page is leaving, there is nothing left to do about it",
};

// An entry names where the failure is lost, or the function that sends (then for everybody who calls it).
const allowedBy = (f, allowed) => [f.at, f.write?.replace(/:\d+$/, "")].find((k) => k in allowed);
const places = (found, allowed = {}) => [...new Set(found.map((f) => allowedBy(f, allowed) ?? f.at))].sort();
const shown = (found, allowed) => found.filter((f) => !allowedBy(f, allowed)).map((f) => `${f.at}:${f.line}: ${f.why}${f.write ? ` (the write: ${f.write})` : ""}`);

// ── The rules on small samples: heard, and not heard ──
const SAMPLE = path.join(web, "src", "silent-writes-sample.tsx");
const SAMPLE_TEXT = `
import { useState } from "react";
import { api } from "@/lib/api";
import { told } from "@/lib/told";
const put = (b: string) => api("/api/x", { method: "PUT", body: b });
const call = (u: string, init?: RequestInit) => api(u, init);
const REMOVE = { method: "DELETE" };
async function twice() { await put("a"); await put("b"); }
function Child({ onSave }: { onSave: () => Promise<unknown> }) { return <button onClick={() => void onSave()}>x</button>; }
function Careful({ onSave }: { onSave: () => Promise<unknown> }) {
  const [e, setE] = useState("");
  return <button onClick={async () => { try { await onSave(); } catch (x) { setE(String(x)); } }}>{e}</button>;
}
export function heardTold() { const [, setE] = useState(""); return <button onClick={told(twice, setE)} />; }
export function heardCatch() { const [e, setE] = useState(""); return <button onClick={() => { put("a").catch((x) => setE(String(x))); }}>{e}</button>; }
export function heardByTheChild() { return <Careful onSave={async () => { await twice(); }} />; }
export function silentClick() { return <button onClick={async () => { await twice(); }} />; }
export function silentReference() { return <button onClick={twice} />; }
export function silentCatch() { return <button onClick={() => { put("a").catch(() => {}); }} />; }
export function silentConsole() { return <button onClick={() => { put("a").catch(console.error); }} />; }
export function silentTry() { return <button onClick={async () => { try { await twice(); } catch { /* */ } }} />; }
export function silentFinally() { const [, setB] = useState(false); const go = async () => { try { await twice(); } finally { setB(false); } }; return <button onClick={go} />; }
export function silentTold() { return <button onClick={told(twice, () => {})} />; }
export async function silentAnswer() { try { await fetch("/api/x", { method: "DELETE" }); } catch (e) { alert(e); } }
export function silentWrapper() { return <button onClick={() => { call("/api/x", { method: "PUT" }).catch(() => {}); }} />; }
export function silentConstant() { return <button onClick={() => { api("/api/x", REMOVE).catch(() => {}); }} />; }
export function silentThen() { const [, set] = useState(0); return <button onClick={() => { fetch("/api/x", REMOVE).then(() => set(1)).catch((e) => alert(e)); }} />; }
export function silentAbort() { return <button onClick={async () => { try { await twice(); } catch (e) { if ((e as Error).name === "AbortError") return; } }} />; }
export function heardSwitch() { const [, setFailed] = useState(false); return <button onClick={async () => { try { await twice(); } catch { setFailed(true); } }} />; }
export function heardHelper() { const say = (x: string) => alert(x); return <button onClick={async () => { try { await twice(); } catch { say("no"); } }} />; }
export function heardAnswer() { return <button onClick={() => { fetch("/api/x", REMOVE).then((r) => { if (!r.ok) throw new Error("x"); }).catch((e) => alert(e)); }} />; }
export function readsToo() { void call("/api/x", { method: "GET" }); }
export function viaChild() { return <Child onSave={async () => { await twice(); }} />; }
export function reads() { void api("/api/x"); }
`;
const SAMPLE_SILENT = ["Child", "silentAbort", "silentAnswer", "silentCatch", "silentClick", "silentConsole", "silentConstant", "silentFinally", "silentReference", "silentThen", "silentTold", "silentTry", "silentWrapper"];
// Real places put back to how they were: found again, under their name.
const file = (rel) => path.join(web, "src", rel);
const back = (rel, old, fresh) => { const t = fs.readFileSync(file(rel), "utf8"); assert.equal(t.split(old).length, 2, `anchor not exactly once in ${rel}: ${old}`); return { [file(rel)]: t.replace(old, () => fresh) }; };
const WEB_BACK = () => ({
  ...back("components/NotificationBell.tsx", `if (await told(() => api("/api/services/events", { method: "DELETE" }), setError)()) setEvents([]);`,
    `try { await fetch(API_BASE + "/api/services/events", { method: "DELETE" }); } catch { /* ignore */ }\n    setEvents([]);`),
  ...back("components/ProjectServicesPane.tsx", "if (await told(() => api(`/api/projects/${projectId}/services/scan`, { method: \"POST\" }), setActionError)()) await load();",
    "await api(`/api/projects/${projectId}/services/scan`, { method: \"POST\" });\n    await load();"),
  // Through a wrapper from a prop, not `api` itself.
  ...back("components/code/explorer/useExplorer.ts", "await calls(`/files/rename`, { method: \"POST\", body: JSON.stringify({ from, to }) });",
    "await calls(`/files/rename`, { method: \"POST\", body: JSON.stringify({ from, to }) }).catch(() => {});"),
});

const real = silentWrites(web);
const broken = silentWrites(web, { [SAMPLE]: SAMPLE_TEXT, ...WEB_BACK() });

test("web: every change says its failure, or stands in the list with a reason", () => {
  assert.ok(real.writes > 200, `only ${real.writes} writes found: the search is broken`);
  assert.deepEqual(shown(real.found, WEB_ON_PURPOSE), []);
  assert.deepEqual(Object.keys(WEB_ON_PURPOSE).filter((k) => !places(real.found, WEB_ON_PURPOSE).includes(k)), [], "these no longer need an exception");
});
test("web, counter-test: each silent shape is found, the heard ones are not", () => {
  const sample = places(broken.found).filter((p) => p.startsWith("silent-writes-sample.tsx:")).map((p) => p.split(":")[1]);
  assert.deepEqual(sample, SAMPLE_SILENT);
});
test("web, counter-test: a silent change put back into the app is found", () => {
  const extra = places(broken.found, WEB_ON_PURPOSE).filter((p) => !p.startsWith("silent-writes-sample.tsx:") && !(p in WEB_ON_PURPOSE));
  assert.deepEqual(extra, ["components/NotificationBell.tsx:clearAll", "components/ProjectServicesPane.tsx:ProjectServicesPane", "components/code/explorer/useExplorer.ts:nameText"]);
});

test("web: a sign-out of a provider that failed inside a good answer (200 with `ok: false`) is said", () =>
  assert.match(fs.readFileSync(file("components/settings/ProviderSettings.tsx"), "utf8"), /async function signOut\([\s\S]{0,700}if \(r\.ok === false\) throw new Error\(r\.output \|\| t\([\s\S]*async function logoutNative\([\s\S]{0,120}signOut\(id\)\.catch\(\(e\) => \{ failed = [\s\S]{0,120}setError\(failed\)/));

const swift = swiftSources(ios);
test("iOS: every change says its failure, or stands in the list with a reason", () => {
  const found = silentSwiftWrites(swift);
  assert.deepEqual(shown(found, IOS_ON_PURPOSE), []);
  assert.deepEqual(Object.keys(IOS_ON_PURPOSE).filter((k) => !places(found).includes(k)), [], "these no longer need an exception");
});
test("iOS, counter-test: each silent shape is found, the heard ones are not", () => {
  const found = silentSwiftWrites({ "Sample.swift": `
func save(_ x: Int) async throws { _ = try await client.send("/api/x \\(x)", method: .put) }
func saveAll() async throws { for i in 0..<3 { try await save(i) } }
func heardTold() { Task { await told.send { try await saveAll() } } }
func heardCatch() async { do { try await saveAll() } catch { self.error = error.localizedDescription } }
func heardSentence() async { do { try await saveAll() } catch { notice = L("Not saved.") } }
func heardLater() -> Task<Void, Error> { return Task { try await saveAll() } }
func reads() async { x = try? await client.get("/api/x") }
func comment() { } // try? await client.send("/api/x")
func silentTry() async { _ = try? await client.send("/api/x", method: .delete) }
func silentOwn() async { try? await model.saveAll() }
func silentCatch() async { do { try await saveAll() } catch { items = [] } }
func silentTask() { Task { if ready { try await saveAll() } } }
extension APIClient {
    func remove(_ id: String) async throws { _ = try await send("/api/x", method: .delete) }
}
func heldElsewhere() async { sending = Task { try await saveAll() }; do { try await sending.value } catch { say(error) } }
func heardSwitch() async { do { try await saveAll() } catch { loadFailed = true } }
func heardPlain() async { do { try await saveAll() } catch { notice = "Not saved." } }
func silentWrapper() async { _ = try? await client.remove("x") }
func silentHeld() { saveTask = Task { try await saveAll() } }
func silentPrint() async { do { try await saveAll() } catch { print("no", error) } }
func silentNamed() async { do { try await saveAll() } catch let e { items = [] } }
func silentAlias() async { let c = client; _ = try? await c.send("/api/x", method: .put) }
func silentAsyncLet() async { async let a: Void = saveAll(); _ = try? await a }
func silentCancelled() async { do { try await saveAll() } catch { if error is CancellationError { return } } }
` });
  assert.deepEqual(places(found), ["silentAlias", "silentAsyncLet", "silentCancelled", "silentCatch", "silentHeld", "silentNamed", "silentOwn", "silentPrint", "silentTask", "silentTry", "silentWrapper"].map((n) => `Sample.swift:${n}`));
});
test("iOS, counter-test: a silent change put back into the app is found", () => {
  const p = "Code/ContextPanes.swift", old = `await told.send { let _: OKResponse = try await client.delete("/api/workspaces/\\(workspaceId)/context/\\(item.id)") }`;
  assert.equal(swift[p].split(old).length, 2, "anchor not exactly once");
  const found = silentSwiftWrites({ ...swift, [p]: swift[p].replace(old, () => `let _: OKResponse? = try? await client.delete("/api/workspaces/\\(workspaceId)/context/\\(item.id)")`) });
  assert.deepEqual(places(found).filter((x) => !(x in IOS_ON_PURPOSE)), [`${p}:remove`]);
});

test("iOS: every `Told` has a page that shows it", () => {
  assert.deepEqual(untoldTolds(swift), []);
  // Counter-tests: a page that no longer shows its own, and a model whose page shows it no more.
  const without = (p, old) => { assert.equal(swift[p].split(old).length, 2, `anchor not exactly once in ${p}: ${old}`); return untoldTolds({ ...swift, [p]: swift[p].replace(old, "") }); };
  assert.deepEqual(without("Shell/NotificationsView.swift", ".toldAbove(told)"), ["Shell/NotificationsView.swift:NotificationsView.told"]);
  assert.deepEqual(without("Code/DebugPane.swift", "ToldLine(told: model.told)"), ["Code/DebugPane.swift:DebugModel.told"]);
});

// The other half on these pages: a list that could not be read is not an empty one ("No context yet" over a full folder).
const unreadAsEmpty = (t) => /try\?\s*await[\s\S]{0,160}?\?\? \[\]|Response\) \?\? \[\]/.test(t);
test("iOS: context, suggestions and a folder's files that could not be read are not shown as empty", () => {
  for (const p of ["Code/ContextPanes.swift", "Chat/FolderContentSheet.swift"]) assert.ok(!unreadAsEmpty(swift[p]), p);
  assert.match(swift["Chat/FolderContentSheet.swift"], /model\.context\.isEmpty && model\.error\.isEmpty/);
  assert.match(swift["Code/ContextPanes.swift"], /categories\.isEmpty && unread\.isEmpty/);
  // Counter-tests: both old shapes.
  assert.ok(unreadAsEmpty('suggestions = (try? await client.get("/api/x")) ?? []'));
  assert.ok(unreadAsEmpty("context = (await contextResponse) ?? []"));
});
