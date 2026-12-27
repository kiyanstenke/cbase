// The sabotages of what the phone does with the places of a login: each compiled in, and the scene that has to notice it (fixtures/ios-place-scenes.mjs; what each
// promise is stands at the head of ios-vault-place.test.mjs).
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-place-sabotages.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { SCENES } from "./fixtures/ios-place-scenes.mjs";
import { world } from "./lib/ios-phone.mjs";

const RACE = "return Set(after.scopes) == Set(choice.scopes) ? nil : choice.onto(after)";
for (const [i, edit, file = "VaultStore.swift"] of [
  [0, ["        let open = try await open(began)\n        try await look(began)\n        guard let now = entries.first(where: { $0.id == id }) else { throw APIError", "        let open = try await open(began)\n        guard let now = entries.first(where: { $0.id == id }) else { throw APIError"]],
  [1, ["vault?.aside == nil ? nil : entry.accessRev", "nil"]],
  [2, ["vault?.aside == nil ? nil : entry.accessRev", "entry.accessRev"]],
  [9, ["        guard !scopes.isEmpty else { throw VaultProblem.lastPlace }\n", ""]],
  [3, ["            if onlyHere() { throw VaultProblem.lastPlace }\n", ""]],
  [5, ["            try await look(began)\n            if onlyHere()", "            if onlyHere()"]],
  [6, ["        if moved(entry) { return choice.onto(entry) }\n", ""]],
  [7, [RACE, "throw error"]],
  [8, ["next.scopes = now.scopes.filter { scopes.contains($0) || !entry.scopes.contains($0) }", "next.scopes = scopes.filter { entry.scopes.contains($0) }"], "PlaceLogins.swift"],
  [4, ["guard vault?.never?.contains(origin) == on else { throw error }", "throw error"]],
]) test(`sabotage of ${SCENES[i][0].slice(0, 60)}`, async () => {
  let got;
  await world(async (w) => { got = await SCENES[i][1](w); }, { edit: [file, edit] });
  assert.throws(() => SCENES[i][2](got), assert.AssertionError);
});
