// Editing a scheduled job (components/scheduled/JobDialog.tsx) is two requests: the job, then its chat. The REAL dialog in the component
// bench: if the chat's fails, the message says that the job's half is stored, and the next try sends only the rest; a job that could not
// be stored says only its reason and leaves the chat alone.
// A new job of a project may be given a connected machine: one that may be chosen now, with every model; what follows
// from it (a copy, waiting, no questions) is said at once.
// Counter-tests: each sabotage (in memory) is caught.
//
// Run:  node --test web/test/scheduled-dialog.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";

const DIALOG = "components/scheduled/JobDialog.tsx";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { JobDialog } from "@/components/scheduled/JobDialog";`;
const down = { status: 502, json: { error: "container is starting" } };
const HALF = /The instructions and the schedule are saved, the settings under “Advanced” are not: container is starting/;

async function edit(replace) {
  const b = await bench({ entry: ENTRY, replace: replace ? { [DIALOG]: replace } : {} });
  try {
    let job = { id: "j1", workspaceId: "w1", chatId: "c1", instructions: "Look at the inbox", cadence: "daily", plan: { clockTime: "08:00" }, timeZone: "UTC", status: "active",
      nextAt: 1, retryAt: 0, lastRunAt: 0, lastStatus: "", lastError: "", createdAt: 1, updatedAt: 1, name: "Inbox", projectId: null, cadenceText: "", state: null, lastRun: null };
    let jobDown = true, chatDown = true, saved = 0;
    b.on("GET", /^\/api\/providers$/, () => ({ active: "claude", providers: [] }));
    b.on("GET", /^\/api\/chats\/c1$/, () => ({ id: "c1", workspaceId: "w1", projectId: null, title: "Inbox", permissionMode: "default", provider: "", model: "", effort: "" }));
    b.on("PATCH", /^\/api\/workspaces\/w1\/scheduled\/j1$/, (_m, body) => { if (jobDown) return down; job = { ...job, ...body, updatedAt: job.updatedAt + 1 }; return job; });
    b.on("PATCH", /^\/api\/chats\/c1$/, () => (chatDown ? down : { id: "c1" }));
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.JobDialog, { workspace: { id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [] }, projectId: null, job, onClose() {}, onSaved: () => { saved++; }, onDeleted() {} })));
    const save = async () => { const n = patches().length; b.click(b.doc.querySelector("[data-scheduled-save]")); await b.until(() => patches().length > n, "the request"); await b.until(() => !b.doc.querySelector("[data-scheduled-save]").disabled, "the answer"); };
    const patches = () => b.calls.filter((c) => c.method === "PATCH").map((c) => [c.path.split("/").at(-1), c.body]);
    const text = () => b.doc.body.textContent;
    await b.until(() => b.doc.querySelector("[data-scheduled-save]")?.disabled === false, "the chat's settings");
    b.click(b.doc.querySelector("[data-scheduled-expanded]"));
    b.type(await b.until(() => b.doc.querySelector("[data-scheduled-name]"), "the name"), "Morning");
    b.type(b.doc.querySelector("[data-scheduled-instructions]"), "Look at the inbox and answer");
    await b.settle();

    await save();
    assert.match(text(), /container is starting/);
    assert.doesNotMatch(text(), HALF, "nothing is stored");
    assert.deepEqual(patches().map((p) => p[0]), ["j1"], "the chat is left alone");
    jobDown = false;
    await save();
    await b.until(() => HALF.test(text()), "what is saved and what is not");
    assert.equal(saved, 0);
    await save(); // the job has nothing left to change now, and is as stored as before
    assert.match(text(), HALF, "a second failure of the rest says the same");
    chatDown = false;
    const before = patches().length;
    await save();
    await b.until(() => saved === 1, "saved");
    assert.deepEqual(patches().slice(before), [["c1", { title: "Morning" }]], "only the rest is sent");
  } finally { await b.close(); }
}

async function onMachine(replace, active = "claude") {
  const b = await bench({ entry: ENTRY, replace: replace ? { [DIALOG]: replace } : {} });
  try {
    const of = (id, name, more) => ({ id, name, platform: {}, can: [], connected: true, lastSeenAt: 1, stopped: false, allowed: "yes", slots: { used: 0, max: 2 }, checks: null, isDefault: false, ...more });
    const asked = [];
    b.on("GET", /^\/api\/providers$/, () => ({ active, providers: [] }));
    b.on("GET", /^\/api\/machines(\?|$)/, () => { asked.push(1); return { machines: [of("m1", "MacBook", { checks: { cli: { claude: { version: "2", signedIn: false } } } }), of("m2", "Studio", { connected: false }), of("m3", "Office", { allowed: "no" })] }; });
    b.on("POST", /^\/api\/workspaces\/w1\/scheduled$/, () => ({ status: 201, json: { job: { id: "j2", workspaceId: "w1", chatId: "c2" }, chat: { id: "c2" } } }));
    let saved = "";
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.JobDialog, { workspace: { id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [{ id: "p1", name: "Shop", path: "/w/shop" }] }, projectId: "p1", job: null, onClose() {}, onSaved: (id) => { saved = id; }, onDeleted() {} })));
    b.type(await b.until(() => b.doc.querySelector("[data-scheduled-instructions]"), "the dialog"), "Build it");
    b.click(b.doc.querySelector("[data-scheduled-expanded]"));
    const where = await b.until(() => b.doc.querySelector("[data-scheduled-machine]"), "the machines");
    const options = () => [...where.querySelectorAll("option")].map((o) => [o.value, o.disabled]);
    await b.until(() => options()[1]?.[1] === false, "the provider is known");
    assert.deepEqual(options(), [["", false], ["m1", false], ["m2", true], ["m3", true]]);
    assert.match(where.textContent, /Studio \(not connected\)/);
    assert.equal(b.doc.querySelector("[data-scheduled-machine-mode]"), null, "on the server nothing is said of it");
    where.value = "m1";
    where.dispatchEvent(new b.w.Event("change", { bubbles: true }));
    await b.until(() => b.doc.querySelector("[data-scheduled-machine-note]"), "what it means");
    assert.match(b.doc.querySelector("[data-scheduled-machine-mode]").textContent, /as you/);
    if (active === "claude") assert.match(b.doc.querySelector("[data-scheduled-machine-missing]").textContent, /signed in/);
    else assert.equal(b.doc.querySelector("[data-scheduled-machine-missing]"), null, "its key is on the server");
    b.click(b.doc.querySelector("[data-scheduled-save]"));
    await b.until(() => saved === "j2", "created");
    assert.equal(b.calls.find((c) => c.method === "POST").body.machine, "m1");
  } finally { await b.close(); }
}

test("a new job begins on a machine the person chooses, and is told what that means", () => onMachine());
test("so does one whose model works on the server", () => onMachine(undefined, "openrouter"));
test("a half-saved edit says so, and the next try sends the rest", () => edit());
test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, replace] of [
    ["the plain reason for half a save", [["setError(half ?", "setError(false ?"]]],
    ["stored before, forgotten at the second failure", [["half = stored !== null || Object", "half = Object"]]],
    ["the job is sent again", [["jobChange(stored ?? job,", "jobChange(job,"]]],
    ["half, though nothing is stored", [["let half = false;", "let half = true;"]]],
  ]) {
    try { await edit(replace); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  for (const [name, replace, active] of [
    ["not with a model that works on the server", [["const why = situationText(", "const why = provider === \"openrouter\" ? \"no\" : situationText("]], "openrouter"],
    ["the machine is not sent", [["{ machine: values.machine } : {}", "{} : {}"]]],
    ["one that cannot be chosen can", [["disabled={Boolean(why)}", "disabled={false}"]]],
    ["it is not said that nobody asks", [["{machine && values.permissionMode", "{false && values.permissionMode"]]],
    ["it is not said that nobody is signed in", [["{missing && <span", "{false && <span"]]],
  ]) {
    try { await onMachine(replace, active); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
