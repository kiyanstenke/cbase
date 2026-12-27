// The page Hooks (components/settings/AgentHooksSettings.tsx) replaces with every PUT what is stored — so nothing can be saved before it
// was read. The REAL page runs in jsdom (fixtures/component-bench.mjs) against answers the test holds back or refuses.
//   (1) standing permissions: while the list loads and after a failed read neither the button nor Enter sends anything — it used to
//       replace every rule by the one just typed, and said "Saved."; "Try again" reads it, then the rule is ADDED
//   (2) the PUT names the list it was made on (`base`); on 409 the current list is shown and the typed rule stays in the field
//   (3) voice, web search and hooks: their fields are locked until read (a key saved on a failed read reset the voice, the address)
//   (4) hooks: the PUT names its list too; on 409 the hooks saved elsewhere are shown together with the changes made here
//   (5) web search: whether a key is stored is said per provider, and a key typed for one is not saved for another
//   (6) usage, at the limit: a switch whose state could not be read is unknown — no switch to press, the reason, "Try again"; it used
//       to stand on "on" and "off" and could be operated. The two are read independently
//   (7) voice: one the account no longer has stands in the list as such, not as the first one there; choosing another can be saved
//   (8) a rule that holds on a connected machine is shown with the name of the machine, not with its id; one of a removed machine says so
// Counter-tests (in memory, each red): the lock without `!loaded` => (1) · `base` not sent => (2) · the 409's list ignored => (2) · the
// fieldsets without `disabled` => (3).
//
// Run:  node --test web/test/settings-loaded.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench, held } from "./fixtures/component-bench.mjs";

const PAGE = "components/settings/AgentHooksSettings.tsx", STORED = "components/settings/useStored.tsx";
const LIMIT = "components/settings/UsageLimit.tsx";
const ENTRY = 'export { AgentHooksSettings } from "@/components/settings/AgentHooksSettings"; export { UsageLimit } from "@/components/settings/UsageLimit";';
const refused = { status: 502, json: { error: "backend restarting" } };

async function page(replace) {
  const b = await bench({ entry: ENTRY, replace: replace ? (Array.isArray(replace) ? { [PAGE]: replace } : replace) : {} });
  b.on("GET", /^\/api\/agent-hooks$/, () => ({ hooks: [], events: ["PreToolUse"] }));
  b.on("GET", /^\/api\/tts\/config$/, () => ({ hasKey: false, voiceId: "own-voice" }));
  b.on("GET", /^\/api\/machines$/, () => ({ machines: [MACHINE] }));
  b.on("GET", /^\/api\/web-search$/, () => ({ provider: "searxng", baseUrl: "https://searx.example.org", hasKey: false }));
  return b;
}
const MACHINE = { id: "m1", name: "Workbench", connected: true };
const puts = (b, path) => b.calls.filter((c) => c.method === "PUT" && c.path === path);
const ruleField = (b) => b.doc.querySelector('input[placeholder^="Bash("]');

async function unread(replace) {
  const b = await page(replace);
  try {
    const list = held();
    b.on("GET", /^\/api\/permission-rules$/, () => list.promise);
    b.on("PUT", /^\/api\/permission-rules$/, (_m, body) => ({ rules: body.rules }));
    b.render(b.h(b.M.AgentHooksSettings));
    const field = await b.until(() => ruleField(b), "the field");
    const tryToAdd = async () => { b.type(field, "Read(src/**)"); await b.settle(); b.key(field, "Enter"); b.click(b.button("Add")); await b.settle(); };
    await tryToAdd();
    assert.deepEqual(puts(b, "/api/permission-rules"), [], "still loading: nothing is sent");
    list.give(refused);
    await b.until(() => b.button("Try again"), "the failed read offers another try");
    assert.match(b.doc.body.textContent, /backend restarting/);
    await tryToAdd();
    assert.deepEqual(puts(b, "/api/permission-rules"), [], "not read: nothing is sent");
    b.on("GET", /^\/api\/permission-rules$/, () => ({ rules: ["WebFetch"] }));
    b.click(b.button("Try again"));
    await b.until(() => /WebFetch/.test(b.doc.body.textContent), "the list");
    b.type(field, "Read(src/**)");
    await b.until(() => !b.button("Add").disabled, "the button");
    b.click(b.button("Add"));
    await b.until(() => puts(b, "/api/permission-rules").length, "the PUT");
    assert.deepEqual(puts(b, "/api/permission-rules")[0].body, { rules: ["WebFetch", "Read(src/**)"], base: ["WebFetch"] });
    await b.until(() => field.value === "", "the saved rule leaves the field");
  } finally { await b.close(); }
}

