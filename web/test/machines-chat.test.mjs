// Where a chat works, chosen by a person at the chat: the REAL ChatPane against invented machines (fixtures/machines-chat-bench.mjs). The server's
// side of the move: server/backend/test/machine-place.test.js. What stands at a chat that is there: machines-chat-there.test.mjs.
//
//   (a) the menu lists every machine; one that cannot be chosen says why and offers what can be done about it here
//   (b) nothing moves before the yes; a draft becomes a chat only with it; a refusal stands there as the server says it and the chat stays
//   (c) where a turn runs there are two ways, and the one that was clicked goes out; work that cannot move is named before it ends
//   (d) a chat without a project can only go into a folder; the files outside of Git are saved before the copy is made, those with secrets
//       are named without unfolding the list, and as long as nobody knows them that is said
//   (e) a sheet belongs to the chat or the draft it was opened for, and a draft hands it on to the chat made of it
//   (g) in a narrow window the button of the place drops the project before it cuts the place
//   (f) before the yes stands what is missing there for this chat: its program, or a sign-in; whether it runs there without asking, with the
//       switch; and for a model on the server that the next step waits without a connection. For Claude, Codex and OpenRouter
//
// Every case runs once as it is and once with its sabotage (second entry), which a check has to notice.
//
// Run:  node --test web/test/machines-chat.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { held } from "./fixtures/component-bench.mjs";
import { FOLDER, MENU, MOVE, PLACE, PROGRAM, allowed, at, inCopy } from "./fixtures/machines-chat-bench.mjs";
import { CHECKS, SHOP, ownMachine } from "./fixtures/machines-world.mjs";

const PATCHED = { id: "A", workspaceId: "w1", projectId: "p1", folderId: null, title: "Chat A", effort: "medium", contextTokens: 0, goal: "", contextSummary: "", createdAt: 1, updatedAt: 1 };

