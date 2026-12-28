// The sheet that moves a chat to a machine loads the missing program there and signs in to it, without leaving the sheet: the REAL ChatPane against
// invented machines (fixtures/machines-chat-bench.mjs). The rest of the sheet: machines-chat.test.mjs. The server's side: server/backend/test/machine-lsp-setup.test.js.
//
//   (a) the way out stands where the lack is said, for Claude and for Codex; at the end nothing is missing and the sheet is still there
//   (b) loading is the machine's, not the sheet's: another sheet does the same, breaks it off or loads something else, and this one says what is true
//   (c) the machine goes away while it loads and while somebody signs in: that is said, and no old reason stays once it is back
//   (d) the sheet is closed: loading goes on, a sign-in nobody sees any more is ended, also one that only then begins
//
// Every case runs once as it is and once with its sabotage (second entry), which a check has to notice.
//
// Run:  node --test web/test/machines-chat-program.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { held } from "./fixtures/component-bench.mjs";
import { PROGRAM, at } from "./fixtures/machines-chat-bench.mjs";
import { CHECKS } from "./fixtures/machines-world.mjs";

const NOT_LOADED = { ...CHECKS, cli: { ...CHECKS.cli, claude: { version: null, offered: "1", bytes: 1e8, signedIn: null, account: null, endsAt: null } } };