async function meanwhile(replace) {
  const b = await page(replace);
  try {
    let stored = ["WebFetch"];
    b.on("GET", /^\/api\/permission-rules$/, () => ({ rules: stored }));
    b.on("PUT", /^\/api\/permission-rules$/, (_m, body) => {
      if (body.base && JSON.stringify(body.base) !== JSON.stringify(stored)) return { status: 409, json: { error: "changed meanwhile", code: "CHANGED", rules: stored } };
      stored = body.rules;
      return { rules: stored };
    });
    b.render(b.h(b.M.AgentHooksSettings));
    await b.until(() => /WebFetch/.test(b.doc.body.textContent), "the list");
    stored = ["WebFetch", "Bash(git status:*)"]; // "Always allow" on a card
    const field = ruleField(b);
    b.type(field, "Read(src/**)");
    await b.until(() => !b.button("Add").disabled, "the button");
    b.click(b.button("Add"));
    await b.until(() => /changed meanwhile/.test(b.doc.body.textContent) || stored.length === 2 && !stored.includes("Bash(git status:*)"), "the answer");
    assert.deepEqual(stored, ["WebFetch", "Bash(git status:*)"], "the other's rule stays");
    assert.match(b.doc.body.textContent, /Bash\(git status:\*\)/, "the current list is shown");
    assert.equal(field.value, "Read(src/**)", "the typed rule is still there");
    b.click(b.button("Add"));
    await b.until(() => stored.length === 3, "the repeated change");
    assert.deepEqual(stored, ["WebFetch", "Bash(git status:*)", "Read(src/**)"]);
  } finally { await b.close(); }
}

async function others(replace) {
  const b = await page(replace);
  try {
    b.on("GET", /^\/api\/permission-rules$/, () => ({ rules: [] }));
    for (const p of [/^\/api\/agent-hooks$/, /^\/api\/tts\/config$/, /^\/api\/web-search$/]) b.on("GET", p, () => refused);
    b.render(b.h(b.M.AgentHooksSettings));
    await b.until(() => b.doc.querySelectorAll('[role="alert"]').length === 3, "three failed reads");
    const locked = (el) => el.matches(":disabled");
    assert.ok(locked(b.button("+ Hook")), "hooks");
    assert.ok(locked(b.doc.querySelector('input[placeholder="ElevenLabs key"]')), "the voice key");
    assert.ok(locked(b.doc.querySelector('input[placeholder="Voice"]')), "the voice");
    assert.ok(locked(b.doc.querySelector('select[aria-label="Web search"]')), "the search provider");
    b.on("GET", /^\/api\/tts\/config$/, () => ({ hasKey: false, voiceId: "own-voice" }));
    b.click(b.doc.querySelector('input[placeholder="Voice"]').closest("fieldset").previousElementSibling.querySelector("button"));
    await b.until(() => b.doc.querySelector('input[placeholder="Voice"]').value === "own-voice", "the stored voice");
    assert.ok(!locked(b.doc.querySelector('input[placeholder="ElevenLabs key"]')), "open once read");
  } finally { await b.close(); }
}

