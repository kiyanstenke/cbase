// The code map for AGENTS: `POST …/lsp/codemap/query` (MCP `cbase_codemap`) — read-only questions over the graph of graph.js,
// answered as compact text (it goes into a model's context). Pure: `queryText(graph, body, status)` → { status, text } or
// { status: 400, error }.
//
// Actions (every answer starts with ONE line about the index — state, version, size — and says when it is cut):
//   search   { query, limit? }              functions whose name (or id) contains the query — exact name first, then prefix,
//                                          then substring — and files whose path contains it; per function file:line and the
//                                          number of callers and callees
//   callers  { function, file?, depth? }    who calls the function: direct (depth 1) or transitive up to depth DEPTH_MAX, as an
//                                          indented tree; a function already shown is named again with "(seen)" and not expanded
//   callees  { function, file?, depth? }    what it calls, the same way; at depth 1 also the calls outside the project (`external`)
//   entries  { function, file? }            the entry points (routes, programs, pages, hooks, tools, scheduled) that reach the
//                                          function, each with ONE shortest chain entry → … → function
//   file     { file }                       the functions of one file with their callers/callees counts and entry marks
// `function` is an id (`<file>#<container.>name`, as the answers print it) or a bare name; a bare name that several functions
// carry is narrowed by `file` (a path or its tail), else the answer lists the candidates. Edges: calls, callbacks (passed by
// name, marked "callback") and HTTP bridges (a client call matched to a route, marked "http METHOD /path"). Lines are 1-based.
// Caps: at most LINE_MAX lines and TEXT_MAX characters per answer, the rest named as "… N more"; `entries` at most ENTRY_MAX.

export const QUERY_ACTIONS = Object.freeze(["search", "callers", "callees", "entries", "file"]);
export const DEPTH_MAX = 5;
export const LINE_MAX = 80;
export const TEXT_MAX = 8_000;
export const SEARCH_DEFAULT = 20;
export const ENTRY_MAX = 15;
const CHAIN_MAX = 12; // the longest chain `entries` follows (a deeper path is not shown)

const line1 = (p) => (Number.isFinite(p?.line) ? p.line + 1 : "?");
const at = (fn) => `${fn.file}:${line1(fn.selection || fn.start)}`;

/** The edge index of a graph: incoming and outgoing per function id, calls + callbacks + bridges. */
function indexOf(graph) {
  const byId = new Map((graph.functions || []).map((fn) => [fn.id, fn]));
  const out = new Map(), inc = new Map();
  const add = (from, to, label, site) => {
    if (!byId.has(from) || !byId.has(to) || from === to) return;
    if (!out.has(from)) out.set(from, []);
    if (!inc.has(to)) inc.set(to, []);
    out.get(from).push({ id: to, label, site });
    inc.get(to).push({ id: from, label, site });
  };
  for (const e of graph.edges || []) add(e.from, e.to, e.kind === "callback" ? "callback" : "", e.sites?.[0] || null);
  for (const b of graph.bridges || []) add(b.from, b.to, `http ${b.method || "ANY"} ${b.path}`, null);
  const external = new Map();
  for (const x of graph.external || []) { if (!external.has(x.from)) external.set(x.from, []); external.get(x.from).push(x); }
  const entriesOf = new Map();
  for (const e of graph.entries || []) for (const t of e.targets || []) { if (!entriesOf.has(t)) entriesOf.set(t, []); entriesOf.get(t).push(e); }
  return { byId, out, inc, external, entriesOf };
}

