// Every sabotage of the phone's vault and of its sign-ins: [source, [old, new], what is run, what is right and must no longer come out]. Each is compiled into the app's code and
// driven against the real gateway, a few seconds each; the files ios-phone-sabotages-1 to -PARTS take one stretch each, beside each other. A stretch, and sorted by source: the
// compiler then has one file to do again (lib/swift-run.mjs).
import assert from "node:assert/strict";
import fs from "node:fs";
import { NEW, OTHER, secondDevice, withVault, world } from "../lib/ios-phone.mjs";
import {
  changedBoth, takenAwayMeanwhile, placesOnly, answeredAsStanding, lessOfAnInvented, bookedForAnother, refusedWith, widerMeanwhile,
  readableForAnOldState, ORDERS, lateRefusal, underAnotherId, olderInTheList, whichIsWrong, leftEarly, toTheSwitcher, newKeyMeanwhile,
  changedUnheard, deletedUnheard, lateAnswer, lockedMeanwhile, goneMidway, deletedAndLocked, lateForAnother, hidden, goneUnheard, goneWithoutAsking,
  unreadable, underAnotherName, deletedUnderAnotherName, ofItsOwnMaking, backRightAfter, twoThatLook, keptMine,
  OVER_HTTP, overHttp, setUpAfterTheUpdate, movedOnTheWay, notMoved, signedIn,
} from "./ios-vault-scenarios.mjs";
import {
  TYPED, FILLED, filled, lied, notNow, typed, codeElsewhere, anotherLoginsCode, anotherAccount, ofAnotherProject, savedTwice, doneAfterTheSheet, awayBeforeSending,
  confirmedForAnother, waiting,
} from "./ios-login-scenarios.mjs";

