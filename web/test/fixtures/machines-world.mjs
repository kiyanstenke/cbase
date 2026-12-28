// Machines without a machine: what the gateway and the person's server answer about them, held in memory and changed by the same requests.
// Only the answers are made up here; that their fields are the ones of the contract is measured in machines.test.mjs. The real parts together:
// server/backend/test/machine-whole.test.js.
//   const w = machinesWorld();                     // two machines, one workspace with two projects
//   w.answer(method, path, body) → { status, json } | null      null: not a route of the machines
//   w.serve(b)                                     hangs it into a component bench
//   w.own, w.here, w.copies                        change them to bring about a state
//   w.services, w.asked                            the services in the copy c1; [what, service, instance] of every start, stop and look at the output
//   w.setup, w.large, w.writes                      what is set up at m1; the files too large to be offered; work goes on there, so no fetch has all of it
//   w.turns, w.stopped                             the chats whose turn runs; the ones that were stopped (the test ends their turn)
export const SHOP = { id: "w1", name: "Shop", path: "/w", createdAt: 1, projects: [{ id: "p1", name: "front", path: "/w/f", createdAt: 1 }, { id: "p2", name: "orders", path: "/w/o", createdAt: 1 }] };
export const CHECKS = {
  disk: { freeBytes: 412e9 }, tools: [{ name: "git", found: true, version: "2.51.0" }, { name: "psql", found: false, version: null }], docker: { running: true, platform: "linux/arm64" },
  cli: { claude: { version: "2.1.354", offered: "2.1.354", bytes: 2e8, signedIn: true, account: "ada@example.com", endsAt: Date.UTC(2027, 10, 20) }, codex: { version: "0.179.0", offered: "0.179.0", bytes: 1e8, signedIn: false, account: null, endsAt: null }, lsp: { installed: false, offered: "1", bytes: 6e7 } },
  permissions: [{ id: "documents", state: "ok" }, { id: "local-network", state: "unasked" }],
};
export const ownMachine = (more = {}) => ({
  id: "m1", name: "Workbench", platform: { os: "darwin", arch: "arm64", name: "macOS 27.0" }, version: "0.19.0", maxChats: 2, state: "ok", stopId: null, connected: true, lastSeenAt: Date.now() - 60e3,
  createdAt: 1000, rev: 1, grants: [], approvers: [], startApproved: false, log: { count: 1284, at: Date.now() - 60e3, brokenAt: null }, ...more,
});
export const grant = (kind, ref, name, more = {}) => ({ grant: `${kind}-${ref}`, kind, ref, name, confirmed: true, approved: false, ...more });
export const copyOf = (id, machineId, more = {}) => ({ id, machineId, kind: "copy", projectId: "p1", workspaceId: "w1", root: "/Users/ada/cbase/shop/front", state: "ready", fetchedAt: Date.now() - 600e3, createdAt: 2000, size: 1.2e9, chatId: null, dirty: false, step: null, branches: [], notes: [], missed: [], error: "", chats: [], begins: false, machineName: "Workbench", home: null, trust: null, data: [], ...more });

