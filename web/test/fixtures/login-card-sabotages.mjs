// Every sabotage of the sign-in card: what is broken, and the work that has to notice it (login-card-works.mjs). Shared out among
// login-card-sabotages-1 to -3 (sabotage-parts.mjs).
import { vaultLib } from "./vault-lib.mjs";
import { sabotageList } from "./sabotage-parts.mjs";
import {
  COMPOSER, LIB, STAGE, answers, bell, cannot, codes, deletedMeanwhile, details, embedded, everyWay, foreign, inTheApp, late, later, lists, missing, named, nameless, nowhere, noQuestion, oneEach, otherSuccess, refused, refusedWhat, secondStep, sentences, shownOnly, slept, stored, swapped, toast, twoPlaces, typed, waiting, words,
} from "./login-card-works.mjs";

const { add, part, everyPart } = sabotageList("login-card", 3);
export { part, everyPart };

const bubbles = "components/chat/chatBubbles.ts", card = "components/LoginCard.tsx", sheet = "components/vault/LoginSheet.tsx", flow = "lib/vault/login-flow.ts";
const pure = async (replace) => { const l = await vaultLib({ more: LIB, replace }); try { everyWay(l.M); } finally { l.drop(); } };
for (const [file, change, work] of [
  [bubbles, ["if (there) there.login = laterCard(there.login!, card);\n      else if (card)", "if (card)"], pure],
  [bubbles, ["if (bubbles.some((b) => b.login?.id === card.id)) return takeLogin(bubbles, card);", ""], pure],
  [bubbles, ["if (login && bubbles.some((b) => b.login?.id === login.id)) return takeLogin(bubbles, login);", ""], pure],
  ["lib/login-card.ts", ["if (!moved.size) return", "return"], pure],
  ["components/vault/AgentWords.tsx", ['[t("Name, in the agent’s words"), card.agentName], ', ""], sentences],
  ["components/vault/AgentWords.tsx", ["<div className=\"text-[11.5px]\">{label}</div>", "<div className=\"text-[11.5px]\">{label}: “{text}”</div>"], sentences],
  [card, [' || card.status === "second_step";', ";"], sentences], [card, ["setByHand(!unsafe);", "setByHand(true);"], sentences], [card, ["sites={warned}", "sites={[]}"], sentences],
  [card, ["busy = card.actions.length === 0;", "busy = false;"], sentences],
  [card, ['{may("anew")\n', "{false\n"], sentences],
  [STAGE, ["chatId !== activeId && !chats.some((c) => c.id === chatId)", "false"], deletedMeanwhile],
  ["lib/vault/texts.ts", ['case "ambiguous": return t("There is more', 'case "ambiguous": return null; case "x": return t("There is more'], sentences],
  ["components/NoticeMark.tsx", ['|| e.kind === "login") && !!e.resolved', ") && !!e.resolved"], bell],
  [COMPOSER, ['wfRun?.status === "waiting" && wfRun.pending !== "agent_login"', 'wfRun?.status === "waiting"'], noQuestion],
  [STAGE, ['wfRun.pending === "agent_login" ? t("waiting for your sign-in")', 'false ? ""'], noQuestion],
  ["components/chat/chatTabs.ts", ["const signIn = waiting &&", "const signIn = false &&"], noQuestion],
  ["lib/run-description.ts", ['run.workflow?.pending === "agent_login" || run.id.startsWith("login:")', 'run.workflow?.pending === "agent_login"'], lists],
  ["lib/run-description.ts", ['run.workflow?.pending === "agent_login" || run.id', "run.id"], lists],
  ["components/workflow/WorkflowRunsPane.tsx", ['r.pending === "agent_login"', "false"], lists],
  ["components/NoticeMark.tsx", ['"review", "login", "trigger"', '"review", "trigger"'], toast],
  ["components/ServiceToasts.tsx", ["if (e.chatId && e.workspaceId) openCodingChat(e.chatId, e.workspaceId, { board: boardEntryOf(e.boardEntry) });\n    else if (e.chatId)", "if (false)"], toast],
]) add(change[0], () => work({ [file]: [change] }));
// Two hold the cursor in a sheet: the field that does not take it, and the sheet that takes it back.
add("the cursor in the new chat", () => deletedMeanwhile({ [COMPOSER]: [["if (hero) takeFocus(ta, { yields: true });", "ta?.focus();"]], "lib/modal-room.ts": [['document.addEventListener("focusin", focused, true); }', "}"]] }));
for (const [file, change, work] of [
  [sheet, [["if (!wasOpen) vault.lock(); }, [wasOpen]", "}, [wasOpen]"], ["finally { if (!wasOpen) vault.lock(); }\n    }).then", "finally { /* */ }\n    }).then"]], stored],
  [sheet, ["finally { if (!wasOpen) vault.lock(); }\n    }).then", "finally { /* */ }\n    }).then"], oneEach],
  [sheet, ["const elsewhere = gone || (!work.running && (", "const elsewhere = gone || (false && ("], answers],
  [card, ['if (await tell("anew")) toBrowser();', "toBrowser();"], answers], [card, ['!humanOnly && may("done") && <div', "!humanOnly && !busy && <div"], answers],
  [sheet, ["const waits = missing &&", "const waits = false &&"], later], [sheet, ["const form = typing ||", "const form = !!page ||"], later],
  [sheet, ['if (codeOf(failure) === "OTHER_ACCOUNT") flow.discard();', ""], foreign], [flow, ["if (mine !== this.opening) return;", ""], waiting], [flow, ['globalThis.window?.addEventListener("beforeunload", this.stays);', ""], waiting], [flow, ['if (!fields.includes("code") && this.typed?.outcome !== "signed_in") this.discard();', ""], waiting],
  [flow, ["body: JSON.stringify({ entryId, sealed })", "body: JSON.stringify({ entryId, sealed, password: (await value() as { password?: string }).password })"], typed],
  [flow, ['if (t.outcome === "sent" || (codeNext && c?.open !== false)) return this.show({ offer: "waits" });', 'return this.show({ offer: "sure" });'], typed],
  [flow, ["    this.discard();\n  }\n\n  // ── Saving", "  }\n\n  // ── Saving"], refused],
  [flow, ["if (a.origin !== b.origin || a.topOrigin !== b.topOrigin || a.purpose", "if (a.purpose"], late],
  [flow, ["if (Date.now() >= this.until) asked = await this.again(asked);", ""], late],
  [sheet, ["if (!page || waits || !typing) {", "if (!page || waits || !typing || elsewhere) {"], shownOnly],
  [sheet, ["asked={elsewhere ? null : asked}", "asked={page}"], shownOnly],
  ["components/vault/parts.tsx", ["if (entered()) setAsks(true); else onClose();", "onClose();"], shownOnly],
  ["components/vault/parts.tsx", ["const over = await signedOut(e);", "const over = false;"], shownOnly],
  [flow, ['if (entry.username !== shown.username) throw Object.assign(new Error("REV"), { code: "REV" });', ""], swapped],
  [flow, ["c.origin === t.origin && ", ""], otherSuccess],
  [flow, ['(c.purpose === "code" || c.requestId === t.requestId)', "true"], otherSuccess],
  [flow, ["if (through && !this.followed) return", "if (false) return"], otherSuccess],
  [sheet, ["const [meant, setMeant] = useState(origin), other = typed && meant !== origin;", "const [meant, setMeant] = useState(origin), other = false;"], shownOnly],
  [flow, ["place ? all.find((e) => e.scopes.some(", "place ? all.find((e) => e.scopes.length || e.scopes.some("], twoPlaces], [flow, ["if (this.stillNamed(named) === null) return;", ""], twoPlaces], [flow, ["if (this.stillNamed(named) === null) return;", ""], named],
  ["lib/vault/vault.ts", ["const scopes = e.scopes.length ? e.scopes : places;", "const scopes = e.scopes;"], nowhere], [sheet, ["{elsewhere.scopes.length\n", "{true\n"], nowhere],
  [flow, ['} else if (how === "replace") {', '} else if (how === "replace" || this.twinsOfTyped().here) {'], named], [flow, ["    this.discard(); // with its offer", "    this.drop(); // with its offer"], named],
  [flow, ["ends = (await this.vault.replacePassword(twin, t.password, t.origin, t.scopes))?.ended ?? null;", "await this.vault.replacePassword(twin, t.password, t.origin, t.scopes);"], named], [sheet, ["{request.fields.includes(\"password\") && (offer", "{false && (offer"], named],
  [sheet, ["{!elsewhere && <AgentWords card={from ? { ...card, reason: request.reason } : card} />}", ""], stored],
  [flow, [' || t.outcome === "second_step"', ""], secondStep],
  [flow, ['globalThis.window?.addEventListener("focus", this.stale);', ""], slept], [flow, ['globalThis.document?.addEventListener("visibilitychange", this.stale);', ""], slept],
  [sheet, ["{canOpen && missed &&", "{false && missed &&"], missing], [sheet, ["{missed && support", "{false && support"], missing], ["components/vault/WaysIn.tsx", ['setMissed(codeOf(e) === "PASSKEY_CANCELLED")', "setMissed(false)"], missing],
  [flow, ["if (!t || this.stale()) return;", "if (!t) return;"], slept], [flow, ["    if (this.stale()) return;\n    const t", "    const t"], slept],
  [flow, ["sites: [t.origin]", "sites: [t.origin, \"https://shop.example.com\"]"], embedded],
  ["lib/vault/texts.ts", ['    case "BUSY":', '    case "x":'], cannot], ["lib/vault/texts.ts", ['    case "NO_FORM": {', '    case "x": {'], cannot], ["lib/vault/texts.ts", ["NO_FORM_STATUSES.find((s) => s === status) ??", ""], cannot],
  ["lib/vault/texts.ts", ["t, detailOf(status, detail))", "t, detail as string)"], cannot], [flow, ["(all[f] ? [[f, all[f]]] : [])", '[[f, all[f] ?? ""]]'], nameless], [flow, ['v.code?.replace(/\\s+/g, "")', "v.code"], codes],
  [sheet, ['(c.rejectedPurpose === "code") === page!.request.fields.includes("code") ? c.rejectedAt : null', "c.rejectedAt"], refusedWhat],
  ["lib/shell-bridge.ts", ['return typeof shellBridge(w)?.vault?.open === "function";', "return false;"], inTheApp],
]) add(String(change[0]), () => work({ replace: { [file]: Array.isArray(change[0]) ? change : [change] } }));
for (const change of [["\\u2057\\u02ba\\u02dd\\u02ee", ""], ["\\ua78b\\ua78c\\uff07]+/gu", "\\uff07]+/gu"], ["\\u275b-\\u275e", ""], ["\\u{1f676}-\\u{1f678}", ""], ["\\p{Default_Ignorable_Code_Point}", ""], [".slice(0, 3)", ""], ["slice(0, 24)", "slice(0, 40)"], ["\\u055a\\u05f3\\ua78b\\ua78c\\uff07]+/gu", "\\u055a\\u05f3\\ua78b\\ua78c\\uff07]{9,}/gu"]]) {
  add(change[0], async () => { const l = await vaultLib({ more: LIB, replace: { "lib/login-card.ts": [change] } }); try { words(l.M); } finally { l.drop(); } });
}
add("detail", async () => { const l = await vaultLib({ more: LIB, replace: { "lib/login-card.ts": [["detail: detailOf(c.status, c.detail)", "detail: orNull(c.detail)"]] } }); try { details(l.M); } finally { l.drop(); } });
add("detail of another result", async () => { const l = await vaultLib({ more: LIB, replace: { "lib/login-card.ts": [['return status === "certificate_warning" && typeof', "return typeof"]] } }); try { details(l.M); } finally { l.drop(); } });
add("tasks", () => lists({ "components/chat/TasksPill.tsx": [['if (p.waitsForLogin) return t("waiting for your sign-in");', ""]] }));
add("graph run", () => lists({ "lib/graph-runs.ts": [['run.wait?.kind === "agent_login"', "false"]] }));