async function hooksMeanwhile(replace) {
  const b = await page(replace);
  const hook = (command) => ({ event: "PreToolUse", matcher: "*", command });
  try {
    let stored = [hook("echo a"), hook("echo b")];
    b.on("GET", /^\/api\/permission-rules$/, () => ({ rules: [] }));
    b.on("GET", /^\/api\/agent-hooks$/, () => ({ hooks: stored, events: ["PreToolUse"] }));
    b.on("PUT", /^\/api\/agent-hooks$/, (_m, body) => {
      if (body.base && JSON.stringify(body.base) !== JSON.stringify(stored)) return { status: 409, json: { error: "changed meanwhile", code: "CHANGED", hooks: stored } };
      stored = body.hooks;
      return { hooks: stored };
    });
    b.render(b.h(b.M.AgentHooksSettings));
    const commands = () => [...b.doc.querySelectorAll('input[placeholder="Shell command"]')];
    await b.until(() => commands().length === 2, "the list");
    stored = [...stored, hook("echo elsewhere")];
    // Here: one removed, one edited to something new.
    b.click(b.doc.querySelector('button[aria-label="Remove"]'));
    await b.until(() => commands().length === 1, "removed");
    b.type(commands()[0], "echo b2");
    await b.until(() => b.button("Save"), "the button");
    b.click(b.button("Save"));
    await b.until(() => /changed meanwhile/.test(b.doc.body.textContent) || !stored.some((h) => h.command === "echo elsewhere"), "the answer");
    assert.deepEqual(stored.map((h) => h.command), ["echo a", "echo b", "echo elsewhere"], "nothing was overwritten");
    await b.until(() => commands().length === 2, "both sides");
    assert.deepEqual(commands().map((i) => i.value), ["echo elsewhere", "echo b2"]);
    b.click(b.button("Save"));
    await b.until(() => stored.length === 2, "saved on the current list");
    assert.deepEqual(stored.map((h) => h.command), ["echo elsewhere", "echo b2"]);
    // Saved once more without a reload: made on what the first save stored.
    await b.until(() => /Saved\./.test(b.doc.body.textContent) && !b.button("Save"), "saved");
    b.type(commands()[0], "echo again");
    await b.until(() => b.button("Save"), "the button once more");
    b.click(b.button("Save"));
    await b.until(() => /changed meanwhile/.test(b.doc.body.textContent) || stored[0].command === "echo again", "the answer");
    assert.deepEqual(stored.map((h) => h.command), ["echo again", "echo b2"], "nobody else changed it");
  } finally { await b.close(); }
}

async function searchKeys(replace) {
  const b = await page(replace);
  try {
    b.on("GET", /^\/api\/permission-rules$/, () => ({ rules: [] }));
    b.on("GET", /^\/api\/web-search$/, () => ({ provider: "brave", baseUrl: "", hasKey: true, hasKeys: { brave: true, tavily: false }, providers: ["duckduckgo", "brave", "tavily", "searxng"] }));
    b.on("PUT", /^\/api\/web-search$/, (_m, body) => ({ ok: true, provider: body.provider, baseUrl: "", hasKey: true, hasKeys: { brave: true, tavily: Boolean(body.apiKey) } }));
    b.render(b.h(b.M.AgentHooksSettings));
    const select = await b.until(() => { const s = b.doc.querySelector('select[aria-label="Web search"]'); return s?.value === "brave" && s; }, "the stored provider");
    const key = () => select.closest("fieldset").querySelector('input[type="password"]');
    const choose = (value) => { select.value = value; select.dispatchEvent(new b.doc.defaultView.Event("change", { bubbles: true })); };
    assert.match(key().placeholder, /leave empty to keep/);
    b.type(key(), "placeholder-for-brave");
    choose("tavily");
    await b.until(() => select.value === "tavily", "the other provider");
    await b.settle();
    assert.equal(key().placeholder, "API key", "no key of this provider is stored");
    assert.equal(key().value, "", "what was typed for the other one is gone");
    b.click(b.button("Save"));
    await b.until(() => puts(b, "/api/web-search").length, "the PUT");
    assert.deepEqual(puts(b, "/api/web-search")[0].body, { provider: "tavily", baseUrl: "" });
  } finally { await b.close(); }
}