export function machinesWorld({ own = [ownMachine()], copies = [], workspaces = [SHOP] } = {}) {
  const w = { own, copies, workspaces, pairings: new Map(), packages: ["darwin-arm64"], can: {}, used: {}, checks: { m1: CHECKS }, defaults: {}, extra: {}, files: null, large: [], setup: null, writes: false, folders: null, refuse: null, seen: [], places: [], data: null, services: null, away: null, project: { whenAway: "wait", awayMinutes: null, backMinutes: null }, asked: [], moved: "now", turn: false };
  const no = (status, code, error, more = {}) => ({ status, json: { error, code, ...more } });
  const ok = (json) => ({ status: 200, json });
  const scopeOf = (q) => { const p = q.get("projectId"); if (p) return { projectId: p, workspaceId: workspaces.find((x) => x.projects.some((y) => y.id === p))?.id }; const ws = !w.before && q.get("workspaceId"); return ws ? { projectId: null, workspaceId: ws } : null; };
  const allowed = (m, s) => { const g = m.grants.filter((x) => (x.kind === "workspace" ? x.ref === s.workspaceId : x.ref === s.projectId)); return g.some((x) => x.confirmed) ? "yes" : g.length ? "unconfirmed" : "no"; };
  w.chats = {}; // chat id → { workspaceId, projectId }
  w.answer = (method, address, body) => {
    const u = new URL(address, "http://x"), p = u.pathname, q = u.searchParams;
    if (!/^\/(gw|api)\/machines|\/place$|\/services\/\d+\/\w+$|\/machine(-files|\/data|\/services|\/fetch|\/away)?$/.test(p)) return null;
    w.seen.push({ method, path: p, body });
    const refused = w.refuse?.(method, p, body);
    if (refused) return refused;
    let m;
    if (p === "/gw/machines") return ok({ machines: w.own, packages: w.packages, offers: [] });
    if ((m = /^\/gw\/machines\/pairings\/([^/]+)(\/approve)?$/.exec(p))) {
      const pairing = w.pairings.get(m[1]);
      if (!pairing) return no(404, "CODE_UNKNOWN", "unknown code");
      return m[2] ? ok({ ok: true }) : ok(pairing);
    }
    if ((m = /^\/gw\/machines\/([^/]+)(?:\/(grants|stop|approvers)(?:\/([^/]+))?)?$/.exec(p))) {
      const one = w.own.find((x) => x.id === m[1]);
      if (!one) return no(404, "MACHINE_UNKNOWN", "Unknown machine");
      const put = (next) => { const after = { ...one, ...next, rev: one.rev + 1 }; w.own = w.own.map((x) => (x.id === one.id ? after : x)); return ok({ machine: after }); };
      if (body?.rev !== undefined && body.rev !== one.rev) return no(409, "REV", "The machine was changed somewhere else meanwhile", { machine: one });
      if (m[2] === "stop") return put({ state: "stopped", stopId: one.connected ? "s1" : null, startApproved: false });
      if (m[2] === "approvers") { put({ approvers: one.approvers.filter((a) => a.id !== m[3]) }); return ok({ ok: true }); }
      if (m[2] === "grants") return put({ grants: body.grants.map((g) => one.grants.find((x) => x.kind === g.kind && x.ref === g.ref) ?? { ...g, grant: `new-${g.ref}`, confirmed: false, approved: false }) });
      if (method === "DELETE") { w.own = w.own.filter((x) => x.id !== one.id); return ok({ ok: true }); }
      const { rev, ...change } = body; void rev;
      return put(change);
    }
    if (p === "/api/machines") {
      const s = q.get("chatId") ? w.chats[q.get("chatId")] ?? { workspaceId: "w1", projectId: null } : scopeOf(q);
      return ok({ machines: w.own.map((x) => ({ id: x.id, name: x.name, platform: x.platform, can: w.can[x.id] ?? ["terminal", "docker", "hardware-key"], connected: x.connected, lastSeenAt: x.lastSeenAt, stopped: x.state === "stopped", allowed: s ? allowed(x, s) : null, slots: { used: w.used[x.id] ?? 0, max: x.maxChats }, checks: w.checks[x.id] ?? null, setup: x.id === "m1" ? w.setup : null, isDefault: Boolean(s?.projectId) && w.defaults[s.projectId] === x.id })) });
    }
    if (p === "/api/machines/copies") return ok({ copies: w.copies.filter((c) => !q.get("machineId") || c.machineId === q.get("machineId")) });
    if (/\/bring$/.test(p)) return ok({ repos: w.brought ?? [{ repo: "", state: "done", paths: [] }] });
    if ((m = /^\/api\/machines\/copies\/([^/]+)\/trust$/.exec(p))) { w.copies = w.copies.map((x) => (x.id === m[1] ? { ...x, trust: null } : x)); return ok({ trust: null }); }
    if ((m = /^\/api\/machines\/copies\/([^/]+)\/fetch$/.exec(p))) {
      const c = w.copies.find((x) => x.id === m[1]);
      if (c?.kind !== "copy") return no(404, "NOT_FOUND", "There is no such copy.");
      w.copies = w.copies.map((x) => (x === c ? { ...x, dirty: w.writes, fetchedAt: Date.now() } : x));
      return ok({ branches: [], news: [], notes: [], fetchedAt: Date.now() });
    }
    if ((m = /^\/api\/machines\/copies\/([^/]+)$/.exec(p))) {
      const c = w.copies.find((x) => x.id === m[1]);
      if (c.kind === "copy" && !c.fetchedAt && !body.force) return no(409, "NOT_FETCHED", "The server has not fetched the work in this folder yet.");
      w.copies = w.copies.filter((x) => x !== c);
      return ok({ ok: true });
    }
    if ((m = /^\/api\/machines\/([^/]+)\/(checks|folders|signin|setup)$/.exec(p))) {
      if (m[2] === "folders" && !q.get("chatId") && !scopeOf(q)) return no(400, "BODY", "For which chat or project? `chatId` or `projectId` is missing."); // `w.before`: a server from before 0.20.1
      if (m[2] === "folders") return ok(w.folders ?? { path: "/Users/ada/code", parent: "/Users/ada", folders: [{ name: "shop", path: "/Users/ada/code/shop" }, { name: "tools", path: "/Users/ada/code/tools" }], more: false });
      if (m[2] === "signin") return { status: 201, json: { terminal: { id: `t-${body.provider}`, shell: body.provider, available: true } } };
      if (m[2] === "checks") return ok({ checks: w.checks[m[1]] ?? CHECKS });
      w.setup = method === "DELETE" ? null : { what: body.what, state: "running", error: "" };
      return method === "DELETE" ? ok({ ok: true }) : { status: 202, json: {} };
    }
    if ((m = /^\/api\/projects\/([^/]+)\/machine$/.exec(p))) {
      body ??= {};
      if ("defaultMachine" in body) w.defaults[m[1]] = body.defaultMachine;
      if ("extraFiles" in body) w.extra[m[1]] = body.extraFiles;
      for (const k of ["whenAway", "awayMinutes", "backMinutes"]) if (k in body) w.project[k] = body[k];
      return ok({ defaultMachine: w.defaults[m[1]] ?? null, extraFiles: w.extra[m[1]] ?? null, ...w.project });
    }
    if ((m = /^\/api\/projects\/([^/]+)\/machine-files$/.exec(p))) { const e = w.extra[m[1]] ?? null; return w.files ? ok({ files: w.files.map((f) => ({ ...f, chosen: e ? e.includes(f.path) : f.chosen })), more: false, large: w.large, asked: e !== null }) : no(404, "NOT_FOUND", "no route"); }
    if (/\/machine\/away$/.test(p)) { // `w.away`: null for a chat in no copy; "wait" ends what the server does by itself
      if (method === "PUT") w.away = { ...w.away, whenAway: body.whenAway, ...(body.whenAway === "wait" ? { onServerSince: null } : {}) };
      return ok({ away: w.away });
    }
    if ((m = /^\/api\/chats\/([^/]+)\/place$/.exec(p))) {
      const state = w.turn && body.when === "afterTurn" ? "afterTurn" : w.moved;
      w.places.push({ chat: m[1], ...body });
      if (state === "now" && body.place !== "server" && !w.copies.some((c) => c.id === `c-${m[1]}`)) w.copies = [...w.copies, copyOf(`c-${m[1]}`, body.place, { chats: [{ id: m[1], title: "" }] })];
      if (state === "building") w.copies = [...w.copies, copyOf(`c-${m[1]}`, body.place, { chatId: m[1], state: "building", fetchedAt: null })];
      return ok({ chat: { id: m[1], workspaceId: "w1", instance: state !== "now" ? w.chats[m[1]]?.instance ?? null : body.place !== "server" ? `machine-c-${m[1]}` : body.instance && body.instance !== "main" ? body.instance : null }, place: body.place, state, ...(state === "building" ? { copy: { id: `c-${m[1]}` } } : {}), ...(body.place === "server" && w.came ? { fetched: { branches: w.came, notes: w.missed ?? [] } } : {}) });
    }
    if (/\/machine\/services$/.test(p)) return w.services ? ok({ machine: { id: "m1", name: "Workbench" }, instance: "p1/machine-c1", services: w.services }) : ok({ machine: null, instance: null, services: [] });
    if ((m = /\/services\/(\d+)\/(start|stop|log)$/.exec(p))) {
      w.asked.push([m[2], Number(m[1]), q.get("instance")]);
      if (m[2] === "log") return ok({ log: "ready on 3000\n" });
      w.services = w.services.map((s) => (s.id === Number(m[1]) ? { ...s, running: m[2] === "start", address: m[2] === "start" && s.port ? `localhost:${s.port}` : null, hasLog: true } : s));
      return m[2] === "start" ? { status: 202, json: { mode: "simple", pid: null, key: "service:1" } } : ok({ killed: 1, stopped: true });
    }
    if (/\/machine\/data$/.test(p)) {
      if (!w.data) return no(404, "NOT_FOUND", "Nothing waits for an answer about data here.");
      if (method === "GET") return ok(w.data);
      w.data = { ...w.data, waits: false, error: "", running: (body.services ?? []).some((x) => x.way === "copy") };
      return { status: 202, json: {} };
    }
    return null;
  };
  w.turns = []; w.stopped = [];
  w.serve = (b) => {
    b.on("GET", /^\/api\/active-runs$/, () => ({ items: w.turns.map((chatId) => ({ id: chatId, kind: "chat", chatId, phase: "running" })), counts: {}, now: Date.now() }));
    b.on("POST", /^\/api\/chats\/([^/]+)\/stop$/, (hit) => { w.stopped.push(hit[1]); w.seen.push({ method: "POST", path: `/api/chats/${hit[1]}/stop` }); return { ok: true }; });
    b.on("GET", /^\/api\/workspaces$/, () => w.workspaces);
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) b.on(method, /^(\/gw\/machines.*|\/api\/machines.*|\/api\/chats\/[^/]+\/(?:place|machine\/.*)|\/api\/projects\/[^/]+\/(?:machine(?:-files)?|services\/\d+\/\w+\?instance=.*))$/, (hit, body) => w.answer(method, hit[1], body) ?? { status: 404, json: { error: `no route ${hit[1]}` } });
  };
  return w;
}