const VAULT = [
  ["VaultStore.swift", ["let now = entries.first { $0.id == base.id } ?? base\n        return", "let now = base\n        return"], newKeyMeanwhile, "placeholder"],
  ["SessionStore.swift", ["return held.salt == salt", "return held.salt != salt"], async (w) => /was changed/.test(await changedUnheard(w)), true],
  ["VaultStore.swift", ["how it stands.\n            await load(quietly: true)", "how it stands."], deletedUnheard, ""],
  ["VaultStore.swift", ["        await Self.untilInFront()\n", ""], toTheSwitcher, "-"],
  ["SignIn.swift", ["guard !memory.signsInByProof(username) else { throw SignInRefused.readableAsked }", ""], async ({ phone, proxy }) => {
    await phone.ok("login", { a: "ada", b: NEW });
    await phone("logout");
    proxy.lies = (s) => (s.route === "POST /gw/login/start" ? { status: 404, json: {} } : null);
    await phone("login", { a: "ada", b: NEW });
    return proxy.text().includes(NEW);
  }, false],
  ["SessionStore.swift", ["            client.nextEra()\n            user?.provisional = false", "            user?.provisional = false"], (w) => lateRefusal(w, "after"), "ready"],
  ["SessionStore.swift", [", !renewing else", " else"], (w) => lateRefusal(w, "during"), "ready"],
  ["VaultStore.swift", ["if verdict == .fine { memory.remember(vault.seen, fresh.userId) }", "memory.remember(vault.seen, fresh.userId)"], async (w) => {
    await signedIn(w);
    w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, revision: 1 }) } : null);
    await w.phone("load");
    return (await w.phone("load")).state.verdict;
  }, "olderRevision"],
  ["VaultStore.swift", ["        guard pages.isEmpty else { return }\n        drop()", "        guard pages.isEmpty else { return }"], async (w) => { await signedIn(w); await w.phone("page"); return (await w.phone("leave")).state.open; }, false],
  ["VaultStore.swift", ["if !again, let opened, opened.until > .now", "if let opened, opened.until > .now"], async (w) => {
    await signedIn(w);
    const { reads } = (await w.phone("load")).state;
    return (await w.phone("export")).state.reads - reads;
  }, 1],
  ["VaultStore.swift", ["let sent = draft.password.isEmpty || !draft.sites.contains(where: VaultSite.takesStanding) ? nil : sends(base, word)", "let sent: VaultReadable? = nil"], async (w) => {
    await signedIn(w);
    await w.phone.ok("standing", { a: "ada", on: true });
    return (await w.phone("edit", { a: "ada", b: "next-placeholder" })).is;
  }, "fine"],
  ["VaultStore.swift", ["let now = entry.permission, let mine = status.flatMap({ session.memory.standing($0.userId)[entry.id] }) else { return nil }", "let now = entry.permission else { return nil }; let mine = true"], async (w) => {
    await signedIn(w);
    w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, entries: v.entries.map((e) => ({ ...e, standing: true })) }) } : null);
    await w.phone("load");
    await w.phone("edit", { a: "ada", b: "next-placeholder" });
    return w.proxy.text().includes("next-placeholder");
  }, false],
  ["VaultStore.swift", ["code: sent != nil && now != nil ?", "code: now != nil ?"], async (w) => {
    await signedIn(w);
    await answeredAsStanding(w);
    return w.proxy.text().includes("claimed-again-placeholder");
  }, false],
  ["VaultStore.swift", ["if same(field, as: before) { out.take(field, from: theirs) }", "if same(field, as: before) {}"], async (w) => { await withVault(w.phone); return (await changedBoth(w))[1]; }, "new-placeholder"],
  ["VaultStore.swift", ["vault?.password.id == wrap.id else { throw error }", "false else { throw error }"], async (w) => {
    await signedIn(w);
    w.proxy.lies = (s) => (s.route === "POST /gw/vault/rotate" ? { lost: true } : null);
    return (await w.phone("rotate", { a: OTHER })).error;
  }, undefined],
  // Declined by leaving: the page goes while the vault is still being asked for, so no question of the system comes up.
  ["VaultStore.swift", ["if began.drops != drops || Task.isCancelled", "if Task.isCancelled"], async (w) => leftEarly(w), 0],
  ["VaultStore.swift", ["if began.drops != drops || Task.isCancelled", "if Task.isCancelled"], async (w) => (await goneMidway(w, ...ORDERS[0]))[0], "cancelled"],
  ["VaultStore.swift", ["        guard here(began), !Task.isCancelled else { throw CancellationError() }\n        switch asked {\n        case .nobody: throw CancellationError()", "        switch asked {\n        case .nobody: break"], async (w) => (await goneMidway(w, ...ORDERS[0], "logout"))[0], "cancelled"],
  // Voided by a newer question, it asks again itself, and makes that one void.
  ["VaultStore.swift", ["let latest = question { came = await latest.value }", "question != nil { Spin.again(); came = await load(quietly: quietly) }"], async (w) => { try { return (await twoThatLook(w))[2] <= 4; } catch { return "without an end"; } }, true],
  ["VaultStore.swift", ["            try still(began)\n            switch change {", "            switch change {"], async (w) => (await deletedAndLocked(w))[0], "cancelled"],
  ["VaultStore.swift", ["== former { forgetDevice(open.userId, began.memory) }", "== former { forgetDevice(status?.userId ?? \"\", began.memory) }"], async (w) => (await lateForAnother(w))[1], true],
  ["VaultStore.swift", ["known != fresh.userId, memory.seen(known) != nil", "false"], async (w) => (await underAnotherId(w, true))[0], "otherEpoch"],
  ["VaultStore.swift", ["if goesBehind(vault.seen) { verdict = .olderRevision } else { newest = (vault.seen, entries) }", ""], async (w) => (await olderInTheList(w, false))[0], "olderRevision"],
  ["VaultStore.swift", ["?? (now.revision <= newest.seen.revision)", "?? false"], async (w) => { try { return (await olderInTheList(w, true))[0]; } catch { return "the login is gone"; } }, "olderRevision"],
  ["VaultStore.swift", ["return had && base?.permission == nil ? .permissionEnded : merged ? .bothKept : .fine", "return merged ? .bothKept : .fine"], async (w) => (await takenAwayMeanwhile(w))[0], "permissionEnded"],
  ["VaultStore.swift", ["where error.code == \"PROOF\" { throw VaultProblem.wrongFormer }", "where error.code == \"PROOF\" { throw error }"], async (w) => (await whichIsWrong(w))[0], "wrongFormer"],
  ["VaultStore.swift", ["            memory.remember(userId: fresh.userId, of: name)\n            verdict", "            verdict"], async (w) => (await goneWithoutAsking(w))[2], 0],
  ["VaultStore.swift", ["guard (agreed ?? gaveStanding(entry))?.covers(wanted) == true else { throw VaultProblem.notAgreed }", ""], async (w) => (await lessOfAnInvented(w))[0], "notAgreed"],
  ["VaultStore.swift", ["guard entry.wellFormed, entry.id == id, orLater ?", "guard orLater ?"], async (w) => (await bookedForAnother(w))[0], "notAsAsked"],
  ["VaultStore.swift", ["guard entry.wellFormed, entry.id == id, base.map({ entry.follows($0) && !entry.same(as: $0) }) ?? true, known.map(entry.follows) ?? true else { throw VaultProblem.notAsAsked }", ""], async (w) => {
    // Without the rule "boss" is another login now, and is not found any more.
    try { return (await refusedWith(w, (at) => at.evil2))[1]; } catch { return "replaced"; }
  }, "now-placeholder"],
  ["VaultStore.swift", ["rev: rev, accessRev: base?.accessRev,", "rev: rev, accessRev: base.map { b in entries.first { $0.id == id }?.accessRev ?? b.accessRev },"], async (w) => (await takenAwayMeanwhile(w))[2], ["p9"]],
  ["VaultStore.swift", ["asksPermission: other)", "asksPermission: false)"], async (w) => { try { return (await widerMeanwhile(w))[0]; } catch { return "saved"; } }, true],
  ["VaultStore.swift", ["            try await look(began)\n            guard let now = entries.first(where: { $0.id == id }) else { throw VaultConflict", "            guard let now = entries.first(where: { $0.id == id }) else { throw VaultConflict"], async (w) => (await readableForAnOldState(w))[1], false],
  ["VaultStore.swift", ["if now == nil || (code && now == .password) {", "if false {"], async ({ phone, device }) => {
    await signedIn({ phone });
    await phone.ok("standing", { a: "ada", on: true });
    const other = await secondDevice(device);
    await other.vault("DELETE", `/gw/vault/entries/${(await other.entry("ada")).id}/standing`, {});
    return (await phone("load")).state.remembered[2];
  }, 0],
  ["VaultStore.swift", ["VaultDraft.Field.allCases.allSatisfy({ next.draft.same($0, as: theirs) })", "[.sites, .username, .password, .note, .totp].allSatisfy({ next.draft.same($0, as: theirs) })"], placesOnly, ["p1"]],
  ["VaultStore.swift", ["if self.asking?.id != ask.id { throw CancellationError() }", "if self.asking == nil { throw CancellationError() }"], async (w) => { try { return (await lateAnswer(w, "refuse"))[1]; } catch { return "opened"; } }, "cancelled"],
  ["VaultStore.swift", ["        try still(began)\n        if away", "        if away"], async (w) => (await lockedMeanwhile(w, "rotate"))[1], false],
  ["VaultStore.swift", ["guard usable || (vault == nil && verdict == .fine) else { throw VaultProblem.verdict }", ""], async (w) => (await hidden(w))[1], "verdict"],
  ["VaultStore.swift", ["(error as? APIError)?.code == \"NO_VAULT\"", "false"], async (w) => { await signedIn(w); await w.phone("deleteAll", { a: OTHER }); return (await w.phone("deleteAll", { a: OTHER })).error; }, undefined],
  ["VaultStore.swift", ["vaultErrorText(error, changing: false)\n", "vaultErrorText(error)\n"], async (w) => /be reached right now/.test(await unreadable(w)), true],
  ["SessionStore.swift", ["if let vault = memory.forget(account: user.username) { VaultStore.lock.remove(vault) }", ""], async (w) => (await goneUnheard(w, "deleteAccount", "POST /gw/account/delete"))[5], [0, 0, 0, 0, 0]],
  ["SessionStore.swift", ["        guard SignIn.names(response.user, username) else {\n            forgetCookies(of: client.baseURL)\n            throw SignInRefused.otherAccount\n        }\n", ""], async (w) => (await underAnotherName(w, "login"))[2], "-"],
  ["SessionStore.swift", ["memory.signedInAs.map { !SignIn.names(answer.user, $0) } ?? false", "false"], async (w) => (await underAnotherName(w, "info"))[2], "-"],
  ["SignIn.swift", [".utf8.elementsEqual(SignInName.canonical(name).utf8)", ".hasPrefix(SignInName.canonical(name))"], async (w) => (await underAnotherName(w, "info"))[2], "-"],
  ["SessionStore.swift", ["if memory.serverTakesProofs { throw", "if false { throw"], async (w) => (await deletedUnderAnotherName(w))[1], []],
  ["VaultStore.swift", ["        if known == open.mark { return open }\n", "        if !known.isEmpty { return open }\n"], async (w) => (await ofItsOwnMaking(w, "create"))[1], "otherEpoch"],
  ["VaultStore.swift", ["revision: seen.revision, key: open.mark)", "revision: seen.revision)"], async (w) => (await ofItsOwnMaking(w, "rotate"))[1], "otherEpoch"],
  ["VaultStore.swift", ["            seen.key = open.mark\n", ""], async (w) => (await ofItsOwnMaking(w, "opened"))[1], "otherEpoch"],
  ["VaultStore.swift", ["now.password.id == foreign.password.id { verdict = .otherEpoch }", "now.password.id == foreign.password.id {}"], async (w) => (await ofItsOwnMaking(w, "create"))[2], "otherEpoch"],
  ["VaultStore.swift", ["            book(written.entry, began)\n", ""], (w) => backRightAfter(w, "edit", { a: "ada", b: "next-placeholder" }), "olderRevision"],
  ["VaultStore.swift", ["entry.id, entry.rev)\n        book(switched.entry, began)\n", "entry.id, entry.rev)\n"], (w) => backRightAfter(w, "standing", { a: "ada", on: true }), "olderRevision"],
  ["VaultStore.swift", ["orLater: true)\n        book(switched.entry, began)\n", "orLater: true)\n"], (w) => backRightAfter(w, "standing", { a: "ada", on: false }), "olderRevision"],
  ["VaultStore.swift", ["had = had || base?.permission != nil", "had = base?.permission != nil"], async (w) => (await keptMine(w))[1], "permissionEnded"],
  ["VaultLock.swift", ["secret + (try InstallSecret.bytes())", "secret"], async (w) => {
    await signedIn(w);
    await w.phone("reinstalled");
    await w.phone("background");
    return (await w.phone("reveal", { a: "ada" })).state.asked;
  }, ["changed"]],
];