cases(test, assert, {
  "machines at a chat: the menu says of each whether it can be chosen, and why not": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    const row = (id) => h.q(`[data-chat-machine="${id}"]`);
    await h.see('[data-chat-machine="m1"]');
    assert.equal(["m1", "m2", "m3", "m4"].map((id) => `${id} ${row(id).disabled ? "off" : "on"}`).join(), "m1 on,m2 off,m3 off,m4 off");
    assert.match(row("m2").textContent, /not connected/);
    assert.match(row("m3").textContent, /Not allowed for this project/);
    assert.match(row("m4").textContent, /stopped/);
    assert.equal(Boolean(h.q('[data-chat-machine-allow="m3"]')) && Boolean(h.q('[data-chat-machine-start="m4"]')) && !h.q('[data-chat-machine-allow="m2"]'), true);
    await h.press('[data-chat-machine-allow="m3"]');
    h.b.click(await h.see('[data-machine-allow="workspace"] input'));
    await h.press("[data-machine-allow-yes]");
    await h.see("[data-machine-allow-done]");
    assert.equal(JSON.stringify(h.sent("PUT", /m3\/grants$/)[0].body.grants), JSON.stringify([{ kind: "workspace", ref: "w1", name: "WS" }]));
  }, { own: [allowed(), allowed({ id: "m2", name: "Cellar", connected: false }), ownMachine({ id: "m3", name: "Laptop" }), allowed({ id: "m4", name: "Attic", state: "stopped", stopId: "s" })] }), { [MENU]: [['disabled={!chosen && r.situation !== "ready"}', "disabled={false}"]] }],

  "machines at a chat: nothing moves before the yes, then the chat works there": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.see("[data-machine-move]");
    assert.equal(Boolean(h.q('[data-machine-move="now"]')), false, "no turn runs, so there is only one way");
    assert.equal(w.places.length, 0);
    await h.press('[data-machine-move="afterTurn"]');
    await h.gone("[data-machine-move]");
    assert.equal(JSON.stringify(w.places), JSON.stringify([{ chat: "A", place: "m1", when: "afterTurn" }]));
    await h.b.until(() => /Workbench/.test(h.label()), "the button names the machine");
    await h.menu();
    await h.b.until(() => h.q('[data-chat-machine="m1"]')?.getAttribute("aria-checked") === "true", "it is the chosen one");
    assert.equal(h.q('[data-chat-instance-choice="main"]').getAttribute("aria-checked"), "false");
  }), { [PLACE]: [["placed(answer.chat.id, answer.chat.instance);", ""]] }],

  "machines at a chat: a refusal stands there and the chat stays": [at(async (s, w, h) => {
    await s.go("A");
    w.refuse = (method, p) => (/\/place$/.test(p) ? { status: 409, json: { code: "MACHINE_PLACE", error: "The project is only a part of a repository." } } : null);
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.press("[data-machine-move]");
    assert.match((await h.see("[data-machine-move-error]")).textContent, /The project is only a part of a repository\./);
    assert.match(h.label(), /Server/);
  }), { [MOVE]: [["else setError(serverText(e, t));", ""]] }],

  "machines at a chat: a running turn may end first or is stopped, and work that cannot move is named": [at(async (s, w, h) => {
    await s.go("A", { running: true });
    w.refuse = (method, p, body) => (/\/place$/.test(p) && !body.endWork ? { status: 409, json: { code: "OPEN_WORK", error: "Work of this chat is still running.", open: [{ kind: "monitor", name: "npm run dev" }] } } : null);
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.press('[data-machine-move="now"]');
    assert.match((await h.see("[data-machine-open-work]")).textContent, /This cannot move along and ends: npm run dev/);
    assert.equal(w.places.length, 0);
    await h.press('[data-machine-move="now"]');
    await h.gone("[data-machine-move]");
    assert.equal(JSON.stringify(w.places), JSON.stringify([{ chat: "A", place: "m1", when: "now", endWork: true }]));
  }), { [MOVE]: [["open ? { ...wish, endWork: true } : wish", "{ ...wish, endWork: true }"]] }],

  "machines at a chat: a draft becomes a chat only with the yes": [at(async (s, w, h) => {
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.see("[data-machine-move]");
    assert.equal(s.posts(/^\/api\/chats$/).length, 0, "no chat yet");
    // Without a project there is nothing to copy: it needs a folder first.
    assert.equal(Boolean(h.q("[data-machine-way]")), false);
    assert.equal(h.q("[data-machine-move]").disabled, true);
    await h.press('[data-machine-folder="shop"]');
    await h.b.until(() => h.sent("GET", /folders$/).length === 2, "the folder is opened");
    await h.press('[data-machine-move="afterTurn"]');
    await h.gone("[data-machine-move]");
    assert.equal(s.posts(/^\/api\/chats$/).length, 1);
    assert.equal(w.places.map((p) => `${p.chat} ${p.place} ${p.folder}`).join(), "B m1 /Users/ada/code");
  }, { chats: {}, more: (b) => b.on("POST", /^\/api\/chats$/, () => ({ id: "B", workspaceId: "w1", projectId: null, folderId: null, title: "", model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude", contextTokens: 0, goal: "", contextSummary: "", createdAt: 1, updatedAt: 1 })) }),
  { [PLACE]: [["const to = (machineId: string) => setSheet(", "const to = (machineId: string) => (void ensureChat().catch(() => 0), setSheet)("]] }],

  // A draft in no project, in a workspace that is allowed as a whole: its folders are asked for with the workspace, for each provider.
  ...Object.fromEntries([["claude", "claude-opus-5-6"], ["codex", "gpt-5.6-sol"], ["openrouter", "x/y"]].map(([provider, model]) => [`machines at a chat: a draft of ${provider} without a project finds a folder there and begins in it`, [at(async (s, w, h) => {
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.press('[data-machine-folder="shop"]');
    await h.b.until(() => h.sent("GET", /folders$/).length === 2, "the folder is opened");
    assert.equal(Boolean(h.q("[data-machine-thinks-here]")), provider === "openrouter", "it is a draft of this provider");
    assert.equal(h.b.calls.filter((c) => /\/folders\?/.test(c.path)).every((c) => /[?&]workspaceId=w1(&|$)/.test(c.path) && !/chatId|projectId/.test(c.path)), true);
    await h.press('[data-machine-move="afterTurn"]');
    await h.gone("[data-machine-move]");
    assert.equal(s.posts(/^\/api\/chats$/).length, 1);
    assert.equal(w.places.map((p) => `${p.chat} ${p.place} ${p.folder}`).join(), "B m1 /Users/ada/code");
  }, { chats: {}, more: (b) => {
    b.on("GET", /^\/api\/providers/, () => ({ active: provider, providers: [{ id: provider, name: provider, connected: true, models: [{ id: model, label: model }], defaultModel: model }] }));
    b.on("POST", /^\/api\/chats$/, () => ({ id: "B", workspaceId: "w1", projectId: null, folderId: null, title: "", model, permissionMode: "default", effort: "medium", provider, contextTokens: 0, goal: "", contextSummary: "", createdAt: 1, updatedAt: 1 }));
  } }), { [MOVE]: [["scope={{ chatId, projectId, workspaceId }}", "scope={{ chatId, projectId }}"]] }]])),

  "machines at a chat: a server that does not know the question is said in words for a person, and the path can be typed": [at(async (s, w, h) => {
    w.before = true;
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.b.until(() => /The folders cannot be listed here\. Type the path\./.test(h.b.doc.body.textContent), "what can be done");
    h.b.type(h.q("[data-machine-folder-path]"), "/Users/ada/code");
    w.refuse = (method, p) => (/\/place$/.test(p) ? { status: 400, json: { code: "PLACE_INVALID", error: "unknown fields: folder (allowed: place)" } } : null);
    await h.press('[data-machine-move="afterTurn"]');
    assert.match((await h.see("[data-machine-move-error]")).textContent, /do not understand each other here/);
    w.refuse = null;
    await h.press('[data-machine-move="afterTurn"]');
    await h.gone("[data-machine-move]");
    assert.equal(w.places.map((p) => p.folder).join(), "/Users/ada/code");
    assert.ok(!/`|Id\b|unknown fields/.test(h.b.doc.body.textContent));
  }, { chats: {}, more: (b) => b.on("POST", /^\/api\/chats$/, () => ({ id: "B", workspaceId: "w1", projectId: null, folderId: null, title: "", model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude", contextTokens: 0, goal: "", contextSummary: "", createdAt: 1, updatedAt: 1 })) }),
  { "lib/machines.ts": [["const OF_FORM = [\"BODY\", \"PLACE_INVALID\"]", "const OF_FORM = [\"PLACE_INVALID\"]"], ["OF_FORM.includes(String(f.code)) ? t(instead) : ", ""]] }],

  "machines at a chat: the files outside of Git are chosen and saved before the copy is made": [at(async (s, w, h) => {
    w.files = [{ path: ".env", size: 200, secret: true, chosen: true }, { path: "local.json", size: 90, secret: false, chosen: false }];
    w.large = [{ path: "seed.sql", size: 5e6 }];
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.see('[data-machine-extra-file="local.json"]');
    assert.equal(h.q("[data-machine-extra]").open && h.q('[data-machine-extra-file=".env"]').checked && !h.q('[data-machine-extra-file="local.json"]').checked, true);
    assert.equal(h.q('[data-machine-extra-file="seed.sql"]').checked, false, "a large one only when somebody wants it");
    h.b.click(h.q('[data-machine-extra-file="local.json"]'));
    await h.b.until(() => /2 of 3 go along/.test(h.q("[data-machine-extra]").textContent), "both");
    await h.press("[data-machine-move]");
    await h.gone("[data-machine-move]");
    assert.equal(w.extra.p1.join(), ".env,local.json");
    assert.equal(w.seen.filter((x) => x.method === "PUT" || /place$/.test(x.path)).map((x) => x.method).join(), "PUT,POST");
  }), { [MOVE]: [["await setProjectMachine(projectId, { extraFiles: chosen });", "void setProjectMachine(projectId, { extraFiles: [] });"]] }],

  // Chosen long ago, so the list is folded: what holds secrets is said all the same, and what somebody takes out is not said any more.
  "machines at a chat: which files with secrets go along is said without unfolding anything": [at(async (s, w, h) => {
    w.files = [...["a", "b", "c", "d", "e"].map((d) => ({ path: `${d}/.env`, size: 200, secret: true, chosen: true })), { path: ".env.example", size: 90, secret: false, chosen: true }];
    w.extra.p1 = w.files.map((f) => f.path);
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    const said = () => h.q("[data-machine-secrets]")?.textContent ?? "";
    await h.see("[data-machine-secrets]");
    assert.equal(h.q("[data-machine-extra]").open, false);
    assert.equal(h.q("[data-machine-extra]").contains(h.q("[data-machine-secrets]")), false);
    assert.match(said(), /go along, with the secrets in them: a\/\.env, b\/\.env, c\/\.env, d\/\.env and 1 more$/);
    h.b.click(h.q('[data-machine-extra-file="a/.env"]'));
    await h.b.until(() => /: b\/\.env, c\/\.env, d\/\.env, e\/\.env$/.test(said()), "without the one taken out");
    h.b.click(h.q('[data-machine-way="folder"] input') ?? h.q('[data-machine-way="folder"]'));
    await h.gone("[data-machine-secrets]");
  }), { [MOVE]: [["way === \"copy\" && secrets && ", "way === \"copy\" && !extra?.asked && secrets && "]] }],

  "machines at a chat: a sheet belongs to the chat it was opened for": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.see("[data-machine-move]");
    await s.go("B");
    await h.b.settle();
    assert.equal(Boolean(h.q("[data-machine-move]")), false);
    assert.equal(w.places.length, 0);
  }), { [PLACE]: [["s && s.of !== of ? null : s", "s"], ["sheet?.of === of ? sheet : null", "sheet"]] }],

  "machines at a chat: the sheet of a draft does not go over to another chat": [at(async (s, w, h) => {
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.see("[data-machine-move]");
    await s.go("B");
    await h.b.settle();
    assert.equal(Boolean(h.q("[data-machine-move]")), false);
    assert.equal(w.places.length, 0);
  }, { chats: { B: { projectId: "p1" } } }), { [PLACE]: [["s && s.of !== of ? null : s", "s && s.of !== of && s.chatId ? null : s"], ["sheet?.of === of ? sheet : null", "sheet && (sheet.of === of || !sheet.chatId) ? sheet : null"]] }],

  "machines at a chat: refused, the sheet of a draft stays and is that of the chat made of it": [at(async (s, w, h) => {
    w.refuse = (method, p) => (/\/place$/.test(p) ? { status: 409, json: { code: "MACHINE_BUSY", error: "Somebody works in this folder." } } : null);
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.press('[data-machine-folder="shop"]');
    await h.press('[data-machine-move="afterTurn"]');
    assert.match((await h.see("[data-machine-move-error]")).textContent, /Somebody works in this folder\./);
    w.refuse = null;
    await h.press('[data-machine-move="afterTurn"]');
    await h.gone("[data-machine-move]");
    assert.equal(s.posts(/^\/api\/chats$/).length, 1, "one chat, also at the second try");
    assert.equal(w.places.map((p) => p.chat).join(), "B");
  }, { chats: {}, more: (b) => b.on("POST", /^\/api\/chats$/, () => ({ id: "B", workspaceId: "w1", projectId: null, folderId: null, title: "", model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude", contextTokens: 0, goal: "", contextSummary: "", createdAt: 1, updatedAt: 1 })) }),
  { [PLACE]: [["? { ...s, of: id, chatId: id } : s", "? { ...s, of: id } : s"]] }],

  // jsdom lays nothing out: held is what makes the browser drop the project as a whole and keep the place.
  "machines at a chat: where space is short the project gives way before the place": [at(async (s, w, h) => {
    await s.go("A");
    const project = await h.see("[data-chat-instance-project]"), place = h.q("[data-chat-instance-place]");
    assert.equal(`${project.textContent}${place.textContent}`, "front · Workbench");
    assert.ok(project.parentElement === place.parentElement, "in one line of their own");
    for (const c of ["h-[1lh]", "min-w-0", "flex-wrap", "content-end", "overflow-hidden"]) assert.ok(place.parentElement.classList.contains(c), c);
    assert.ok(place.classList.contains("max-w-full") && place.classList.contains("truncate"));
  }, inCopy()), { "components/chat/ChatInstanceChoice.tsx": [["flex-wrap content-end", "content-end"]] }],

  "machines at a chat: files outside of Git nobody could read are not kept quiet": [at(async (s, w, h) => {
    w.refuse = (method, p) => (/machine-files$/.test(p) ? { status: 409, json: { code: "PROJECT_NOT_READY", error: "The project is stopped." } } : null);
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    const said = (await h.see('[data-machine-extra-unread="failed"]')).textContent;
    assert.match(said, /The project is stopped\..*\.env files go along, with the secrets in them.*the others stay behind/);
  }), { [MOVE]: [['if (alive) setUnread(serverText(e, t) || "?");', "void e;"]] }],


  "machines at a chat: nobody signed in there is said before the chat moves": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    assert.match((await h.see("[data-machine-signin-hint]")).textContent, /Nobody is signed in to Claude there/);
  }, { more: (b, w) => { w.checks.m1 = { ...CHECKS, cli: { claude: { ...CHECKS.cli.claude, signedIn: false, account: null } } }; } }), { [MOVE]: [["{here && <MissingThere", "{false && <MissingThere"]] }],

  // The way out stands where the lack is said: loaded and signed in without leaving the sheet, and then nothing is missing any more.
  ...Object.fromEntries([["claude", "claude-opus-5-6", "Claude Code", "Claude"], ["codex", "gpt-5.6-sol", "Codex", "Codex"]].map(([provider, model, program, account]) => [
    `machines at a chat: ${program} is loaded and signed in to in the sheet itself`, [at(async (s, w, h) => {
      const heard = (setup, cli) => { w.setup = setup; if (cli) w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, [provider]: { ...CHECKS.cli.claude, ...cli } } }; h.event({ type: "machine", id: "m1", connected: true }); };
      const hint = () => h.q("[data-machine-signin-hint]"), load = `[data-machine-signin-hint] [data-machine-setup="${provider}"]`;
      await s.go("A");
      await h.menu();
      await h.press('[data-chat-machine="m1"]');
      assert.match((await h.see(load)).textContent, new RegExp(`^Load ${program} on Workbench \\(`));
      await h.press(load);
      await h.press("[data-machine-setup-cancel]");
      await h.see(load);
      await h.press(load);
      await h.see(`[data-machine-setup-running="${provider}"]`);
      assert.equal(h.sent("POST", /setup$/).concat(h.sent("DELETE", /setup$/)).map((x) => `${x.method} ${x.body?.what ?? ""}`).join(), `POST ${provider},POST ${provider},DELETE `);
      heard({ what: provider, state: "failed", error: "The disk there is full." });
      await h.b.until(() => /could not be loaded: The disk there is full\./.test(hint().textContent), "why it failed");
      await h.press(load);
      await h.see("[data-machine-setup-running]");
      heard(null, { signedIn: false, account: null, endsAt: null });
      const signIn = `[data-machine-signin-hint] [data-machine-signin="${provider}"]`;
      assert.equal((await h.see(signIn)).textContent, `Sign in to ${account} on Workbench`);
      await h.press(signIn);
      const console = await h.b.until(() => h.b.stream(`/api/terminal/t-${provider}/stream`), "the console listens to the terminal there");
      assert.equal(JSON.stringify(h.sent("POST", /signin$/)[0].body), JSON.stringify({ provider, remote: true }));
      w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, [provider]: CHECKS.cli.claude } };
      (console.listeners.exit ?? []).forEach((f) => f({ data: "{}" }));
      await h.b.until(() => !hint(), "nothing is missing any more");
      assert.equal(h.sent("POST", /checks$/).length, 1, "the machine was asked again");
      assert.ok(h.q("[data-machine-move]"), "still in the sheet");
      assert.equal(h.q("[data-machine]"), null, "and no settings were opened");
    }, { chats: { A: { projectId: "p1", provider, model } }, more: (b, w) => { w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, [provider]: { version: null, offered: "1", bytes: 1e8, signedIn: null, account: null, endsAt: null } } }; } }),
    [["work(); await readMachinesAgain();", "work();"], ["<SetupFailed here={here} only={cli} />", ""], ["setSigning(false); void measure();", "setSigning(false);"], [" bytes={here.checks?.cli?.[cli]?.bytes}", ""]].map((one) => ({ [PROGRAM]: [one] }))]])),

  "machines at a chat: a program that is not loaded there is said before the chat moves": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    assert.match((await h.see('[data-machine-signin-hint="load"]')).textContent, /Codex is not loaded there yet, so no turn could begin\.Load Codex on Workbench/);
  }, { chats: { A: { projectId: "p1", provider: "codex", model: "gpt-5.6-sol" } }, more: (b, w) => { w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, codex: { version: null, offered: "0.179.0", bytes: 1e8, signedIn: null, account: null, endsAt: null } } }; } }), { ["lib/machines.ts"]: [['!cli.version ? { what: "load", name: CLI[provider] } : ', ""]] }],

  ...Object.fromEntries([["claude", "claude-opus-5-6", false], ["codex", "gpt-5.6-sol", false], ["openrouter", "x/y", true]].map(([provider, model, here]) => [
    `machines at a chat: what a chat of ${provider} does there is said before the yes`, [(replace) => { const chats = { A: { projectId: "p1", provider, model, permissionMode: "bypassPermissions" } }; return at(async (s, w, h) => {
      await s.go("A");
      await h.menu();
      await h.press('[data-chat-machine="m1"]');
      const mode = await h.see('[data-machine-mode="bypassPermissions"]');
      assert.match(mode.textContent, /Runs without asking, as you: it can read and change what you can\./);
      assert.equal(/only the running command finishes there; the next step waits/.test(h.q("[data-machine-thinks-here]")?.textContent ?? ""), here);
      const field = mode.querySelector("select");
      field.value = "default";
      field.dispatchEvent(new h.b.w.Event("change", { bubbles: true }));
      await h.see('[data-machine-mode="default"]');
      assert.equal(JSON.stringify(h.b.calls.filter((c) => c.method === "PATCH").map((c) => `${c.path} ${JSON.stringify(c.body)}`)), JSON.stringify(['/api/chats/A {"permissionMode":"default"}']));
      assert.ok(!/Runs without asking/.test(h.q("[data-machine-mode]").textContent));
      assert.equal(w.places.length, 0, "the switch moves nothing");
    }, { chats, more: (b, w) => { w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, codex: CHECKS.cli.claude } }; b.on("PATCH", /^\/api\/chats\/A$/, (m, body) => ({ ...PATCHED, ...Object.assign(chats.A, body) })); } })(replace); },
    { [MOVE]: here ? [["{thinksHere && <p", "{false && <p"]] : [["<ModeThere provider={provider} mode={mode} />", ""]] }]])),

  // The system over there asks its person the first time cbase reads such a folder; whoever waits here sees nothing of it.
  "machines at a chat: a folder the system there may ask about says so while it is awaited": [at(async (s, w, h) => {
    const listed = held(), moved = held(), code = { path: "/Users/ada/Documents/code", parent: "/Users/ada/Documents", folders: [], more: false }, line = () => h.q("[data-machine-folder-asks]");
    w.folders = { path: "/Users/ada", parent: "/Users", folders: [{ name: "Documents", path: "/Users/ada/Documents" }, { name: "Movies", path: "/Users/ada/Movies" }], more: false };
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    assert.equal(/A copy needs a project\. Choose one for this chat first\./.test((await h.see("[data-machine-no-project]")).textContent), true);
    await h.see('[data-machine-folder="Documents"]');
    assert.equal(line(), null, "the home is not one of them");
    w.refuse = (method, p) => (/folders$/.test(p) ? listed.promise : null);
    await h.press('[data-machine-folder="Documents"]');
    assert.equal((await h.b.until(line, "said while it is read")).textContent, "Workbench may ask now whether cbase may read this folder. The question has to be answered there.");
    listed.give({ status: 200, json: code });
    await h.b.until(() => !line(), "it was answered");
    w.refuse = (method, p) => (/place$/.test(p) ? moved.promise : null);
    await h.press('[data-machine-move="afterTurn"]');
    await h.b.until(line, "said while the chat moves");
    moved.give({ status: 409, json: { code: "MACHINE_PLACE", error: "The system refuses it." } });
    await h.b.until(() => !line() && h.q("[data-machine-move-error]"), "over");
    w.refuse = null;
    w.checks.m1 = { ...w.checks.m1, permissions: [{ id: "documents", state: "ok" }] };
    h.event({ type: "machine", id: "m1", connected: true });
    h.b.type(h.q("[data-machine-folder-path]"), "/Users/ada/Downloads/x");
    await h.b.settle();
    assert.equal(line(), null, "the machine says nothing about that one");
    h.b.type(h.q("[data-machine-folder-path]"), "/Users/ada/Documents/x");
    await h.b.settle();
    assert.equal(line(), null, "it has been asked");
  }, { chats: {}, more: (b, w) => { w.checks.m1 = { ...CHECKS, permissions: [{ id: "documents", state: "unasked" }] }; b.on("POST", /^\/api\/chats$/, () => ({ id: "B", workspaceId: "w1", projectId: null, folderId: null, title: "", model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude", contextTokens: 0, goal: "", contextSummary: "", createdAt: 1, updatedAt: 1 })); } }),
  [...[["mayBeAsked(checks, reading || path)", "mayBeAsked(checks, path)"], ["(reading || busy || at?.path !== path)", "reading"], ["(reading || busy || at?.path !== path) && ", ""]].map((one) => ({ [FOLDER]: [one] })),
    { "lib/machines.ts": [['p.id === id && p.state === "unasked"', "p.id === id"]] }, { [MOVE]: [["{!project && <p", "{project && <p"]] }]],

  "machines at a chat: the open sheet calls the project as it is called now": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    const way = () => h.q('[data-machine-way="copy"]')?.textContent ?? "";
    await h.b.until(() => /In a copy of front/.test(way()), "its name");
    s.mountWorkspace("w1", SHOP.projects.map((p) => (p.id === "p1" ? { ...p, name: "source code" } : p)));
    await h.b.settle();
    assert.match(way(), /In a copy of source code/);
  }), { [PLACE]: [["(workspace.projects.find((p) => p.id === mine.project!.id) ?? mine.project)", "mine.project"]] }],

  "machines at a chat: without a machine and without copies there is no choice": [at(async (s, w, h) => {
    await s.go("A");
    await h.b.until(() => w.seen.some((x) => x.path === "/api/machines"), "asked");
    await h.b.settle();
    assert.equal(Boolean(h.q("[data-chat-instance]")), false);
  }, { own: [] }), { [MENU]: [["!options.length && !rows.length && !on", "false"]] }],
});
