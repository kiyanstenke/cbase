// The iOS app's own way into the vault and where its secrets may stand, by path (what a Mac cannot run: the keychain behind Face ID, windows, the
// clipboard). The behaviour around it is driven in ios-vault-gateway.test.mjs and, with an injected lock, in VaultUITests.swift.
//   (1) the keychain item: only the biometry that is enrolled now, never a passcode, this device only, no synchronising; asked anew each time
//   (2) the reason for Face ID stands in both languages, and the app says no other one than before
//   (3) the injected lock is not in a release build
//   (4) secrets: to no log, no preferences, no address; the clipboard for this device and a minute; the export file protected and cleared;
//       fields for another website's login are not marked as such, or iOS offers to save them as the login of cbase
//       every readable field of a vault page neither corrects nor learns (`vaultField`), and no keyboard of another maker comes while one is up
//   (5) every page of the vault counts as one (`vaultPage`), the background and the last page drop the key, the app switcher sees a cover
// Each rule is run on a copy with the sabotage in `EDITS` and has to say so.
//
// Run:  node --test web/test/ios-vault-device.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "mobile", "CbaseMobile");
const files = Object.fromEntries(fs.readdirSync(app, { recursive: true }).filter((f) => /\.(swift|plist|strings)$/.test(f)).map((f) => [f, fs.readFileSync(path.join(app, f), "utf8")]));
const code = (text) => text.replace(/\/\/.*$/gm, "");
const MINE = (f) => /(^|\/)(Vault|SignIn|PasswordRule|PasswordChange|Login(Card|Sheet|Store|Models)|PlaceLogins|BrowserLogin|BrowserFieldBar|PasswordSuggestion)\w*\.swift$/.test(f) && !f.includes("LocDE");
const between = (text, from, to) => { const a = text.indexOf(from); return a < 0 ? "" : text.slice(a, text.indexOf(to, a + 1)); };