const LOGIN = [
  ["VaultStore.swift", ["        guard usable else { throw VaultProblem.verdict }\n        try still(began)", "        guard usable else { throw VaultProblem.verdict }"], async (w) => (await awayBeforeSending(w))[1], 0],
  ["LoginStore.swift", ["guard vault.here(began) else { throw CancellationError() }", ""], async (w) => (await confirmedForAnother(w))[1], "-"],
  ["VaultStore.swift", ["if !owner.isEmpty { forget() }", "forget()"], doneAfterTheSheet, [true, true]],
  ["LoginStore.swift", [" && $0.scopes.contains(where: login.places.contains)", ""], ofAnotherProject, ["ada", "ada"]],
  ["LoginStore.swift", ["now.requestId == opening.request.requestId, ", ""], async (w) => {
    await w.ask();
    w.gate.change({ requestId: "f".repeat(32) });
    await w.show();
    await w.phone("typeLogin", TYPED);
    return w.approved().length;
  }, 0],
  ["LoginStore.swift", ["guard entry.username.utf8.elementsEqual(candidate.username.utf8) else { throw LoginProblem.otherName }", ""], async (w) => {
    lied(w, (o) => { o.candidates[0].username = "someone"; });
    await w.ask();
    await w.phone("useLogin", { a: "someone" });
    return w.approved().length;
  }, 0],
  ["LoginStore.swift", ["guard entry.sites.contains(where: { $0.utf8.elementsEqual(opening.request.origin.utf8) }) else { throw LoginProblem.otherSite }", ""], async (w) => {
    lied(w, (o) => { o.request.origin = o.request.topOrigin = "https://evil.example.com"; });
    await w.ask();
    await w.phone("useLogin", { a: "ada" });
    return w.approved().length;
  }, 0],
  ["LoginStore.swift", ["guard opening.asAgreed, opening.request.requestId == requestId", "guard opening.request.requestId == requestId"], async (w) => {
    w.gate.wait();
    await w.show();
    lied(w, (o) => { o.request.fields = ["password", "code"]; });
    return (await w.phone("openLogin")).is ?? null;
  }, null],
  ["LoginStore.swift", ["        try Task.checkCancellation()\n        let now", "        let now"], async (w) => {
    await w.ask();
    return (await w.phone("typeLoginAndLeave", TYPED)).state.sent;
  }, "-"],
  ["LoginStore.swift", ["vault.open(began, again: true)", "vault.open(began)"], async (w) => {
    await w.ask();
    await w.phone.ok("export");
    const { reads } = (await w.phone("load")).state;
    return (await w.phone("useLogin", { a: "ada" })).state.reads - reads;
  }, 1],
  ["LoginStore.swift", ["            // No answer: it may have gone through.\n            approval.state = .unclear", "            throw error"], async (w) => {
    await w.ask();
    w.lose({ lost: true });
    return (await w.phone("typeLogin", TYPED)).state.sent;
  }, "unclear"],
  ["LoginStore.swift", ["if !taken.confirmed { approval.state = .unclear }", ""], async (w) => {
    await w.ask();
    w.gate.spoil = (kind, answer) => (kind === "deliver" ? null : answer);
    return (await w.phone("typeLogin", TYPED)).state.sent;
  }, "unclear"],
  ["LoginStore.swift", ["            if let card = latest[id], card.purpose == \"code\" { judge(card) }\n        default: drop(id)", "            if let card = latest[id], card.purpose == \"code\" { judge(card) }\n        default: offer(id, sure: false)"], (w) => typed(w, [["rejected"]]), "-"],
  ["LoginStore.swift", ["        if approval.what == .code, let mine = typed[card.id], !mine.over, mine.origin == opening.request.origin { typed[card.id]?.needsCode = true }", ""], async (w) => /true$/.test(await codeElsewhere(w)), true],
  ["LoginStore.swift", ["case \"unknown\", \"second_step\": offer", "case \"unknown\": offer"], async (w) => /false$/.test(await typed(w, [["second_step"]])), true],
  ["LoginStore.swift", ["card.status == .unknown || card.status == .secondStep", "card.status == .unknown"], async (w) => /false$/.test(await codeElsewhere(w, "second_step")), true],
  ["LoginStore.swift", ["where refused.code == \"NO_FORM\"", "where refused.code == \"NOBODY\""], async (w) => (await notNow(w))[0][0].includes("certificate"), true],
  ["LoginStore.swift", [".filter { !$0.properties.isWhitespace }", ".filter { _ in true }"], filled, FILLED],
  ["LoginStore.swift", ["opening.request.fields.contains(field) && !value.isEmpty ?", "opening.request.fields.contains(field) ?"], filled, FILLED],
  ["LoginStore.swift", ["saving[offer.id] ?? VaultRandom.id()", "VaultRandom.id()"], savedTwice, 1],
  ["LoginStore.swift", ["typed[card.id]?.over = true", "_ = 0"], async (w) => (await anotherLoginsCode(w)).split(" ").at(-1), "false"],
  ["VaultStore.swift", ["        logins.forget()\n", ""], anotherAccount, "-"],
  ["LoginStore.swift", ["origin: opening.request.origin, scope: keep", "origin: opening.request.topOrigin, scope: keep"], async (w) => (await typed(w, [["signed_in"]], { topOrigin: "https://portal.example.net" })).split(" ")[0], "shop.example.com"],
];