// The function a question names → { fn } or { text } (not found / ambiguous, with candidates).
function pick(ix, name, file) {
  const n = String(name || "").trim();
  if (!n) return { error: "`function` is required: an id (<file>#<name>) or a name." };
  if (ix.byId.has(n)) return { fn: ix.byId.get(n) };
  const f = String(file || "").trim().replace(/^\.?\//, "");
  const inFile = (fn) => !f || fn.file === f || fn.file.endsWith(`/${f}`);
  const all = [...ix.byId.values()];
  const bare = n.includes("#") ? n.slice(n.indexOf("#") + 1) : n;
  // `Class.method` or a bare name; the id's own tail too (`a.ts#x` asked as `x` from another folder)
  let hits = all.filter((fn) => inFile(fn) && (fn.name === bare || (fn.container ? `${fn.container}.${fn.name}` : fn.name) === bare || fn.id.endsWith(`#${bare}`)));
  if (!hits.length && n.includes("#")) hits = all.filter((fn) => fn.id.endsWith(n));
  if (hits.length === 1) return { fn: hits[0] };
  if (!hits.length) {
    const near = all.filter((fn) => fn.name.toLowerCase().includes(bare.toLowerCase())).slice(0, 8);
    return { text: `No function "${n}"${f ? ` in ${f}` : ""} in the code map.${near.length ? ` Similar: ${near.map((fn) => fn.id).join(", ")}` : " Try action search."}` };
  }
  const shown = hits.slice(0, 15).map((fn) => `  ${fn.id}  ${at(fn)}`);
  return { text: [`"${n}" names ${hits.length} functions — pass the id as \`function\` (or narrow with \`file\`):`, ...shown, ...(hits.length > 15 ? [`  … ${hits.length - 15} more`] : [])].join("\n") };
}

const counts = (ix, id) => `${(ix.inc.get(id) || []).length} callers, ${(ix.out.get(id) || []).length} callees`;
const fnLine = (ix, fn) => `${fn.id}  ${at(fn)}  (${fn.kind}${fn.exported ? ", exported" : ""}; ${counts(ix, fn.id)})`;

// The lines under a cap: at most LINE_MAX lines and TEXT_MAX characters, the rest named.
function capped(head, lines, hint) {
  const out = [];
  let size = head.reduce((s, l) => s + l.length + 1, 0);
  for (const l of lines) {
    if (out.length >= LINE_MAX || size + l.length + 1 > TEXT_MAX) break;
    out.push(l);
    size += l.length + 1;
  }
  const rest = lines.length - out.length;
  return [...head, ...out, ...(rest > 0 ? [`… ${rest} more lines cut${hint ? ` — ${hint}` : ""}`] : [])].join("\n");
}

function tree(ix, fn, dir, depth) {
  const step = dir === "callers" ? ix.inc : ix.out;
  const lines = [];
  const seen = new Set([fn.id]);
  let total = 0;
  // A function is expanded where it is met at the LOWEST level: the children of a level are claimed before any is expanded.
  const walk = (id, level) => {
    const list = [...(step.get(id) || [])].sort((a, b) => a.id.localeCompare(b.id));
    const fresh = new Set(list.filter((e) => !seen.has(e.id)).map((e) => e.id));
    for (const x of fresh) seen.add(x);
    for (const e of list) {
      const other = ix.byId.get(e.id);
      const expand = fresh.delete(e.id);
      total++;
      const site = e.site ? ` (call at ${dir === "callers" ? other.file : ix.byId.get(id).file}:${line1(e.site)})` : "";
      lines.push(`${"  ".repeat(level)}${e.id}  ${at(other)}${e.label ? `  [${e.label}]` : ""}${site}${expand ? "" : "  (seen)"}`);
      if (expand && level < depth) walk(e.id, level + 1);
    }
  };
  walk(fn.id, 1);
  if (dir === "callees") {
    const ext = ix.external.get(fn.id) || [];
    for (const x of ext.slice(0, 20)) lines.push(`  external ${x.name}${x.where ? `  (${x.where})` : ""}`);
    if (ext.length > 20) lines.push(`  … ${ext.length - 20} more external calls`);
  }
  return { lines, total };
}

// One shortest chain from each entry point to `fn` (breadth-first backwards over the incoming edges, at most CHAIN_MAX steps).
function chains(ix, fn) {
  const prev = new Map([[fn.id, null]]);
  let frontier = [fn.id];
  for (let d = 0; d < CHAIN_MAX && frontier.length; d++) {
    const next = [];
    for (const id of frontier) {
      for (const e of [...(ix.inc.get(id) || [])].sort((a, b) => a.id.localeCompare(b.id))) {
        if (prev.has(e.id)) continue;
        prev.set(e.id, { id, label: e.label });
        next.push(e.id);
      }
    }
    frontier = next;
  }
  const found = [];
  for (const id of prev.keys()) {
    for (const entry of ix.entriesOf.get(id) || []) {
      const path = [];
      for (let cur = id; cur; cur = prev.get(cur)?.id) {
        const step = prev.get(cur);
        path.push(`${cur}${step?.label ? ` [${step.label}]` : ""}`);
      }
      found.push({ entry, path });
    }
  }
  const seen = new Set();
  return found.filter((x) => (seen.has(x.entry.key) ? false : seen.add(x.entry.key))).sort((a, b) => a.path.length - b.path.length || a.entry.label.localeCompare(b.entry.label));
}

/** The status line every answer starts with (`status` = index.js snapshot, `graph` the graph it reads). */
export function statusLine(graph, status) {
  const s = status?.state || "idle";
  const size = `${(graph.functions || []).length} functions in ${(graph.files || []).length} files`;
  const fresh = s === "ready" ? "" : s === "indexing" ? ` — indexing (${status.done}/${status.total} files), answers may be incomplete`
    : s === "paused" ? " — indexing paused while an agent works here; files changed since may be missing"
      : s === "unavailable" ? ` — no language service (${status.reason || "error"}); the last stored index is shown`
        : " — kept from the last time the code map was open; files changed since then may be missing or off by some lines";
  return `Code map (${s}, version ${status?.version ?? graph.version ?? 0}, ${size}${graph.clipped ? ", file list clipped" : ""})${fresh}.`;
}

export const NOT_BUILT = "The code map of this project has not been built yet. It is built while a user has the code map open (the \"+\" of the chat tabs → Code map); this tool never starts it. Use cbase_lsp (call_hierarchy, references, workspace_symbols) or a text search meanwhile.";

/** The answer of `query`: { status: 200, text } or { status: 400, error }. */
export function queryText(graph, body, status) {
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const action = String(b.action || "");
  if (!QUERY_ACTIONS.includes(action)) return { status: 400, error: `Unknown code map query "${action}" — one of ${QUERY_ACTIONS.join(", ")}.` };
  if (b.depth !== undefined && !(Number.isInteger(b.depth) && b.depth >= 1 && b.depth <= DEPTH_MAX)) return { status: 400, error: `\`depth\` is a whole number from 1 to ${DEPTH_MAX}.` };
  if (b.limit !== undefined && !(Number.isInteger(b.limit) && b.limit >= 1 && b.limit <= LINE_MAX)) return { status: 400, error: `\`limit\` is a whole number from 1 to ${LINE_MAX}.` };
  if (!(graph.files || []).length && !(status?.version > 0)) return { status: 200, text: NOT_BUILT };
  const head = [statusLine(graph, status)];
  const ix = indexOf(graph);

  if (action === "search") {
    const q = String(b.query || "").trim();
    if (!q) return { status: 400, error: "`query` is required for search: a part of a function name, an id or a file path." };
    const lq = q.toLowerCase();
    const rank = (fn) => (fn.name === q ? 0 : fn.name.toLowerCase() === lq ? 1 : fn.name.toLowerCase().startsWith(lq) ? 2 : fn.name.toLowerCase().includes(lq) ? 3 : fn.id.toLowerCase().includes(lq) ? 4 : 9);
    const fns = [...ix.byId.values()].map((fn) => [rank(fn), fn]).filter(([r]) => r < 9)
      .sort((x, y) => x[0] - y[0] || x[1].id.localeCompare(y[1].id)).map(([, fn]) => fn);
    const files = (graph.files || []).filter((f) => f.path.toLowerCase().includes(lq));
    const limit = b.limit || SEARCH_DEFAULT;
    const lines = [];
    if (!fns.length && !files.length) return { status: 200, text: [...head, `Nothing matches "${q}".`].join("\n") };
    if (fns.length) {
      lines.push(`Functions (${fns.length}${fns.length > limit ? `, first ${limit}` : ""}):`);
      for (const fn of fns.slice(0, limit)) lines.push(`  ${fnLine(ix, fn)}`);
    }
    if (files.length) {
      lines.push(`Files (${files.length}${files.length > limit ? `, first ${limit}` : ""}):`);
      for (const f of files.slice(0, limit)) lines.push(`  ${f.path}  (${f.functions.length} functions)`);
    }
    return { status: 200, text: capped(head, lines, "narrow the query") };
  }

  if (action === "file") {
    const f = String(b.file || "").trim().replace(/^\.?\//, "");
    if (!f) return { status: 400, error: "`file` is required: the path relative to the project (or its tail)." };
    const hits = (graph.files || []).filter((x) => x.path === f || x.path.endsWith(`/${f}`));
    if (!hits.length) return { status: 200, text: [...head, `No file "${f}" in the code map (test files only with tests: true; generated and ignored files are never indexed).`].join("\n") };
    if (hits.length > 1) return { status: 200, text: [...head, `"${f}" matches ${hits.length} files — pass more of the path:`, ...hits.slice(0, 15).map((x) => `  ${x.path}`)].join("\n") };
    const file = hits[0];
    const lines = [`${file.path} (${file.language || "no language"}${file.test ? ", test" : ""}) — ${file.functions.length} functions:`];
    for (const id of file.functions) {
      const fn = ix.byId.get(id);
      if (!fn) continue;
      const entries = (ix.entriesOf.get(id) || []).map((e) => e.label);
      lines.push(`  ${fn.container ? `${fn.container}.` : ""}${fn.name}  :${line1(fn.selection || fn.start)}  (${fn.kind}${fn.exported ? ", exported" : ""}; ${counts(ix, id)})${entries.length ? `  entry: ${entries.slice(0, 3).join("; ")}` : ""}`);
    }
    return { status: 200, text: capped(head, lines, "ask callers/callees per function") };
  }

  const picked = pick(ix, b.function, b.file);
  if (picked.error) return { status: 400, error: picked.error };
  if (picked.text) return { status: 200, text: [...head, picked.text].join("\n") };
  const fn = picked.fn;

  if (action === "callers" || action === "callees") {
    const depth = b.depth || 1;
    const { lines, total } = tree(ix, fn, action, depth);
    const title = `${action === "callers" ? "Callers" : "Callees"} of ${fn.id}  ${at(fn)}${depth > 1 ? ` (depth ${depth})` : ""}:`;
    if (!lines.length) return { status: 200, text: [...head, title, action === "callers" ? "  none in the project (an entry point, a callback the index did not see, or dead code)" : "  none"].join("\n") };
    return { status: 200, text: capped([...head, title], lines, total > lines.length ? "lower depth" : "lower depth or ask per function") };
  }

  // entries
  const found = chains(ix, fn);
  const title = `Entry points reaching ${fn.id}  ${at(fn)}:`;
  if (!found.length) return { status: 200, text: [...head, title, `  none found within ${CHAIN_MAX} calls (no route, program, page, hook, tool or scheduler reaches it in the index)`].join("\n") };
  const lines = [];
  for (const { entry, path } of found.slice(0, ENTRY_MAX)) {
    lines.push(`  ${entry.kind} ${entry.label}  (${entry.file}:${Number.isFinite(entry.line) ? entry.line + 1 : "?"})`);
    lines.push(`    ${path.join(" → ")}`);
  }
  if (found.length > ENTRY_MAX) lines.push(`  … ${found.length - ENTRY_MAX} more entry points`);
  return { status: 200, text: capped([...head, title], lines, "ask callers for the rest") };
}
