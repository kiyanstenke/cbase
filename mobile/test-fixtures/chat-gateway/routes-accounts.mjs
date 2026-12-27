// Several accounts per provider and the choice of a workspace, in memory. Fields, codes and events are the contract's own
// (server/backend/electron/server/account/accounts-contract.js, imported, so nothing here can be called otherwise); held against it by
// web/test/accounts-binding.test.mjs. With one account per provider (the seed) every other route answers as before.
//   POST /fixture/accounts { several: true }          a second account of each provider ("Work", build@example.com, "Research")
//   POST /fixture/accounts { connected: { "<id>": true } }     somebody finished (or lost) a sign-in
//   POST /fixture/accounts { running: { "<id>": [{ chatId, title }] } }   what runs with it
//   POST /fixture/accounts { usage: { "<id>": 93 } }  the used share of its window in percent; null = the question fails, also that for a credit
//   POST /fixture/accounts { twice: "<id>" }          somebody signed in with it as the first account: the server refuses that and clears it away
//   POST /fixture/accounts { firstKey: "" }           the key of the first OpenRouter account, "" = none
//   GET  /fixture/accounts                            { accounts, choice, calls: [{ method, path, body }] }
import { ACCOUNTS_EVENT, ACCOUNT_CODES, ACCOUNT_FIELDS, ACCOUNT_NAME_MAX, CHOICE_EVENT, CHOICE_FIELDS } from "../../../server/backend/electron/server/account/accounts-contract.js";
import { T } from "../../../server/backend/electron/server/i18n.js";
import { S, json, body, chatEvent, globalEvent, limitEvent, terminalId, workspaceId2, NEXT } from "./state.mjs";
import { listedWorkspaces } from "./routes-deletion.mjs";

const NAME = { claude: "Claude", codex: "Codex", openrouter: "OpenRouter" };
const HOUR = 3_600_000;
let accounts, choice, running, usage, calls, made, refused;
export function resetAccounts() {
  accounts = [
    { id: "claude", name: "", address: "anna@example.com", plan: "max", connected: true },
    { id: "codex", name: "", address: "anna@example.com", plan: "plus", connected: true },
    { id: "openrouter", name: "", address: "", plan: "", connected: false },
  ];
  choice = new Map();
  running = {};
  usage = {};
  calls = [];
  made = 0;
  refused = [];
}
resetAccounts();
const FURTHER = [
  { id: "claude-1a2b3c4d", name: "Work", address: "team@example.com", plan: "team", connected: true },
  { id: "codex-9f8e7d6c", name: "", address: "build@example.com", plan: "pro", connected: true },
  { id: "openrouter-0a1b2c3d", name: "Research", address: "", plan: "", connected: true },
];

const providerOf = (id) => CHOICE_FIELDS.find((p) => id === p || id.startsWith(`${p}-`));
const mine = (provider) => accounts.filter((a) => providerOf(a.id) === provider).sort((a, b) => Number(b.id === provider) - Number(a.id === provider));
/** What a workspace works with, all three ids. */
export const choiceOf = (workspace) => Object.fromEntries(CHOICE_FIELDS.map((p) => [p, choice.get(`${workspace} ${p}`) ?? p]));
const isConnected = (a) => (a.id === "openrouter" ? Boolean(S.openrouter.key) : a.connected);
function view(a) {
  const provider = providerOf(a.id);
  const all = {
    id: a.id, provider, first: a.id === provider, name: a.name, label: a.name || a.address || `${NAME[provider]} ${mine(provider).indexOf(a) + 1}`,
    address: a.address, plan: a.plan, connected: isConnected(a),
    workspaces: listedWorkspaces().filter((w) => choiceOf(w.id)[provider] === a.id).map((w) => w.id), running: (running[a.id] ?? []).length,
  };
  return Object.fromEntries(ACCOUNT_FIELDS.map((f) => [f, all[f]]));
}
const changed = () => globalEvent({ type: ACCOUNTS_EVENT });
/** Whether the first account of a provider is signed in (`/api/providers` without a workspace). */
export const firstConnected = (provider) => isConnected(accounts.find((a) => a.id === provider));
const refuse = (res, status, code, error, more = {}) => json(res, status, { error, code, ...more });

