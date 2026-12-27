// A fake Markdown server for the backend tests. Not a test, hence .mjs. It works as vscode-markdown-languageserver does: it finds and reads the files of the
// project through its client, keeps what it read, and reads a file again only when it is told of a change (`workspace/didChangeWatchedFiles`). Every
// "#target" in a file is a place of the heading "target": references name them, a rename replaces them. It reads up to 20 files at once.
// LOG (`FAKE_LSP_LOG`, JSONL): `{ told }`, how many files a report named.
import fs from "node:fs";
import process from "node:process";

const open = new Map(), docs = new Map(), read = new Map();
let id = 1, ready = null, buffer = Buffer.alloc(0);
const write = (o) => { const t = JSON.stringify({ jsonrpc: "2.0", ...o }); process.stdout.write(`Content-Length: ${Buffer.byteLength(t)}\r\n\r\n${t}`); };
const ask = (method, params) => new Promise((resolve) => { open.set(`s${id}`, resolve); write({ id: `s${id++}`, method, params }); });
const load = async (uri) => { const bytes = await ask("markdown/fs/readFile", { uri }); if (Array.isArray(bytes)) read.set(uri, Buffer.from(bytes).toString("utf8")); };
const loadAll = async (uris) => { const rest = [...uris]; await Promise.all(Array.from({ length: 20 }, async () => { while (rest.length) await load(rest.shift()); })); };
const places = (text) => text.split("\n").flatMap((l, line) => { const i = l.indexOf("#target"); return i < 0 ? [] : [{ start: { line, character: i + 1 }, end: { line, character: i + 7 } }]; });

async function answer(method, p) {
  if (method === "initialize") return { capabilities: { renameProvider: true, referencesProvider: true, textDocumentSync: 1 }, serverInfo: { name: "fake-markdown", version: "1.0.0" } };
  if (method !== "textDocument/references" && method !== "textDocument/rename") return null;
  if (!read.size) await loadAll(await ask("markdown/findMarkdownFilesInWorkspace", {}));
  const all = [...read].map(([uri, text]) => [uri, places(docs.get(uri) ?? text)]).filter(([, found]) => found.length);
  if (method.endsWith("references")) return all.flatMap(([uri, found]) => found.map((range) => ({ uri, range })));
  return { changes: Object.fromEntries(all.map(([uri, found]) => [uri, found.map((range) => ({ range, newText: p.newName }))])) };
}
function take(x) {
  if (!x.method) { open.get(x.id)?.(x.result); open.delete(x.id); return; }
  const doc = x.params?.textDocument;
  if (x.method === "textDocument/didOpen") docs.set(doc.uri, doc.text);
  if (x.method === "textDocument/didChange") docs.set(doc.uri, x.params.contentChanges[0].text);
  if (x.method === "textDocument/didClose") docs.delete(doc.uri);
  if (x.method === "workspace/didChangeWatchedFiles") { fs.appendFileSync(process.env.FAKE_LSP_LOG, `${JSON.stringify({ told: x.params.changes.length })}\n`); ready = loadAll(x.params.changes.map((c) => c.uri)); }
  if (x.method === "exit") process.exit(0);
  if (x.id !== undefined) Promise.resolve(ready).then(() => answer(x.method, x.params)).then((result) => write({ id: x.id, result }), (e) => write({ id: x.id, error: { code: -32603, message: e.message } }));
}
process.stdin.on("end", () => process.exit(0)).on("data", (piece) => {
  buffer = Buffer.concat([buffer, piece]);
  for (;;) {
    const head = buffer.indexOf("\r\n\r\n");
    if (head < 0) return;
    const n = Number(/Content-Length: (\d+)/i.exec(buffer.subarray(0, head).toString())[1]);
    if (buffer.length < head + 4 + n) return;
    const message = JSON.parse(buffer.subarray(head + 4, head + 4 + n).toString("utf8"));
    buffer = buffer.subarray(head + 4 + n);
    take(message);
  }
});
