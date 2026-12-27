// Every sabotage of the logins of a place: what is broken, and the work that has to notice it (fixtures/vault-place-works.mjs; what each promise is
// stands at the head of vault-place.test.mjs).
//
// Run:  node --test web/test/vault-place-sabotages.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { vaultLib } from "./fixtures/vault-lib.mjs";
import { adds, addsStanding, enrols, extends_, forms, inTheApp, lastPlace, lastPlaceNoMore, meanwhile, never, offAndOn, older, rule, sections } from "./fixtures/vault-place-works.mjs";
import { noticed } from "./fixtures/vault-ui.mjs";

const PAGE = "components/vault/PlaceLogins.tsx", COST = "components/vault/PlaceCost.tsx", VAULT = "lib/vault/vault.ts", RULE = "lib/vault/place.ts", WAYS = "components/vault/WaysIn.tsx";
const EDITS = [
  ["a switch for what is inherited", PAGE, ["{s.switches && <Toggle", "{<Toggle"], sections],
  ["the row switched off goes", PAGE, ["(s.switches && off.has(e.id))", "false"], offAndOn],
  ["the places as they stood on the screen", VAULT, ["await this.serial(() => this.fetchState());\n      this.stillOpen(key);", "this.stillOpen(key);"], (o) => meanwhile({ ...o })],
  ["accessRev left out", VAULT, ["...(this.there.placesByState ? { accessRev: e.accessRev } : {})", ""], meanwhile],
  ["accessRev for an older server", VAULT, ["this.there.placesByState ? { accessRev: e.accessRev } : {}", "{ accessRev: e.accessRev }"], older],
  ["the last place asked of the server", PAGE, ["if (!on && last && await onlyHere(id)) return;", ""], (o) => lastPlace({ ...o, replace: { ...o.replace, [VAULT]: [['if (!scopes.length) throw new VaultFault("LAST_PLACE");', ""]] } })],
  ["the last place judged by the screen", PAGE, ["if (!on && last && await onlyHere(id)) return;", "if (!on && last) return setOnly(id);"], lastPlaceNoMore],
  ["an unread list taken for an answer", PAGE, ["if (vault.snapshot().failure || !now) return true;", "if (!now) return true;"], lastPlaceNoMore],
  ["the cost not said", PAGE, ["{cost && <PlaceCost", "{false && cost && <PlaceCost"], adds],
  ["the cost not said in the form", "components/vault/EntrySheet.tsx", ['{state?.is === "there" && <PlaceCosts', '{false && state?.is === "there" && <PlaceCosts'], forms],
  ["not said that the project keeps the rest to itself", COST, ['{kind === "project" && <OwnRule />}', ""], adds],
  ["not said in the form", COST, ["{alone && <OwnRule />}", ""], forms],
  ["said without a project", COST, ['login.sites.length > 0 && chosen.some(', 'login.sites.length > 0 || chosen.some('], forms],
  ["maybe said as sure", COST, ['t("Agents of {project} may have to sign in to {site} again."', 't("Agents of {project} have to sign in to {site} again."'], forms],
  ["a workspace signs in again", COST, ['project = kind === "project"', "project = true"], extends_],
  ["without asking not marked", PAGE, ['{e.standing && <Fact>{t("Without asking")}</Fact>}', ""], addsStanding],
  ["without asking not said", PAGE, ["standing = !!cost && ", "standing = false && !!cost && "], addsStanding],
  ["a new login allowed everywhere", PAGE, [" scopes={[scopeOf(place)]}", ""], adds],
  ["the page of the Mac app changes by itself", PAGE, ["if (onWindow) return onWindow();", ""], inTheApp],
  ["after the passkey nothing goes on", WAYS, ["if (vault.snapshot().open) on?.then?.();", ""], enrols],
  ["the list for never always there", "components/settings/VaultSettings.tsx", ["!!state.never?.length &&", "true &&"], never],
];
for (const [what, file, edit, work] of EDITS) test(`sabotage: ${what}`, () => noticed(work({ replace: { [file]: [edit] } }), what));
test("sabotages of the rule", async () => {
  for (const [what, ...edit] of [
    ["a workspace seen as a project", "SCOPE_KINDS.slice(SCOPE_KINDS.indexOf(place.kind))", "SCOPE_KINDS.slice(0)"], ["whose login counts", "=== kind)))) ?? null", '=== kind)))) ?? "all"'],
    ["domains forgotten", "[...e.sites.map(hostOf), ...(e.domains ?? [])]", "e.sites.map(hostOf)"], ["hosts letter by letter", "above.has(name ?? host) || upwards(name ?? host).some((n) => own.has(n))", "own.has(host)"],
    ["a workspace costs nothing", "place.kind === \"workspace\" && (!scopes", "place.kind === \"workspace\" || (!scopes"], ["a switch drops the rest", ": [...scopes, { kind, id }]", ": [{ kind, id }]"],
  ]) {
    const edited = await vaultLib({ replace: { [RULE]: [edit] } });
    try { assert.throws(() => rule(edited.M), assert.AssertionError, what); } finally { edited.drop(); }
  }
});
