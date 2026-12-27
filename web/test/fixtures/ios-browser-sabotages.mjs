// Every sabotage of the logins at the streamed browser in the iOS app: [source, [old, new], what is run, what is right and must no longer come out]. Each is compiled into the app's code and driven against the
// real gateway (ios-browser-scenarios.mjs); ios-browser-logins-sabotages-1 and -2 take one half each. Sorted by source: the compiler then has one file to do again (lib/swift-run.mjs).
import assert from "node:assert/strict";
import { OTHER } from "../lib/ios-phone.mjs";
import { OLD, awayAtTheCode, looking, lostAnswer, newKey, newKeyOverDamage, notes, nowhere, replaced, signIn, suggested } from "./ios-browser-scenarios.mjs";

const help = async (w, more) => (await w.field(more)).help;
const TAKEN = "An agent starts working here. The password was taken out of the page.";
const all = [
  ["BrowserLogins.swift", ["(code ? $0.hasTotp : $0.hasPassword)", "$0.hasPassword"], async (w) => { await w.phone.ok("write", { a: "bob", b: "other/placeholder" }); return help(w, { kind: "code" }); }, "one ada"],
  ["BrowserLogins.swift", ["[projectId.map { VaultScope(kind: .project, id: $0) }, workspaceId.map { VaultScope(kind: .workspace, id: $0) }].compactMap { $0 } + [.everywhere]", "[.everywhere]"],
    async (w) => { await w.phone.ok("write", { a: "bob", b: "other/placeholder" }); await w.phone.ok("allow", { a: "bob", b: "p1" }); return help(w, { projectId: "p1" }); }, "one bob"],
  ["BrowserLogins.swift", ["return keepsAside ? .new : nil", "return .new"], async (w) => {
    w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { const { aside: _, ...before } = v; return before; } } : null);
    await w.phone.ok("load");
    return help(w, { kind: "new" });
  }, "-"],
  ["BrowserLogins.swift", ["guard !beside.locked, sheet == nil, let field", "guard sheet == nil, let field"], async (w) => { await w.field(); return (await w.says("locked", { locked: true })).help; }, "-"],
  ["BrowserLogins.swift", ["mine.requestId == begun?.requestId { answerCode() }", "false { answerCode() }"], async (w) => (await signIn(w).catch(() => [{}, {}, {}, { sheet: "none" }]))[3].sheet, "answer"],
  ["BrowserLogins.swift", ["let own = answer.requestId != field.requestId", "let own = true"], async (w) => {
    await w.field({ requestId: w.gate.wait().requestId });
    return (await w.phone.ok("take")).is.own;
  }, false],
  ["BrowserLogins.swift", ["= help, own { name }", "= help { name }"], async (w) => {
    await w.field({ requestId: w.gate.wait().requestId });
    return (await w.phone.ok("take")).is.atOnce;
  }, "-"],
  ["BrowserLogins.swift", [", coded: coded)", ")"], async (w) => (await awayAtTheCode(w, ["hello", { locked: false }], ["login", { state: "over", status: "rejected" }])).at(-1).note, "The website did not accept the code. Enter a new one."],
  ["BrowserLogins.swift", ["if event == \"cleared\" { readCleared = false }", ""], async (w) => (await notes(w))[3], TAKEN],
  ["BrowserLogins.swift", ["ended.requestId != readEnd else", "readEnd == nil else"], async (w) => (await notes(w))[1], "The website did not accept this login. Try another one."],
  ["BrowserLogins.swift", ["ended.requestId != readEnd else", "true else"], async (w) => (await notes(w))[2], TAKEN],
  ["BrowserLogins.swift", ["if sent == nil || sent == .failed, beside.login == nil {", "if beside.login == nil {"], async (w) => {
    await w.field();
    await w.phone.ok("take");
    await w.phone.ok("cardNow");
    await w.phone.ok("openLogin");
    await w.phone.ok("useLogin", { a: "ada" });
    await w.phone.ok("sheetGoes");
    return w.web.gaveUp;
  }, 0],
  ["BrowserLogins.swift", ["            try? await vault.dropAside(id, began, open)\n", ""], async (w) => {
    w.proxy.lies = (s) => (s.route.endsWith("/approve") ? { status: 410, json: { error: "GRANT_GONE", code: "GRANT_GONE" } } : null);
    return (await suggested(w)).list;
  }, []],
  ["BrowserLogins.swift", ["        self.password = password\n", ""], async (w) => (await lostAnswer(w))[0], "fine"],
  ["BrowserLogins.swift", ["        await vault.confirmed(origin, password, began, open)\n", ""], async (w) => {
    await suggested(w);
    await w.phone.ok("keepSuggested");
    await w.phone.ok("keepAs", { a: "ada" });
    return (await w.phone.ok("suggested")).is;
  }, []],
  ["LoginStore.swift", ["now.state != .signingIn else { throw card.own ? LoginProblem.over : LoginProblem.replaced }", "now.state != .signingIn else { throw LoginProblem.replaced }"], async (w) => {
    await w.field();
    await w.phone.ok("take");
    await w.phone.ok("openLogin");
    await w.says("login", { requestId: w.web.request, state: "over", status: null });
    return /agent/.test((await w.phone("useLogin", { a: "ada" })).error);
  }, false],
  ["LoginStore.swift", ["refused.code == \"REQUEST_GONE\" && card.own", "refused.code == \"NOBODY\" && card.own"], async (w) => {
    await w.field();
    await w.phone.ok("take");
    w.gate.next(w.web.request, { state: "withdrawn" });
    return /the page went on/.test((await w.phone("openLogin")).error);
  }, true],
  ["PasswordSuggestion.swift", ["$0.max >= least", "$0.max >= 1"], async (w) => (await suggested(w, { limits: { min: 1, max: 11 } })).list, []],
  ["VaultAside.swift", ["let aside = had.isEmpty || same || held || !keepsAside ? nil :", "let aside = true ? nil :"], async (w) => (await replaced(w)).former, [OLD]],
  ["VaultAside.swift", ["if same && scopes == entry.scopes { return nil }", ""], async (w) => (await replaced(w, OLD)).saved, "same"],
  ["VaultAside.swift", ["let scopes = entry.scopes.isEmpty ? places : entry.scopes", "let scopes = entry.scopes"], async (w) => (await nowhere(w).catch(() => [])).at(-1), ["w1"]],
  ["VaultAside.swift", ["if same && scopes == entry.scopes { return nil }", "if same { return nil }"], async (w) => (await nowhere(w, OLD))[0], "fine"],
  ["VaultStore.swift", ["let aside = try asideAgain(old, fresh)", "let aside: [VaultAsideAgain]? = nil"], async (w) => (await newKey(w, OTHER))[1][1], [OLD]],
  ["VaultStore.swift", ["        try await dropUnreadable(began, old)\n", ""], async (w) => (await newKeyOverDamage(w, OTHER))[0], "done"],
  ["VaultStore.swift", ["|| vault.map { [.current, .former].contains($0.password.state) } == true)", "|| true)"], async (w) => {
    w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, password: { ...v.password, state: "locked" }, wraps: [] }) } : null);
    await w.phone.ok("load");
    return help(w);
  }, "-"],
];
export const PARTS = 2;
export function part(test, n) {
  const from = (k) => Math.round((k * all.length) / PARTS);
  all.slice(from(n - 1), from(n)).forEach(([file, edit, run, right], i) => {
    test(`sabotage ${from(n - 1) + i + 1} of ${all.length}: ${file}: ${edit[0].trim().split("\n")[0].slice(0, 70)}`, async () => {
      let got;
      await looking(async (w) => { got = await run(w); }, { edit: [file, edit] });
      assert.notDeepEqual(got, right);
      // And right is what comes out without it: a scenario that never gives it would see any sabotage.
      if (process.env.CBASE_IOS_SOUND) { await looking(async (w) => { got = await run(w); }); assert.deepEqual(got, right); }
    });
  });
}