async function unknownSwitches(replace) {
  const b = await page(replace);
  try {
    const switches = () => [...b.doc.querySelectorAll('[role="switch"]')].map((x) => x.getAttribute("aria-checked"));
    const tryAgain = () => [...b.doc.querySelectorAll("button")].filter((x) => x.textContent.trim() === "Try again");
    b.on("GET", /^\/api\/auto-continue$/, () => refused);
    b.on("GET", /^\/api\/credit-gate$/, () => ({})); // an answer that says nothing
    b.render(b.h(b.M.UsageLimit));
    await b.until(() => tryAgain().length === 2, "both say that they could not be read");
    assert.deepEqual(switches(), [], "nothing to press, nothing claimed");
    assert.equal(b.doc.querySelectorAll("[data-unknown]").length, 2);
    assert.match(b.doc.body.textContent, /backend restarting/);
    // Stored: the opposite of both defaults.
    b.on("GET", /^\/api\/auto-continue$/, () => ({ enabled: false, waiting: [] }));
    b.on("GET", /^\/api\/credit-gate$/, () => ({ enabled: true, threshold: 97, provider: "claude" }));
    b.click(tryAgain()[0]);
    await b.until(() => switches().length === 1, "the first one");
    assert.deepEqual(switches(), ["false"], "the other one stays unknown");
    b.click(tryAgain()[0]);
    await b.until(() => switches().length === 2, "both");
    assert.deepEqual(switches(), ["false", "true"]);
    assert.match(b.doc.body.textContent, /97/);
  } finally { await b.close(); }
}

async function missingVoice(replace) {
  const b = await page(replace);
  try {
    b.on("GET", /^\/api\/tts\/config$/, () => ({ hasKey: true, voiceId: "gone" }));
    b.on("GET", /^\/api\/tts\/voices$/, () => ({ voices: [{ id: "v1", name: "Anna" }, { id: "v2", name: "Ben" }] }));
    b.on("PUT", /^\/api\/tts\/config$/, (_m, body) => ({ ok: true, hasKey: true, voiceId: body.voiceId }));
    b.render(b.h(b.M.AgentHooksSettings));
    b.click(await b.until(() => b.button("Load voices"), "the button"));
    const select = await b.until(() => b.doc.querySelector('select[aria-label="Voice"]'), "the list");
    const shown = () => select.selectedOptions[0]?.textContent;
    assert.equal(shown(), "gone (no longer available)");
    const tts = () => [...select.closest("fieldset").querySelectorAll("button")].map((x) => x.textContent.trim());
    assert.ok(!tts().includes("Save"), "nothing was changed");
    select.value = "v1";
    select.dispatchEvent(new b.w.Event("change", { bubbles: true }));
    await b.until(() => tts().includes("Save"), "another one can be saved");
    b.click([...select.closest("fieldset").querySelectorAll("button")].find((x) => x.textContent.trim() === "Save"));
    await b.until(() => !/no longer available/.test(select.textContent), "the row goes with the voice");
    assert.deepEqual([shown(), puts(b, "/api/tts/config")[0].body.voiceId], ["Anna", "v1"]);
  } finally { await b.close(); }
}