function deviations(all) {
  const out = [], say = (ok, text) => { if (!ok) out.push(text); };
  const lock = code(all["Models/VaultLock.swift"]), store = code(all["Models/VaultStore.swift"]), pages = code(all["Settings/VaultPages.swift"]);
  const mine = Object.entries(all).filter(([f]) => MINE(f)).map(([f, t]) => [f, code(t)]);

  // (1)
  say(lock.includes("SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil)"), "flags of the keychain item");
  say(!/devicePasscode|userPresence|biometryAny|Synchronizable|\.deviceOwnerAuthentication\b(?!With)/.test(mine.map(([, t]) => t).join("\n")), "a weaker way in");
  say(lock.includes("context.touchIDAuthenticationAllowableReuseDuration = 0") && lock.includes("defer { context.invalidate() }"), "asked anew each time");
  say(/let secret = VaultRandom\.bytes/.test(between(lock, "struct BiometricVaultLock", "#if DEBUG")), "fresh bytes for each enrolment");
  say(between(lock, "func wayKey", "\n    }").includes("InstallSecret.bytes()"), "the half in the app's own folder");
  say(lock.includes("values.isExcludedFromBackup = true"), "that half in no backup");
  // The clock that goes on while the phone sleeps, both for the timer and when somebody asks.
  say((store.match(/let opened, opened\.until > \.now/g) ?? []).length === 2 && store.includes("ContinuousClock.now + Self.openFor") && store.includes("Task.sleep(until: until, clock: .continuous)"), "two minutes by the clock");

  // (2)
  const texts = [all["Info.plist"], all["en.lproj/InfoPlist.strings"], all["de.lproj/InfoPlist.strings"]].map((t) => /NSFaceIDUsageDescription<\/key>\s*<string>([^<]+)|"NSFaceIDUsageDescription" = "([^"]+)"/.exec(t ?? "")?.slice(1).find(Boolean));
  say(texts.every(Boolean) && texts[0] === texts[1] && texts[1] !== texts[2], "the reason for Face ID in both languages");
  const keys = [...all["Info.plist"].matchAll(/<key>(NS\w+UsageDescription)<\/key>/g)].map((m) => m[1]).sort();
  for (const l of ["en", "de"]) say(JSON.stringify([...(all[`${l}.lproj/InfoPlist.strings`] ?? "").matchAll(/^"(\w+)" =/gm)].map((m) => m[1]).sort()) === JSON.stringify(keys), `every question of Info.plist in ${l}.lproj`);

  // (3)
  const released = lock.replace(/#if DEBUG[\s\S]*?#endif/g, ""), storeReleased = store.replace(/#if DEBUG[\s\S]*?#else/g, "");
  say(!released.includes("InjectedVaultLock") && !storeReleased.includes("InjectedVaultLock") && !released.includes("CBASE_VAULT_LOCK"), "the injected lock in a release build");
  // A UI test may keep the vault open longer; nobody else.
  say(storeReleased.split("static let openFor").length === 2 && storeReleased.includes("static let openFor: Duration = .seconds(120)") && !storeReleased.includes("CBASE_VAULT_OPEN_FOR"), "two minutes in a release build");

  // (4)
  for (const [f, t] of mine) {
    say(!/\b(print|NSLog|debugPrint|dump|os_log|Logger)\(/.test(t), `${f} writes to a log`);
    if (!["Models/VaultMemory.swift", "Models/VaultLock.swift"].includes(f)) say(!/UserDefaults|@AppStorage|@SceneStorage/.test(t), `${f} writes to the preferences`);
    if (f !== "Settings/VaultPages.swift") say(!t.includes("UIPasteboard"), `${f} copies past VaultClipboard`);
  }
  say(!/UserDefaults/.test(released.replace(/InstallSecret[\s\S]*?\n}\n/, "")), "the lock writes to the preferences");
  const clipboard = between(pages, "enum VaultClipboard", "\n}\n");
  say(/lasts: TimeInterval = 60\b/.test(clipboard) && clipboard.includes(".localOnly: true") && clipboard.includes(".expirationDate: Date().addingTimeInterval(lasts)"), "the clipboard for this device and a minute");
  const suggested = between(code(all["Settings/PasswordChange.swift"]), "struct NewPasswordFields", "\n}\n");
  say(suggested.includes("password-suggestion") && !/textSelection|copy/i.test(suggested), "a suggested password can be copied");
  const file = code(all["Settings/VaultManagement.swift"]);
  say(file.includes("options: .completeFileProtection)") && file.includes("onDismiss: VaultExport.clear") && code(all["Shell/CbaseMobileApp.swift"]).includes("VaultExport.clear()"), "the export file goes with its sheet");
  const foreign = ["Settings/VaultEntryEditor.swift", "Chat/LoginSheet.swift", "Code/BrowserLoginSheets.swift"].map((f) => code(all[f])).join("\n");
  say(foreign.includes("SecureField") && !/textContentType\(\.(username|password|newPassword)\)/.test(foreign), "iOS offers to save another website's login as the one of cbase");

  for (const [f, t] of mine) if (/^Settings\/Vault|^Chat\/LoginSheet|^Code\//.test(f)) say((t.match(/\bTextField\(/g) ?? []).length === (t.match(/\.vaultField\(\)/g) ?? []).length, `${f}: the keyboard learns what is typed`);
  say(/func vaultField\(\) -> some View \{ textInputAutocapitalization\(\.never\)\.autocorrectionDisabled\(\) \}/.test(pages), "what a field of the vault is");
  say(code(all["Shell/PushNotifications.swift"]).includes("point != .keyboard || !VaultCover.shared.vaultOnScreen") && pages.includes("var vaultOnScreen: Bool { store?.onScreen == true }"), "a keyboard of another maker reads along");

  // (5)
  for (const [f, t] of mine) {
    if (!/^(Settings|Code)\//.test(f) && f !== "Chat/LoginSheet.swift") continue;
    // A page or sheet: a view with a title of its own.
    for (const view of t.split(/\n(?=(?:private )?struct )/)) {
      const name = /struct (\w+)(?:<[^>]*>)?: View/.exec(view)?.[1];
      if (!name || !/\.navigationTitle\(/.test(view) || name === "VaultPasswordSheet") continue;
      say(view.includes(".vaultPage()"), `${name} is no page of the vault`);
    }
  }
  say(/guard pages\.isEmpty else \{ return \}\s*drop\(\)/.test(between(store, "func left(", "\n    }\n")), "the last page drops the key");
  say(/didEnterBackgroundNotification\) \{\s*\$0\.show\(\)\s*\$0\.store\?\.wentAway\(\)/.test(pages), "the background drops the key");
  say(/willResignActiveNotification\) \{ if \$0\.store\?\.prompting == false \{ \$0\.show\(\) \} \}/.test(pages) && pages.includes(".alert + 1"), "a cover in the app switcher");
  say(pages.includes("VaultStore.untilInFront = { await VaultCover.shared.untilInFront() }") && pages.includes("guard UIApplication.shared.applicationState != .active else { return }"), "nothing shown before the app is in front again");
  say(code(all["Shell/CbaseMobileApp.swift"]).includes("VaultCover.shared.start(vault)"), "the cover is started");
  return out;
}

test("the way in, the secrets and the pages of the vault stand as agreed", () => assert.deepEqual(deviations(files), []));

const EDITS = [
  ["Models/VaultLock.swift", ".biometryCurrentSet, nil)", ".biometryAny, nil)"], ["Models/VaultLock.swift", ".biometryCurrentSet, nil)", "[.biometryCurrentSet, .or, .devicePasscode], nil)"],
  ["Models/VaultLock.swift", "ReuseDuration = 0", "ReuseDuration = 10"], ["Models/VaultLock.swift", "        defer { context.invalidate() }\n", ""], ["Models/VaultLock.swift", " + (try InstallSecret.bytes())", ""],
  ["Models/VaultLock.swift", "values.isExcludedFromBackup = true", ""], ["Models/VaultLock.swift", "#if DEBUG", ""], ["Models/VaultStore.swift", ".seconds(120)", ".seconds(1200)"],
  ["Models/VaultStore.swift", "ContinuousClock.now + Self", "SuspendingClock.now + Self"], ["Models/VaultStore.swift", "let opened, opened.until > .now", "let opened"], ["Chat/LoginSheet.swift", "        .vaultPage()\n", ""],
  ["de.lproj/InfoPlist.strings", "\"NSFaceIDUsageDescription\"", "\"NSFaceIDUsage\""], ["Models/VaultStore.swift", "        note = \"\"\n        owner = \"\"", "        print(note)\n        owner = \"\""],
  ["Settings/VaultPages.swift", ".localOnly: true, ", ""], ["Settings/VaultPages.swift", "lasts: TimeInterval = 60", "lasts: TimeInterval = 600"], ["Settings/VaultManagement.swift", ", onDismiss: VaultExport.clear", ""],
  ["Settings/PasswordChange.swift", ".accessibilityIdentifier(\"password-suggestion\")", ".textSelection(.enabled).accessibilityIdentifier(\"password-suggestion\")"],
  ["Settings/VaultEntryEditor.swift", "                    .lineLimit(2...8)\n                    .vaultField()\n", "                    .lineLimit(2...8)\n"], ["Settings/VaultPages.swift", ".autocorrectionDisabled() }", " }"],
  ["Shell/PushNotifications.swift", "point != .keyboard || !VaultCover.shared.vaultOnScreen", "true"],
  ["Chat/LoginSheet.swift", ".accessibilityIdentifier(\"login-form-password\")", ".textContentType(.password).accessibilityIdentifier(\"login-form-password\")"],
  ["Code/BrowserLoginSheets.swift", "        .vaultPage()\n", ""], ["Code/BrowserLoginSheets.swift", "text: $username).vaultField()", "text: $username)"], ["Code/BrowserLoginSheets.swift", "text: $username).vaultField()", "text: $username).vaultField().textContentType(.username)"],
  ["Models/BrowserLogins.swift", "import Foundation\n", "import Foundation\nlet told: Void = print(\"x\")\n"],
  ["Settings/VaultEntryPage.swift", "        .vaultPage()\n", ""], ["Settings/VaultPages.swift", "$0.store?.wentAway()", ""], ["Settings/VaultPages.swift", "        VaultStore.untilInFront = { await VaultCover.shared.untilInFront() }\n", ""], ["Shell/CbaseMobileApp.swift", "        VaultCover.shared.start(vault)\n", ""],
];
test("counter-tests: every rule taken away is said", () => {
  for (const [f, old, fresh] of EDITS) {
    assert.ok(files[f].includes(old), `anchor gone in ${f}: ${old}`);
    assert.notDeepEqual(deviations({ ...files, [f]: files[f].replace(old, () => fresh) }), [], `stayed quiet: ${f}: ${old} → ${fresh}`);
  }
});
