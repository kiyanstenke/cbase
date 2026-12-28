// The bench of the child chats an agent starts on, from or beside a machine (machine-child-*.test.js): machine-code-bench.mjs with a parent of each provider
// that calls the tool itself. `run(b)`; b beside the bench of the code ways:
//   wants(args, words?)    the parent calls cbase_child_chat in a turn of its own → its answer { text, isError? }, a promise. `words`: where its CLI runs (default:
//                          the server; `b` for one that works on the machine). Before it stands a turn: with an answer the turn is still on until `rest()`
//   asks(args)             the same for an answer that never comes
//   told(words?)           the first input of the newest child
//   rest()                 every gate opens, everything comes to rest
//   card(id?) · decide(behavior, id?)   the card that stands in the chat · the word of the person
//   children(id?) · copyOf(chat)        rows
//   notes(name)            a folder of the person there → { dir, folder }: here, and as the machine calls it
//   standAt()              the next `git worktree add` in the project stands in the middle → { reached(), open() }
//   left()                 what a child chat that never was may have left: { children, trees, branches, rows, copies }
// `secondMachine(b, run)`: run({ home, local, words }) with one more, "Studio".
import fs from "node:fs";
import path from "node:path";
import { machineOnline } from "../electron/server/machines/channel.js";
import { openRequests } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, claudeThere, codexThere, wordsOf } from "./machine-bench.mjs";
import { git, withProject } from "./machine-code-bench.mjs";
import { removeMachine, startFakeMachine } from "./machine-harness.mjs";
import { modelOf } from "./machine-openrouter-bench.mjs";

export const TOOL = "cbase_child_chat", STUDIO = "mac00002";
export const PROVIDERS = ["claude", "codex", "openrouter"];
export const real = (p) => fs.realpathSync(p);
export const grantOf = (b, more = {}) => ({ grant: "g", kind: "workspace", ref: b.ws.id, name: "w", confirmed: true, approved: false, ...more });
export const machineRow = (b, id, name, more = {}) => ({ id, name, platform: { os: "x", arch: "a", name: "System" }, version: "1", maxChats: 3, state: "ok", stopId: null, lastSeenAt: 1, createdAt: 1, grants: [grantOf(b)], ...more });
export const knows = (b, ...machines) => b.ask("PUT", "/api/machines/known", { machines });
/** A step of git in this repository stands until it is let through; also without this process. */
export function standIn(repo) {
  const at = path.join(repo, ".git", "stands"), go = path.join(repo, ".git", "goes"), hook = path.join(repo, ".git", "hooks", "post-checkout");
  fs.rmSync(go, { force: true });
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, `#!/bin/sh\n: > '${at}'\nwhile [ -e '${at}' ] && [ ! -e '${go}' ]; do sleep 0.02; done\n`, { mode: 0o755 });
  return { reached: () => waitForTruthy(() => fs.existsSync(at), "the folder is being made"), open: () => { fs.rmSync(hook); fs.writeFileSync(go, ""); } };
}

export function withParent(provider, run, o = {}) {
  let wish = null;
  const said = [];
  const { seen, engine } = modelOf((request) => {
    if (JSON.stringify(request.messages.slice(1)).includes("<cbase-message")) return null; // a child, or a parent that was told
    const last = request.messages.at(-1);
    if (last.role === "tool") { said.push({ text: typeof last.content === "string" ? last.content : JSON.stringify(last.content) }); return null; }
    if (!wish) return null;
    const args = wish;
    wish = null;
    return { tools: [[`mcp__cbase__${TOOL}`, args]] };
  });
  return withProject(async (b) => {
    const { here } = b;
    const answers = (words) => (provider === "openrouter" ? said : words.mcp().filter((x) => x.tool === TOOL && "text" in x));
    const say = (text) => b.call("POST", `/api/chats/${here.id}/message`, { text });
    const asks = async (args) => {
      const all = { action: "start", task: "Sort the notes", title: "Notes", wake: "never", ...args };
      if (provider === "openrouter") { wish = all; await say("Have it done"); } else await say(`Have it done\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: TOOL, args: all }])}`);
    };
    await run({
      ...b, asks,
      /** What the child was told first, wherever it runs: its order, or the request of its loop. */
      told: (words = b.server) => (provider === "openrouter" ? waitForTruthy(() => seen.map((r) => JSON.stringify(r.messages.slice(1))).findLast((t) => t.includes("<cbase-message")), "the child has asked its model") : waitForTruthy(() => words.orders().findLast((x) => x.text.includes("<cbase-message"))?.text, "the child has begun")),
      async wants(args, words = b.server) {
        const n = answers(words).length;
        await asks(args);
        return waitForTruthy(() => answers(words)[n], "the answer of the tool");
      },
      async rest() { for (let n = 1; n <= 40; n++) for (const words of [b, b.server]) words.open(n); await b.over(); },
      card: (id = here.id) => waitForTruthy(() => openRequests(id)[0], "the card"),
      decide: async (behavior, id = here.id) => b.call("POST", `/api/chats/${id}/permission-decision`, { requestId: (await waitForTruthy(() => openRequests(id)[0], "the card")).requestId, behavior }),
      children: (id = here.id) => store.childChatIds(id).map((x) => store.getChat(x)),
      copyOf: (chat) => store.getMachineCopy(chat.instance.slice("machine-".length)),
      notes(name = "notes") { const dir = path.join(b.machine.home, name); fs.mkdirSync(dir, { recursive: true }); return { dir: real(dir), folder: b.machine.remoteOf(real(dir)) }; },
      standAt: () => standIn(b.project),
      left: () => ({ children: store.childChatIds(here.id), trees: git(b.project, "worktree", "list").split("\n").length - 1, branches: git(b.project, "branch", "--list", "cbase/*"), rows: store.worktreesWithoutChat() }),
    });
  }, { provider, both: true, ...(provider === "openrouter" ? { engine } : {}), ...o });
}
export const NOTHING = { children: [], trees: 0, branches: "", rows: [] };

export async function secondMachine(b, run, more = {}) {
  const studio = await startFakeMachine({ url: `ws://127.0.0.1:${b.wire.port}/api/machines/channel`, headers: { "x-cbase-machine": STUDIO }, limits: { retryFirstMs: 20 }, scripts: { claude: (home) => claudeThere(home), codex: codexThere } });
  try {
    await knows(b, machineRow(b, MACHINE, "MacBook"), machineRow(b, STUDIO, "Studio", more));
    await waitForTruthy(() => machineOnline(STUDIO), "the second machine is there");
    await run({ home: studio.home, local: studio.local, words: wordsOf(studio.home) });
  } finally {
    await removeMachine(STUDIO);
    await studio.close();
  }
}