cases(test, assert, {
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
    [["finally { await readMachinesAgain(); }", "finally {}"], ["<SetupFailed here={here} only={cli} />", ""], ["setSigning(false); void measure();", "setSigning(false);"], [" bytes={here.checks?.cli?.[cli]?.bytes}", ""]].map((one) => ({ [PROGRAM]: [one] }))]])),

  // The state is the machine's: a second sheet, on another window or a phone, acts on the same one. Here it speaks through what the server says next.
  "machines at a chat: another sheet loads at the same time, breaks it off, or loads something else": [at(async (s, w, h) => {
    const heard = (setup, cli) => { w.setup = setup; if (cli) w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, claude: { ...CHECKS.cli.claude, ...cli } } }; h.event({ type: "machine", id: "m1", connected: true }); };
    const load = '[data-machine-setup="claude"]', hint = () => h.q("[data-machine-signin-hint]")?.textContent ?? "";
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.see(load);
    // Both press: the later one hears that it runs, without waiting for an event.
    w.refuse = (method, p) => { if (method !== "POST" || !/setup$/.test(p)) return null; w.setup = { what: "claude", state: "running", error: "" }; return { status: 409, json: { code: "MACHINE_BUSY", error: "Something is being set up there already." } }; };
    await h.press(load);
    await h.see('[data-machine-setup-running="claude"]');
    await h.b.until(() => /Something is being set up there already\./.test(hint()), "why it did not begin a second one");
    w.refuse = null;
    // The other one breaks it off.
    heard(null);
    await h.see(load);
    // … and loads Codex: one at a time, and this sheet says what it waits for.
    heard({ what: "codex", state: "running", error: "" });
    assert.equal((await h.see("[data-machine-program-busy]")).textContent, "Codex is being loaded there first.");
    assert.equal(h.q(load).disabled, true);
    heard({ what: "codex", state: "done", error: "" });
    await h.gone("[data-machine-program-busy]");
    await h.b.until(() => !h.q(load).disabled, "free again");
    // The other one loads it and signs in: nothing is missing here either, and no old reason stays.
    heard(null, CHECKS.cli.claude);
    await h.gone("[data-machine-signin-hint]");
    assert.ok(h.q("[data-machine-move]"), "still in the sheet");
  }, { more: (b, w) => { w.checks.m1 = NOT_LOADED; } }), [["try { await work(); } finally { await readMachinesAgain(); }", "await work(); await readMachinesAgain();"], ['{t("{what} is being loaded there first.", { what: programName(loading, t) })}', ""],
    ['if (here.connected) setError("");', ""]].map((one) => ({ [PROGRAM]: [one] }))],

  "machines at a chat: the machine goes away while it loads, and while somebody signs in": [at(async (s, w, h) => {
    const now = (connected, setup, cli) => { w.setup = setup; w.own = w.own.map((m) => ({ ...m, connected })); if (cli) w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, claude: { ...CHECKS.cli.claude, ...cli } } }; h.event({ type: "machine", id: "m1", connected }); };
    const RUNS = { what: "claude", state: "running", error: "" }, away = "[data-machine-program-away]", hint = () => h.q("[data-machine-signin-hint]")?.textContent ?? "";
    const gone = (method, p) => (method !== "GET" && /(setup|checks|signin)$/.test(p) ? { status: 409, json: { code: "MACHINE_OFFLINE", error: "Workbench cannot be reached." } } : null);
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.press('[data-machine-setup="claude"]');
    await h.see("[data-machine-setup-running]");
    w.refuse = gone;
    now(false, RUNS);
    assert.equal((await h.see(away)).textContent, "Workbench is not connected.");
    assert.ok(h.q("[data-machine-setup-running]"), "it goes on there");
    await h.press("[data-machine-setup-cancel]");
    await h.b.until(() => /Workbench cannot be reached\./.test(hint()), "why it was not broken off");
    // It comes back with the program: what was said about the way it was is over.
    w.refuse = null;
    now(true, null, { signedIn: false, account: null });
    await h.gone(away);
    const signIn = '[data-machine-signin="claude"]';
    await h.b.until(() => h.q(signIn) && !/cannot be reached/.test(hint()), "the next step, without the old reason");
    await h.press(signIn);
    const stream = await h.b.until(() => h.b.stream("/api/terminal/t-claude/stream"), "the console");
    w.refuse = gone;
    now(false, null);
    await h.see(away);
    assert.ok(h.q("[data-machine-signin-open]"), "the sign-in goes on there, so its console stays");
    (stream.listeners.exit ?? []).forEach((f) => f({ data: "{}" }));
    await h.b.until(() => !h.q("[data-machine-signin-open]") && /cannot be reached/.test(hint()), "over, and nobody could be asked");
    assert.equal(h.q(signIn).disabled, true, "nobody signs in to a machine that is away");
    w.refuse = null;
    now(true, null);
    await h.b.until(() => h.q(signIn) && !h.q(signIn).disabled && !/cannot be reached/.test(hint()), "it can be tried again");
  }, { more: (b, w) => { w.checks.m1 = NOT_LOADED; } }), [['if (here.connected) setError("");', ""], ['{t("{name} is not connected", { name: here.name })}', ""], ["const may = here.connected && !here.stopped,", "const may = !here.stopped,"]].map((one) => ({ [PROGRAM]: [one] }))],

  "machines at a chat: the sheet is closed while it loads, while a sign-in begins, and while one runs": [at(async (s, w, h) => {
    const close = async () => { h.b.doc.dispatchEvent(new h.b.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await h.gone("[data-machine-move]"); };
    const open = async () => { await h.menu(); await h.press('[data-chat-machine="m1"]'); }, ended = () => h.b.calls.filter((c) => c.method === "DELETE" && c.path === "/api/terminal/t-claude").length;
    await s.go("A");
    await open();
    await h.press('[data-machine-setup="claude"]');
    await h.see("[data-machine-setup-running]");
    await close();
    assert.equal(h.sent("DELETE", /setup$/).length, 0, "nobody broke it off");
    await open();
    await h.see("[data-machine-setup-running]");
    w.setup = null;
    w.checks.m1 = { ...CHECKS, cli: { ...CHECKS.cli, claude: { ...CHECKS.cli.claude, signedIn: false, account: null } } };
    h.event({ type: "machine", id: "m1", connected: true });
    // The sign-in begins there after the sheet is gone: nobody sees it, so it is ended.
    const begins = held();
    w.refuse = (method, p) => (/signin$/.test(p) ? begins.promise : null);
    await h.press('[data-machine-signin="claude"]');
    await h.b.until(() => h.sent("POST", /signin$/).length === 1, "it was asked for");
    await close();
    assert.equal(ended(), 0);
    begins.give({ status: 201, json: { terminal: { id: "t-claude", shell: "claude", available: true } } });
    await h.b.until(() => ended() === 1, "ended behind the sheet");
    assert.ok(!h.b.stream("/api/terminal/t-claude/stream"), "and nobody listens to it");
    w.refuse = null;
    await open();
    await h.press('[data-machine-signin="claude"]');
    await h.b.until(() => h.b.stream("/api/terminal/t-claude/stream"), "the console");
    await close();
    await h.b.until(() => ended() === 2, "the running one, too");
    await open();
    await h.see('[data-machine-signin="claude"]');
    assert.equal(h.q("[data-machine-signin-open]"), null, "the sheet begins anew");
  }, { more: (b, w) => { w.checks.m1 = NOT_LOADED; } }), [["if (disposed) { if (sess.id) endTerminalBehind(sess.id); return; }", "if (disposed) return;"], ["      if (tid) endTerminalBehind(tid);\n", ""]].map((one) => ({ "components/AuthLoginConsole.tsx": [one] }))],
});