/** The rings, limits and credit of a further account: numbers of its own. */
function usageOf(path, id) {
  const provider = providerOf(id), whose = mine(provider).length > 1 ? { accountLabel: view(accounts.find((a) => a.id === id)).label } : {};
  const reset = (h) => new Date(Date.now() + h * HOUR).toISOString(), used = usage[id] ?? 38;
  const ring = { group: "session", scope: "", percent: used, resetsAt: reset(3), windowMinutes: 300, reached: used >= 100 };
  if (path === "/api/usage") return { fiveHour: { utilization: used, resetsAt: reset(3) }, sevenDay: { utilization: 21, resetsAt: reset(70) }, ring, blocking: null, ...whose };
  if (path === "/api/usage/codex") return { connected: true, planType: "pro", primary: { usedPercent: used, windowMinutes: 300, resetsAt: reset(3) }, secondary: { usedPercent: 55, windowMinutes: 10080, resetsAt: reset(60) }, ring, blocking: null, ...whose };
  if (path === "/api/usage/claude-limits") return { measuredAt: Date.now() - 2 * 60_000, window: [{ id: "session", group: "session", area: "", percent: used, resetsAt: reset(3) }, { id: "weekly_all", group: "weekly", area: "", percent: 21, resetsAt: reset(70) }] };
  return { known: true, totalUsd: 50, consumedUsd: 8.5, restUsd: 41.5, keyLimitUsd: null, keyRestUsd: null, at: Date.now() - 20_000 };
}

