// The HTTP client calls of the whole project at graph time — pure. A file's facts (extract.js from syntax.js) hold its client calls
// with the path as PIECES, the calls of other functions that hand on a path or a parameter (`forwards`) and its string constants.
// Here they meet:
//   imported constants  `{ ref }` pieces → the constant of the file the name is imported from (mounts.js importBindings), followed
//                       through re-exports a few steps; unknown stays unknown
//   wrappers            a client call whose path or method is a PARAMETER of the function it stands in makes that function a
//                       candidate wrapper. A forward calling it (by name: the same file first, else a function the caller has a
//                       call edge to, else — for a plain call, one on self/this/cls or on an imported module — the one
//                       candidate of that name in the project) puts its arguments in. When an argument
//                       for a path parameter carries a path (a literal with "/") or one for the method parameter a method, the
//                       candidate IS a wrapper: the bridge starts at the caller, not inside the wrapper. A caller that hands on its
//                       own parameter becomes a candidate itself (wrappers of wrappers, a few rounds). A candidate no caller uses
//                       as a wrapper keeps its own call (`/items/${id}` with `id` a parameter: a path with a wildcard).
//   guesses             a call recognised by its callee's NAME only (`api("/x")`, `apiFetch("/x")`) gives way to a wrapper of the
//                       project of that name.
//
// resolveClients({ shown, byFile, innermost, edgesFrom, bindings, consts }) → [{ file, at, path, alt?, method?, base? }] (`alt`: the
// path after a leading constant, matched when the full path meets no route — syntax.js pathOfPieces)
import { pathOfPieces } from "./syntax.js";

const ROUNDS = 4;
const REF_DEPTH = 4;
const E = { expr: true };
const hasParam = (pieces) => (pieces || []).some((p) => p.param !== undefined);
const pathish = (pieces) => (pieces || []).some((p) => typeof p.lit === "string" && p.lit.includes("/"));
const methodOf = (pieces) => (pieces?.length === 1 && typeof pieces[0].lit === "string" && /^[A-Za-z]+$/.test(pieces[0].lit) ? pieces[0].lit.toUpperCase() : null);
const asExpr = (pieces) => (pieces || []).map((p) => (p.lit !== undefined ? p : E));
// A parameter that starts a path segment (`/items/${id}`) is an id: the function keeps its own call with a wildcard. One glued to
// text before it (`${BASE}${path}`) or standing first continues the path — only a caller can say which.
const ownCall = (pieces) => pieces.every((p, i) => p.param === undefined || (i > 0 && typeof pieces[i - 1].lit === "string" && pieces[i - 1].lit.endsWith("/")));
const before = (a, b) => a.line < b.line || (a.line === b.line && a.character <= b.character);