/** Websites without TLS. */
const HTTP = [
  ["VaultStore.swift", ["guard entry.sites.contains(where: VaultSite.takesStanding) else", "guard true else"], overHttp, OVER_HTTP],
  ["VaultStore.swift", [" || !draft.sites.contains(where: VaultSite.takesStanding) ? nil", " ? nil"], overHttp, OVER_HTTP],
];

/** On the day of the update: ada as v0.15.1 left her. */
const UPDATE = [
  ["SessionStore.swift", ["if way == .lastReadable, !memory.serverTakesProofs {", "if false {"], async (w) => (await setUpAfterTheUpdate(w))[1], ""],
  ["SessionStore.swift", ["if way == .lastReadable, !memory.serverTakesProofs {", "if way == .lastReadable {"], async (w) => (await notMoved(w, true))[2], 0],
  ["SessionStore.swift", ["former.post(\"/gw/logout\"", "former.post(\"/gw/nowhere\""], async (w) => (await movedOnTheWay(w))[2].length, 1],
  ["SessionStore.swift", ["        if let pendingPushToken { await registerPushToken(pendingPushToken) }\n        return response", "        return response"], async (w) => (await movedOnTheWay(w))[3], [["cd", true]]],
  ["SessionStore.swift", ["session before.\n        client.nextEra()\n", "session before.\n"], async (w) => (await movedOnTheWay(w))[1], "ready"],
  ["SessionStore.swift", ["        } catch let error as APIError where error.isUnauthorized {\n            // The password is wrong, the session is not over.\n            throw APIError(status: 403, message: L(\"Wrong password.\"), code: \"PROOF\")\n        }", "        }"], async (w) => (await notMoved(w, false))[0], "PROOF"],
];

export const PARTS = 7;
const all = [...[...VAULT, ...HTTP].map((e) => [...e, world]), ...LOGIN.map((e) => [...e, waiting]),
  ...UPDATE.map((e) => [...e, (run, more) => world(run, { ...more, released: true })])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
export function part(test, n) {
  assert.equal(fs.readdirSync(new URL("..", import.meta.url)).filter((f) => /^ios-phone-sabotages-\d+\.test\.mjs$/.test(f)).length, PARTS, "one file per part");
  const from = (k) => Math.round((k * all.length) / PARTS);
  all.slice(from(n - 1), from(n)).forEach(([file, edit, run, right, within], i) => {
    test(`sabotage ${from(n - 1) + i + 1} of ${all.length}: ${file}: ${edit[0].trim().split("\n")[0].slice(0, 70)}`, async () => {
      let got;
      await within(async (w) => { got = await run(w); }, { edit: [file, edit] });
      assert.notDeepEqual(got, right);
    });
  });
}