async function rulesOfMachines(replace) {
  const b = await page(replace);
  try {
    const rules = ["Bash(npm test:*)", "Bash(git status) @machine:m1", "WebFetch @machine:gone"], list = held();
    b.on("GET", /^\/api\/permission-rules$/, () => ({ rules }));
    b.on("PUT", /^\/api\/permission-rules$/, (_m, body) => ({ rules: body.rules }));
    b.on("GET", /^\/api\/machines$/, () => list.promise);
    b.render(b.h(b.M.AgentHooksSettings));
    const rows = () => [...b.doc.querySelectorAll('button[aria-label="Remove"]')].map((x) => [...x.parentElement.querySelectorAll("span[title]")].map((s) => s.textContent).join(" | "));
    await b.until(() => rows().length === 3, "the list");
    assert.deepEqual(rows(), ["Bash(npm test:*)", "Bash(git status) | Only on a connected machine", "WebFetch | Only on a connected machine"], "not read: nobody is called removed");
    list.give({ machines: [MACHINE] });
    await b.until(() => rows()[1].endsWith("Workbench"), "the name");
    assert.deepEqual(rows(), ["Bash(npm test:*)", "Bash(git status) | Only on Workbench", "WebFetch | Only on a machine that was removed"]);
    b.click(b.doc.querySelectorAll('button[aria-label="Remove"]')[2]);
    await b.until(() => puts(b, "/api/permission-rules").length, "the PUT");
    assert.deepEqual(puts(b, "/api/permission-rules")[0].body, { rules: rules.slice(0, 2), base: rules }, "what is stored keeps the id");
  } finally { await b.close(); }
}

test("(1) a rule is not saved before the list was read", () => unread());
test("(2) a rule added meanwhile is not dropped", () => meanwhile());
test("(3) voice, web search and hooks are locked until read", () => others());
test("(4) hooks saved elsewhere are not dropped, nor the changes made here", () => hooksMeanwhile());
test("(5) a search key belongs to its provider", () => searchKeys());
test("(6) a switch at the limit that could not be read is unknown", () => unknownSwitches());
test("(7) a voice that is gone is named as such", () => missingVoice());
test("(8) a rule that holds on a machine names it, one of a removed machine says so", () => rulesOfMachines());

test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, check, replace] of [
    ["saving before loading", unread, [["const locked = !loaded || saving;", "const locked = saving;"], ["          disabled={!loaded}\n          placeholder", "          placeholder"]]],
    ["no base", meanwhile, [["{ rules: next, base: rules }", "{ rules: next }"]]],
    ["the 409's list ignored", meanwhile, [["setRules(conflict.rules);", ";"]]],
    ["hooks without a base", hooksMeanwhile, [["{ hooks: clean, base }", "{ hooks: clean }"]]],
    ["the next save is made on the list before the last one", hooksMeanwhile, [["      setBase(r.hooks || []);\n", ""]]],
    ["the 409's hooks replace the own changes", hooksMeanwhile, [["withOwnChanges(conflict.hooks, base, hooks)", "conflict.hooks"]]],
    ["the rule as it is stored", rulesOfMachines, [["permissionRule(r, own, here, t)", '{ call: r, where: "" }']]],
    ["a list that was not read counts as empty", rulesOfMachines, [["permissionRule(r, own, here, t)", "permissionRule(r, own, here ?? [], t)"]]],
    ["the shown call is saved instead of the rule", rulesOfMachines, [["void put(rules.filter((x) => x !== r))", "void put(rules.filter((x) => x !== r).map((x) => permissionRule(x, own, here, t).call))"]]],
    ["one hasKey for all providers", searchKeys, [["placeholder={hasKeys[provider] ?", "placeholder={hasKeys.brave ?"]]],
    ["the typed key follows the choice", searchKeys, [['setProvider(e.target.value); setApiKey("");', "setProvider(e.target.value);"]]],
    ["a failed read counts as read", others, { [STORED]: [['.catch((e) => setError(String((e as Error).message)));', '.catch((e) => { setError(String((e as Error).message)); setLoaded(true); });']] }],
    ["the first voice stands for the missing one", missingVoice, [["{missing.map(", "{[].map("]]],
    ["an unread switch stands on its default", unknownSwitches, { [LIMIT]: [["useState<boolean | null>(null);\n  const [waiting", "useState<boolean | null>(true);\n  const [waiting"]] }],
    ["an answer without a state counts as off", unknownSwitches, { [LIMIT]: [["if (!g) throw new Error(t(\"The response does not state the state of the gate.\"));\n    return g;", "return g ?? { on: false, threshold: 99 };"]] }],
  ]) {
    try { await check(replace); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