export function resolveClients({ shown, byFile, innermost, edgesFrom, bindings, consts }) {
  const families = new Map(shown.map(([f, e]) => [f, e?.language === "python" ? "py" : "js"]));
  const family = (rel) => families.get(rel) || "js";
  // ── imported constants ──
  function resolveRefs(file, pieces, depth = 0) {
    return (pieces || []).flatMap((p) => {
      if (!p.ref) return [p];
      if (depth >= REF_DEPTH) return [E];
      const b = bindings(file).get(p.ref.name);
      if (!b || !b.attr || b.attr === "default") return [E];
      const target = consts(b.file)?.[b.attr];
      if (target) return resolveRefs(b.file, target, depth + 1).map((x, i) => (i === 0 && x.lit !== undefined ? { ...x, named: true } : x));
      // A re-export: the target file imports the name itself.
      const again = bindings(b.file).get(b.attr);
      return again ? resolveRefs(b.file, [{ ref: { name: b.attr } }], depth + 1) : [E];
    });
  }
  const ownerFn = (file, name, at) => {
    let best = null;
    for (const fn of byFile.get(file) || []) if (fn.name === name && before(fn.start, at) && before(at, fn.end) && (!best || before(best.start, fn.start))) best = fn;
    return best;
  };

  // ── candidates (functions whose parameter is a path or the method of a client call) and direct calls ──
  const candidates = [];
  const byName = new Map();
  const seenCandidate = new Set();
  const addCandidate = (c) => {
    const k = `${c.file}\0${c.fnId}\0${JSON.stringify(c.pieces)}\0${c.method || ""}\0${c.methodParam ?? ""}`;
    if (seenCandidate.has(k)) return false;
    seenCandidate.add(k);
    candidates.push(c);
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name).push(c);
    return true;
  };
  const direct = [];
  for (const [rel, e] of shown) {
    for (const h of e.http || []) {
      const pieces = h.pieces ? resolveRefs(rel, h.pieces) : null;
      const methodParam = h.methodParam ?? null;
      if (pieces && (hasParam(pieces) || methodParam !== null) && h.fn) {
        const fn = ownerFn(rel, h.fn.name, h.at);
        if (fn) { addCandidate({ file: rel, at: h.at, name: fn.name, fnId: fn.id, params: h.fn.params || [], pieces, method: h.method || null, methodParam, base: Boolean(h.base), guess: Boolean(h.guess), parent: null, used: false }); continue; }
      }
      const p = pieces ? pathOfPieces(asExpr(pieces)) : h.path ? { path: h.path, ...(h.base ? { base: true } : {}) } : null;
      if (p) direct.push({ file: rel, at: h.at, path: p.path, alt: pieces ? p.alt : h.alt, method: h.method || null, base: Boolean(h.base || p.base), guess: Boolean(h.guess) });
    }
  }

  // ── forwards: put the arguments in, rounds for wrappers of wrappers ──
  const pick = (rel, f) => {
    const list = (byName.get(f.callee) || []).filter((c) => family(c.file) === family(rel)); // never across languages
    if (!list.length) return [];
    const own = list.filter((c) => c.file === rel);
    if (own.length) return own;
    const from = innermost(byFile.get(rel), f.at);
    const targets = from ? edgesFrom.get(from.id) : null;
    if (targets) { const hit = list.filter((c) => targets.has(c.fnId)); if (hit.length) return hit; }
    // By the name alone only for a plain call, one on self/this/cls or on an imported module — never on any other object
    // (`conn.request(…)`, `super().request(…)` are not the project's `request`).
    const head = f.recv ? f.recv.split(".")[0] : null;
    if (head && !/^(self|this|cls)$/.test(head) && !bindings(rel).has(head)) return [];
    return new Set(list.map((c) => c.fnId)).size === 1 ? list : [];
  };
  const argFor = (c, f, rel, i) => {
    const p = c.params[i];
    if (!p || p.rest) return null;
    const a = f.args?.[i] ?? (p.name ? f.kwargs?.[p.name] : undefined);
    if (a) return resolveRefs(rel, a);
    return p.def ? resolveRefs(c.file, p.def) : null;
  };
  const forwards = [];
  for (const [rel, e] of shown) for (const f of e.forwards || []) forwards.push({ rel, f });
  let resolutions = [];
  for (let round = 0; round < ROUNDS; round++) {
    resolutions = [];
    let grew = false;
    for (const { rel, f } of forwards) {
      for (const c of pick(rel, f)) {
        let carries = false;
        const pieces = c.pieces.flatMap((p, i) => {
          if (p.param === undefined) return [p];
          const a = argFor(c, f, rel, p.param);
          // A parameter right after a "/" is an id slot (`/files/${p}`): a value with "/" there is data, not a path handed on.
          const idSlot = i > 0 && typeof c.pieces[i - 1].lit === "string" && c.pieces[i - 1].lit.endsWith("/");
          if (a && pathish(a) && !idSlot) carries = true;
          return a || [E];
        });
        let method = c.method;
        let methodParam = null;
        if (!method && c.methodParam !== null) {
          const a = argFor(c, f, rel, c.methodParam);
          method = methodOf(a);
          if (method) carries = true;
          else if (a?.length === 1 && a[0].param !== undefined) methodParam = a[0].param;
        }
        const r = { rel, f, c, pieces, method, base: c.base, carries };
        resolutions.push(r);
        if ((hasParam(pieces) || methodParam !== null) && f.fn) {
          const fn = ownerFn(rel, f.fn.name, f.at);
          if (fn && fn.id !== c.fnId) {
            const d = { file: rel, at: f.at, name: fn.name, fnId: fn.id, params: f.fn.params || [], pieces, method, methodParam, base: c.base, parent: c, used: false };
            if (addCandidate(d)) grew = true;
            r.derived = d;
          }
        }
      }
    }
    if (!grew) break;
  }
  // A candidate is a wrapper when a caller hands it a path or a method — and so is every candidate it was derived from.
  const markUsed = (c) => { for (let x = c; x && !x.used; x = x.parent) x.used = true; };
  for (const r of resolutions) if (r.carries) markUsed(r.c);
  for (let changed = true; changed;) { changed = false; for (const r of resolutions) if (r.derived?.used && !r.c.used) { markUsed(r.c); changed = true; } }

  // ── the calls ──
  const out = [];
  const wrapped = new Set();
  for (const r of resolutions) {
    if (!r.c.used) continue;
    wrapped.add(`${r.rel}\0${r.f.at.line}:${r.f.at.character}`); // a name-only guess at this call gives way (also with a parameter)
    if (hasParam(r.pieces)) continue;
    const p = pathOfPieces(asExpr(r.pieces));
    if (p) out.push({ file: r.rel, at: r.f.at, path: p.path, alt: p.alt, method: r.method || null, base: Boolean(r.base || p.base) });
  }
  for (const c of candidates) {
    // A candidate derived from a function that is no wrapper is a plain call of that function (its own bridge is enough).
    if (c.used || !ownCall(c.pieces) || (c.parent && !c.parent.used)) continue;
    if (c.guess && wrapped.has(`${c.file}\0${c.at.line}:${c.at.character}`)) continue;
    const p = pathOfPieces(asExpr(c.pieces));
    if (p) out.push({ file: c.file, at: c.at, path: p.path, alt: p.alt, method: c.method || null, base: Boolean(c.base || p.base) });
  }
  for (const d of direct) {
    if (d.guess && wrapped.has(`${d.file}\0${d.at.line}:${d.at.character}`)) continue;
    out.push(d);
  }
  return out.map(({ file, at, path, alt, method, base }) => ({ file, at, path, ...(alt ? { alt } : {}), ...(method ? { method } : {}), ...(base ? { base: true } : {}) }));
}
