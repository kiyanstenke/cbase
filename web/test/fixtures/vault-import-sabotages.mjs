// Every sabotage of the import: what is broken, and the work that has to notice it (vault-import-works.mjs). Shared out among
// vault-import-sabotages-1 and -2 (sabotage-parts.mjs).
import { sabotageList } from "./sabotage-parts.mjs";
import { whole, headless, letters, stopped, twoNotes, website, outdated, changed, full, taken, broken, enrols, permission, costs } from "./vault-import-works.mjs";

const { add, part, everyPart } = sabotageList("vault-import", 2);
export { part, everyPart };

const sheet = "components/vault/ImportSheet.tsx";
for (const [file, change, work] of [
  [sheet, ["rest.current = rest.current.slice(n);", ""], stopped], ["lib/vault/vault.ts", ["if (at === 0 && await there(batch))", "if (false)"], stopped],
  [sheet, ["{under.left.length > 0 && (", "{false && ("], whole], ["lib/vault/csv.ts", ["    if (adds.length) {", "    if (false) {"], whole],
  ["lib/vault/vault.ts", ["    await this.load();\n    if (this.view.failure) throw this.view.failure;\n    if (!this.key)", "    if (!this.key)"], outdated], ["lib/vault/vault.ts", ["    if (this.view.failure) throw this.view.failure;\n    if (!this.key)", "    if (!this.key)"], outdated],
  [sheet, ["left: what.length ? [...u.left, line(what.join(\", \"))] : u.left", "left: u.left"], twoNotes], ["lib/vault/vault.ts", ["...(extra.note && next.note !== extra.note ? [\"note\" as const] : [])", ""], twoNotes],
  [sheet, ["...l.left.columns.map(", "...[].map("], twoNotes], [sheet, ["{ sites: l.missing }", "{}"], website],
  [sheet, ["{ password: secret.password, ", "{ "], changed], [sheet, ["onEnrol={onEnrol} /></div></Sheet>;", "/></div></Sheet>;"], enrols],
  [sheet, ["{enrol.sheet}</>", "{!vault.snapshot().open && enrol.sheet}</>"], enrols], ["components/vault/WaysIn.tsx", ["<RoomContext value={on.from}>", "<RoomContext value={null}>"], enrols],
  [sheet, ["over: ended ?", "over: false ?"], permission],
  ["lib/vault/vault.ts", ['...(sites.length < wanted.length ? ["site" as const] : []), ', ""], full], ["lib/vault/vault.ts", ['...(extra.totp && !sameTotp(next.totp, extra.totp) ? ["code" as const] : []), ', ""], full],
  ["lib/vault/vault.ts", ['if (codeOf(x) !== "REV" || again > 2 || !this.newerThan(e)) throw x;', "throw x;"], taken], ["lib/vault/vault.ts", ["{ await this.fetchState(); this.stillOpen(key); this.standsOn(d); }", "{ /* */ }"], taken],
  [sheet, ["if (!(e instanceof BrokenTable)) throw e;", "throw e;"], broken],
  [sheet, ["if (tab.sure) await compare", "if (true) await compare"], letters], [sheet, ["all.length && hasHeader(all[0])", "all.length"], headless],
  [sheet, ['{state?.is === "there" && <PlaceCosts', '{state?.is === "gone" && <PlaceCosts'], costs], [sheet, ["chosen.has(i) && l.state !== \"lacks\"), adding", "chosen.has(i)), adding"], costs], [sheet, [" named={10} />", " />"], costs],
]) add(change[0], () => work({ replace: { [file]: [change] } }));
