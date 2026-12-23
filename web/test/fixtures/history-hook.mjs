// The REAL history cache (`useHistoryCache`, chat/chatCache.ts) with the REAL reducer, outside React: compiled with tsc, `react` and
// `@/lib/api` are stubs. The refs live across the one call, `api` is the server the test hands over (`path => answer`).
// Used by window-live.test.mjs and history-order.test.mjs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const src = path.join(webDir, "src");

/** @param replace `{ "<file below src>": [[old, new], …] }`: a sabotage for a counter-test, applied to a copy. */
export async function historyHook(replace = {}) {
  const out = fs.mkdtempSync(path.join(webDir, "node_modules", ".history-hook-"));
  try {
    execFileSync(process.execPath, [
      path.join(webDir, "node_modules", "typescript", "bin", "tsc"),
      ...["components/chat/chatCache.ts", "components/chat/chatBubbles.ts", "lib/api/log-window.ts"].map((f) => path.join(src, f)),
      "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022",
      "--moduleResolution", "bundler", "--noCheck", "--isolatedModules", "--skipLibCheck",
    ], { cwd: webDir, stdio: "pipe" });
    fs.writeFileSync(path.join(out, "react-mock.js"), [
      "export const useRef = (v) => ({ current: v });",
      "export const useState = (v) => [v, () => {}];",
      "export const useCallback = (f) => f;",
      "export const useEffect = () => {};",
    ].join("\n"));
    fs.writeFileSync(path.join(out, "api-mock.js"), "let server; export const api = (p) => server(p); export const serve = (s) => { server = s; };\n");
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : path.join(dir, e.name)));
    const stubs = { react: "react-mock.js", "@/lib/api": "api-mock.js", "./core.js": "api-mock.js" };
    for (const f of walk(out)) {
      if (!f.endsWith(".js") || f.endsWith("-mock.js")) continue;
      let s = fs.readFileSync(f, "utf8").replace(/from "(react|@\/[^"]+|\.\/core\.js)"/g, (_, name) => {
        const target = path.join(out, stubs[name] ?? `${name.slice(2)}.js`);
        assert.ok(fs.existsSync(target), `${path.relative(out, f)}: an unknown import ${name}: update the stubs here`);
        const rel = path.relative(path.dirname(f), target);
        return `from "${rel.startsWith(".") ? rel : `./${rel}`}"`;
      });
      for (const [a, b] of replace[path.relative(out, f).replace(/\.js$/, "")] ?? []) {
        assert.equal(s.split(a).length, 2, `sabotage anchor not exactly once in ${path.relative(out, f)}: ${a}`);
        s = s.replace(a, () => b);
      }
      fs.writeFileSync(f, s);
    }
    const load = (f) => import(pathToFileURL(path.join(out, f)).href);
    const [{ useHistoryCache }, bubbles, { serve }] = [await load("components/chat/chatCache.js"), await load("components/chat/chatBubbles.js"), await load("api-mock.js")];
    return { ...bubbles, serve, chat: (id) => chat(id, useHistoryCache, bubbles) };
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
}

/** ChatPane in miniature: a React-like queue for `setBubbles`, the refs, the hook, and `event` like the head of `onEvent`. */
function chat(id, useHistoryCache, { reduceChatEvent, streamAfterEvent, addError }) {
  const r = { state: [], queue: [], opened: 0 };
  const setBubbles = (u) => { r.queue.push(u); };
  r.render = () => { for (const u of r.queue.splice(0)) r.state = typeof u === "function" ? u(r.state) : u; return r.state; };
  r.refs = { activeIdRef: { current: id }, openSeqRef: { current: 1 }, busyRef: { current: false }, targetStatusRef: { current: 0 }, streamRef: { current: { open: false, gotText: false } } };
  const none = () => {};
  r.hook = useHistoryCache(() => ({ ...r.refs, setBubbles, setCtxTokens: none, setGoal: none, setArtifacts: none, setChatLoading: none, loadArtifacts: async () => {} }));
  r.event = (evt) => r.hook.inOrder(evt, () => {
    const ctx = { stream: r.refs.streamRef.current, now: 1000, activeId: id, joined: false, runStart: null, inTok: 0, outTok: 0,
      t: (k) => k, resultToText: (c) => String(c ?? ""), lastId: r.hook.shownUpTo(id) };
    setBubbles((prev) => reduceChatEvent(prev, evt, ctx));
    r.refs.streamRef.current = streamAfterEvent(evt, ctx);
  });
  r.error = (text) => { r.refs.streamRef.current = { ...r.refs.streamRef.current, open: false }; setBubbles((prev) => addError(prev, text)); };
  r.setBubbles = setBubbles;
  return r;
}