export async function routesAccounts(ctx) {
  const { req, res, url, path, method } = ctx;
    if (path === "/fixture/accounts" && method === "GET") return json(res, 200, { accounts: accounts.map(view), choice: choiceOf(listedWorkspaces()[0]?.id), calls });
    if (path === "/fixture/accounts" && method === "POST") {
      const b = (await body(req)) || {};
      if (b.several) { accounts.push(...FURTHER.filter((f) => !accounts.some((a) => a.id === f.id)).map((f) => ({ ...f }))); S.openrouter.key ||= "or-key-1"; }
      for (const [id, on] of Object.entries(b.connected ?? {})) for (const a of accounts) if (a.id === id) a.connected = on === true;
      Object.assign(running, b.running ?? {});
      Object.assign(usage, b.usage ?? {});
      const twice = accounts.find((a) => a.id === b.twice);
      if (twice) {
        accounts = accounts.filter((a) => a !== twice);
        refused.push({ account: twice.id, error: T`This account is already connected as “${view(accounts.find((a) => a.id === providerOf(twice.id))).label}”.` });
      }
      if (typeof b.firstKey === "string") S.openrouter.key = b.firstKey;
      changed();
      return json(res, 200, { accounts: accounts.map(view) });
    }
    if (path === "/api/accounts" && method === "GET") return json(res, 200, { accounts: CHOICE_FIELDS.flatMap(mine).map(view), refused });
    if (path === "/api/accounts" && method === "POST") {
      const b = (await body(req)) || {}, money = b.provider === "openrouter";
      calls.push({ method, path, body: b });
      if (!CHOICE_FIELDS.includes(b.provider)) return json(res, 400, { error: "The field “provider” is missing or unknown." });
      if (money && !(String(b.name ?? "").trim() && String(b.apiKey ?? "").trim())) return json(res, 400, { error: "Name and key are needed." });
      const same = money && accounts.find((a) => a.key === b.apiKey);
      if (same) return refuse(res, 409, ACCOUNT_CODES.known, T`This key is already connected as “${view(same).label}”.`);
      const a = { id: `${b.provider}-${String(++made).padStart(8, "0")}`, name: String(b.name ?? "").trim(), address: "", plan: "", connected: money, key: b.apiKey };
      accounts.push(a);
      changed();
      return json(res, 201, { account: view(a) });
    }
    const one = path.match(/^\/api\/accounts\/([^/]+)$/);
    if (one) {
      const a = accounts.find((x) => x.id === one[1]);
      if (!a) return refuse(res, 404, ACCOUNT_CODES.unknown, "There is no such account.");
      if (method === "PATCH") {
        const b = (await body(req)) || {};
        calls.push({ method, path, body: b });
        if (typeof b.name === "string") a.name = b.name.trim().slice(0, ACCOUNT_NAME_MAX);
        else if (!b.apiKey) return json(res, 400, { error: "Nothing to change." });
        changed();
        return json(res, 200, { account: view(a) });
      }
      if (method === "DELETE") {
        calls.push({ method, path });
        const v = view(a);
        if (v.first) return refuse(res, 400, ACCOUNT_CODES.first, "The first account cannot be removed.");
        const held = { workspaces: listedWorkspaces().filter((w) => v.workspaces.includes(w.id)).map((w) => ({ id: w.id, name: w.name })), running: running[a.id] ?? [] };
        if (held.workspaces.length || held.running.length) return refuse(res, 409, ACCOUNT_CODES.inUse, "This account is still in use. Choose another one there first.", held);
        accounts = accounts.filter((x) => x !== a);
        changed();
        return json(res, 200, { ok: true });
      }
    }
    const put = path.match(/^\/api\/workspaces\/([^/]+)\/accounts$/);
    if (put && method === "PUT") {
      const b = (await body(req)) || {};
      calls.push({ method, path, body: b });
      const a = accounts.find((x) => x.id === b.account && providerOf(x.id) === b.provider);
      if (!b.provider || !b.account) return json(res, 400, { error: "The fields “provider” and “account” are needed." });
      if (!a) return refuse(res, 400, ACCOUNT_CODES.unknown, "There is no such account.");
      if (!isConnected(a)) return refuse(res, 409, ACCOUNT_CODES.signedOut, "This account is signed out.");
      choice.set(`${put[1]} ${b.provider}`, a.id);
      globalEvent({ type: CHOICE_EVENT, workspaceId: put[1], accounts: choiceOf(put[1]) });
      const goesOn = S.limitWait?.provider === b.provider && put[1] !== workspaceId2;
      if (goesOn) {
        S.limitWait = null;
        chatEvent({ type: "harness", subtype: "limit_line", line: { kind: "retry", switched: "account", text: `Continuing with ${view(a).label}.` } });
        limitEvent();
      }
      return json(res, 200, { accounts: choiceOf(put[1]), continued: goesOn ? 1 : 0 });
    }
    // The sign-in of a further account is a terminal like the first one's; the first keeps its own routes.
    const way = path.match(/^\/api\/account\/(codex\/)?(connect|logout)$/);
    if (way && method === "POST") {
      const b = (await body(req)) || {}, id = b.account ?? (way[1] ? "codex" : "claude");
      calls.push({ method, path, body: b });
      const a = accounts.find((x) => x.id === id);
      if (!a) return refuse(res, 404, ACCOUNT_CODES.unknown, "There is no such account.");
      if (way[2] === "connect") return json(res, 200, { id: terminalId, available: true });
      a.connected = false;
      if (mine(providerOf(id)).length > 1) changed(); // of the only one nobody is told
      return json(res, 200, { ok: true });
    }
    const asked = url.searchParams.get("account");
    if (method === "GET" && path.startsWith("/api/usage")) {
      if (asked && !accounts.some((a) => a.id === asked)) return refuse(res, 404, ACCOUNT_CODES.unknown, "There is no such account.");
      const id = asked ?? (path === "/api/usage/codex" ? "codex" : "claude");
      if (usage[id] === null) return json(res, 503, { error: "The measurement failed." });
      if (/^\/api\/usage(\/codex|\/claude-limits|\/openrouter-credit)?$/.test(path) && ((asked && !CHOICE_FIELDS.includes(asked)) || (mine(providerOf(id)).length > 1 && /^\/api\/usage(\/codex)?$/.test(path)) || (usage[id] !== undefined && !path.endsWith("credit")))) return json(res, 200, usageOf(path, id));
    }
    return NEXT;
}
