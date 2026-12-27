// A chat in a folder of a connected machine whose service has language servers: fake ones (fake-lsp.mjs), started as the real ones are, by package and
// script. What each of them hears stands in `heard()`; its scenario is read anew at every question (`scenario({ … })`).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "../electron/server/store.js";
import { endAllSessions } from "../electron/server/lsp/sessions.js";
import { forgetDetection } from "../electron/server/lsp/interpreter.js";
import { machineInstance } from "../electron/server/machines/instance.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const FAKE = fileURLToPath(new URL("./fake-lsp.mjs", import.meta.url));
/** `more`: source text that runs in it before anything else. */
const servers = (more) => (home) => `const [script, ...rest] = process.argv.slice(2);
  const language = Object.entries({ "typescript-language-server/": "ts", "basedpyright/": "python", "yaml-": "yaml", "/css-": "css", "/markdown-": "markdown", "/json-": "json" }).find(([k]) => script.includes(k))[1];
  process.env.FAKE_LSP_LOG = ${JSON.stringify(path.join(home, "lsp.jsonl"))};
  process.env.FAKE_LSP_SCENARIO = ${JSON.stringify(path.join(home, "lsp-scenario.json"))};
  ${more}
  process.argv = [process.argv[0], script, "--language", language, ...rest];
  import(${JSON.stringify(new URL("./fake-lsp.mjs", import.meta.url).href)});`;

/** The code view of a chat: `code("hover", { file })` → { status, ...answer }. */
const ask = (b, front) => async (method, way, body) => {
  const r = await fetch(`${b.base}${front}${way}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, ...await r.json() };
};
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** `run(b, lsp)`; `lsp(action, { file, … }, chatId?)` as the editor asks. Files of `files` lie in the folder, and a person trusts it (`trusted`). */
export function withServersThere(run, { files = {}, provider = "claude", more = "", trusted = true, ...o } = {}) {
  return withChatThere(provider, async (b) => {
    for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(b.folder, name)), { recursive: true }); fs.writeFileSync(path.join(b.folder, name), text); }
    forgetDetection();
    if (trusted) store.setMachineTrust(b.copy, "yes");
    const heard = () => { try { return fs.readFileSync(path.join(b.machine.home, "lsp.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
    Object.assign(b, {
      heard, MACHINE, instance: () => machineInstance(b.copy.id),
      begun: () => heard().filter((x) => x.start), ended: (pid) => waitForTruthy(() => !alive(pid), `the language server ${pid} is over`),
      scenario: (s) => fs.writeFileSync(path.join(b.machine.home, "lsp-scenario.json"), JSON.stringify(s)),
      is: (name) => fs.readFileSync(path.join(b.folder, name), "utf8"), there: (name) => b.machine.remoteOf(path.join(b.folder, ...name.split("/"))),
      view: (chatId = b.chat.id) => ask(b, `/api/chats/${chatId}/code`), agent: (body) => ask(b, "")("POST", "/api/lsp", { chatId: b.chat.id, ...body }),
      state: async (file) => { const r = await b.view()("POST", "/lsp/status", { file }); return r.languages ? r.languages[0] : r; },
    });
    const lsp = (action, body, chatId) => b.view(chatId)("POST", `/lsp/${action}`, body);
    try { await run(b, lsp); } finally { endAllSessions("test"); store.setSetting(`lsp.python.~/machine-${b.copy.id}`, ""); }
  }, { inProcess: true, scripts: { lsp: servers(more) }, ...o });
}
export { FAKE };
