// Every sabotage of the page of the logins: what is broken, and the work that has to notice it (vault-kept-works.mjs). Shared out among
// vault-kept-sabotages-1 to -4 (sabotage-parts.mjs).
import { sabotageList } from "./sabotage-parts.mjs";
import { vaultLib } from "./vault-lib.mjs";
import {
  clock, session, gone, lost, outdated, claims, forms, together, again, closed, covered, late, other, leaves, understood, account, putBack, reopened, newKey, lacking, ended, codeOut, lostEnd, revoked, bothSwitched, fewer, staleList, overHttp, refusedCode,
} from "./vault-kept-works.mjs";

const { add, part, everyPart } = sabotageList("vault-kept", 4);
export { part, everyPart };

const entry = "components/vault/EntrySheet.tsx", parts = "components/vault/parts.tsx", vault = "lib/vault/vault.ts", requests = "lib/vault/requests.ts";
const pure = async (replace) => { const l = await vaultLib({ replace }); try { forms(l.M); } finally { l.drop(); } };
for (const [change, work] of [
  ['one(["device", "passkey"] as const, w.kind, "wraps.kind")', '"passkey" as const'], ['flag(r.standing, "standing")', "r.standing === true"],
  ["n === null || n <= 8.64e15 ? n : bad(what)", "n"], ["if ((standing && !hasPassword) || (standingTotp && (!standing || !hasTotp)))", "if (false)"], ["(new Set(all.map(id)).size === all.length ? all : bad(what))", "all"],
]) add(change, () => pure({ [requests]: [[change, work]] }));
add("what was refused", () => pure({ [requests]: [['one(["login", "code"] as const, r.rejectedPurpose ?? "login", `${at}rejectedPurpose`)', '(r.rejectedPurpose ?? "login") as Refused']] }));
add("websites", () => pure({ [requests]: [['.map((x) => originIn(x, "sites"))', '.map((x) => str(x, "sites"))']] }));
for (const [file, change, work] of [
  [entry, ["if (!open && !touched && !work.running)", "if (!open && !work.running)"], clock],
  // Two of them: one drops the values, the other does not even draw them once more.
  [entry, [["if (!open) setEditing((e) => e && { stored: null });", ""], ["stored={open ? editing.stored : null}", "stored={editing.stored}"]], closed],
  [entry, ["if (!open && !touched && !work.running) leaves.current();", ""], clock],
  [parts, ["if (entered()) setAsks(true); else onClose();", "onClose();"], clock],
  [parts, ["const over = await signedOut(e);", "const over = false;"], session],
  ["components/settings/VaultSettings.tsx", ["      {chosen && <EntrySheet", '      {state?.is === "there" && chosen && <EntrySheet'], gone],
  [vault, ["if (now?.cipher !== cipher) {", "if (true) {"], lost],
  [vault, ['"REV", "VAULT_EXISTS"', '"VAULT_EXISTS"'], outdated],
  [vault, ["this.known.switchedOn(s.userId, e.id) : null;", '"both" : null;'], claims],
  [vault, ['this.known.switched(this.there.userId, e.id, withCode && e.hasTotp ? "both" : "password");', ""], claims],
  [vault, ['covers === "both" && e.standingTotp', "e.standingTotp"], covered],
  [entry, ["f in m && !same(f, x, old)\n  &&", ""], together], [entry, [": !same(f, now, old) &&", ": "], together], [entry, ["go(without(mine, clash.fields))", "go(mine)"], together],
  [vault, ["now.cipher === lost.cipher", "false"], again],
  [vault, ["if (this.locks !== at) {", "if (false) {"], late], [vault, ["if (this.wake() || !this.key)", "if (!this.key)"], late], [vault, ["{ if (!this.wake()) this.stay(); }", "{ this.stay(); }"], late],
  [vault, ["if (this.owner !== a.userId) {", "if (false) {"], other], ["components/settings/VaultSettings.tsx", ['if (codeOf(failure) === "OTHER_ACCOUNT") return', "if (false) return"], other],
  [parts, ["held = running && !work?.reads;", "held = running;"], leaves], ["lib/vault/ask.ts", ["signal: AbortSignal.timeout?.(ANSWER_MS), ", ""], leaves],
  ["components/settings/VaultSettings.tsx", ["vault.forgetVault()", "vault.forgetServer()"], understood],
  ["lib/vault/fault.ts", ['.startsWith("/gw/")', '.startsWith("/")'], understood], ["components/settings/VaultSettings.tsx", ["|| (site !== null &&", "|| (false && site !== null &&"], understood],
  [entry, ["!!navigator.clipboard", "true"], understood], ["components/vault/Manage.tsx", ["else await vault.openWithPassword(password);", ""], understood],
  [entry, ["m = without(m, ALL.filter((f) => f in m && same(f, x, old)));", ""], putBack], [entry, ["setBase(other); setMine(m); onStored(theirs);", "setBase(other); onStored(theirs);"], putBack],
  [entry, ["!work.running && !unread) again();", "!work.running && !work.error) again();"], reopened],
  ["components/vault/WaysIn.tsx", ["{known && small && missed &&", "{false &&"], lacking],
  [entry, ["if (base.keyGen === state.keyGen) return", "if (true) return"], newKey], [entry, ["now.rev === base.rev ? [] :", "true ? [] :"], newKey], [entry, ["<OpenButton small onEnrol={enrol.start} />", "<OpenButton small />"], newKey],
  [entry, ["if (ended && !(", "if (false && !("], ended],
  [vault, [': old?.standingTotp && !after.standingTotp ? "code"', ': false ? "code"'], codeOut], [vault, ["return lost && lost.cipher === e?.cipher ? lost.before : e;", "return e;"], lostEnd],
  [vault, ["{ await this.fetchState(); this.stillOpen(key); this.standsOn(d); }", "{ /* */ }"], revoked], [vault, ["now.rev !== d.rev || now.accessRev !== d.accessRev", "now.rev !== d.rev"], revoked],
  [vault, ["    this.known.sawStanding(a.userId, a.entries);\n", ""], revoked], [vault, ["    this.known.sawStanding(s.userId, entries);\n", ""], revoked], [entry, ["valuesOf(base, stored, hand)", "valuesOf(base, stored)"], revoked],
  [entry, ['f === "standing" ?', "false ?"], bothSwitched], [entry, ["[other, theirs, vault.standingByHand(other)]", "[b, prior, known]"], fewer],
  [vault, ["accessRev: d.accessRev } : {}", "accessRev: this.entry(d.id)?.accessRev } : {}"], staleList],
  [entry, ["scopes: old.scopes, ...m", "...m"], newKey], [entry, ["if (deleted && !enrol.sheet)", "if (deleted)"], newKey], [entry, ["{deleted.lost.length > 0 &&", "{false &&"], newKey],
  [entry, ["disabled={!v.password || never ||", "disabled={!v.password ||"], overHttp], [entry, ["{!locked && !never && asking.length > 0 &&", "{false &&"], overHttp],
  // The form and the vault under it each hold the readable password back.
  [entry, ["never = sites.length > 0 && asking.length === sites.length;", "never = false;"], overHttp], [vault, ["d.secret.password && d.sites.some(standingSite) ?", "d.secret.password ?"], overHttp],
  [vault, ['if (!e.sites.some(standingSite)) throw new VaultFault("STANDING_HTTP");', ""], overHttp],
  ["components/settings/VaultSettings.tsx", ['e.rejectedPurpose === "code" ? t("Code refused") :', ""], refusedCode], [entry, ['entry.rejectedPurpose === "code" ? t(', "false ? t("], refusedCode],
  ["components/vault/Manage.tsx", ["outcomeText(r.outcome, t, r.purpose)", "outcomeText(r.outcome, t)"], refusedCode],
  ["lib/vault/accounts.ts", ["said ? said : faultText(e, t)", "said ? said : (e as Error).message"], account],
]) add(String(change[0]), () => work({ replace: { [file]: Array.isArray(change[0]) ? change : [change] } }));
