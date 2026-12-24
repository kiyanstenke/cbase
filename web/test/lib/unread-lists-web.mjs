// Finds the lists of the web client that look empty when they were never read. A read is `api(…)` or `fetch(…)` without a method (or GET);
// its promise is followed as in silent-writes-web.mjs, and its VALUE from there: through `await`, `.then`, variables, into the `useState`
// it fills. Three shapes are found, each under "file:function:state":
//   "starts empty"          the state is `[]`, `{}`, `0`, `new Map()` … before anything was read - nobody can tell it from "nothing there"
//   "failure becomes empty" a catch on the way answers or sets an empty value
//   "failure unseen"        the state is a list, and one way the read can fail ends without a word (silent-writes-web.mjs)
// The way out of all three is `useRead` (src/lib/useRead.ts): `null` until read, and the reason kept until then, for `<Unread>` in
// CbKit. The fourth shape is that way out left half open:
//   "reason unused"         a `useRead` whose result is only asked for its value; neither handed on nor its `reason` read
// Not seen: a list that is no `useState` (a ref, a store outside of React), a value handed on through props.
import path from "node:path";
import { parsed, silentRequests } from "./silent-writes-web.mjs";

const EMPTY = /^\(?(\[\]( as .*)?|\{\s*\}|0|new (Map|Set)(<[\s\S]*>)?\(\))\)?$/;
export function unreadLists(web, files = {}) {
  const p = parsed(web, files), { ts, checker } = p;
  const { requests, passes, where, found: silent } = silentRequests(p, (write) => !write);
  const empty = (e) => EMPTY.test(e.getText().trim());
  const functionOver = (n) => { let f = n.parent; while (f && !ts.isFunctionLike(f)) f = f.parent; return f; };
  // `const [x, setX] = useState(…)`: the state behind a setter.
  const stateOf = (id) => {
    const d = ts.isIdentifier(id) ? checker.getSymbolAtLocation(id)?.valueDeclaration : null;
    if (!d || !ts.isBindingElement(d) || !ts.isArrayBindingPattern(d.parent) || d.parent.elements[1] !== d) return null;
    const init = d.parent.parent.initializer;
    if (!init || !ts.isCallExpression(init) || !/(^|\.)useState$/.test(init.expression.getText())) return null;
    const a = init.arguments[0], start = a && (ts.isArrowFunction(a) ? a.body : a), value = d.parent.elements[0];
    const list = (t, deep) => t.isUnion() ? t.types.some((x) => list(x, deep)) : checker.isArrayType(t) || /^(Map|Set)$/.test(t.symbol?.name ?? "") || !!t.getStringIndexType()
      || (deep && !!(t.flags & ts.TypeFlags.Object) && t.getProperties().some((x) => list(checker.getTypeOfSymbol(x), false)));
    return { decl: d, name: value.getText(), empty: !!start && empty(start), list: list(checker.getTypeAtLocation(value), true) };
  };
  const out = new Map();
  const note = (state, why, line, w) => {
    const at = `${where(state.decl).at}:${state.name}`;
    out.set(`${at}|${why}`, { at, why, line, read: `${where(w).at}:${where(w).line}` });
  };
  for (const w of requests) {
    if (/[\\/]lib[\\/]api[\\/]core\.ts$/.test(w.getSourceFile().fileName)) continue; // the request itself
    const named = where(w), quiet = silent.filter((f) => f.write === `${named.at}:${named.line}`);
    const carries = new Set(), scopes = new Set(), filled = new Map(), catches = [];
    let more = true;
    const take = (name) => {
      if (!ts.isIdentifier(name)) { for (const e of name.elements) if (e.name) take(e.name); return; }
      const s = checker.getSymbolAtLocation(name);
      if (s && !carries.has(s)) { carries.add(s); more = true; }
    };
    const fill = (setter) => { const s = stateOf(setter); if (s) filled.set(s.decl, s); };
    for (const node of passes.get(w)) {
      let c = node;
      while (c.parent) {
        const q = c.parent;
        if (ts.isVariableDeclaration(q)) { take(q.name); break; }
        if (ts.isBinaryExpression(q) && q.right === c && q.operatorToken.kind === ts.SyntaxKind.EqualsToken) { if (ts.isIdentifier(q.left)) take(q.left); break; }
        if (ts.isPropertyAccessExpression(q) && ts.isCallExpression(q.parent) && q.parent.expression === q) {
          const h = q.parent.arguments[0];
          if (q.name.text === "then" && h) { if (ts.isArrowFunction(h) || ts.isFunctionExpression(h)) h.parameters.forEach((x) => take(x.name)); else fill(h); }
          if (q.name.text === "catch" && h && (ts.isArrowFunction(h) || ts.isFunctionExpression(h))) catches.push(h.body);
          c = q.parent; continue;
        }
        if (ts.isCallExpression(q) && q.arguments.includes(c)) { fill(q.expression); if (!/^Promise\./.test(q.expression.getText())) break; }
        if (ts.isFunctionLike(q) || ts.isStatement(q)) break;
        c = q;
      }
      for (let t = node.parent; t && !ts.isFunctionLike(t); t = t.parent) if (ts.isTryStatement(t.parent ?? t) && t.parent.tryBlock === t && t.parent.catchClause) catches.push(t.parent.catchClause.block);
      const f = functionOver(node);
      if (f) scopes.add(f);
    }
    const mentions = (e) => { let yes = false; const v = (m) => { if (ts.isIdentifier(m) && carries.has(checker.getSymbolAtLocation(m))) yes = true; else if (!yes) ts.forEachChild(m, v); }; v(e); return yes; };
    while (more) {
      more = false;
      const visit = (n) => {
        if (ts.isVariableDeclaration(n) && n.initializer && !ts.isFunctionLike(n.initializer) && mentions(n.initializer)) take(n.name);
        if (ts.isCallExpression(n) && n.arguments.some(mentions)) fill(n.expression);
        ts.forEachChild(n, visit);
      };
      for (const f of scopes) visit(f.body ?? f);
    }
    // An empty value out of a catch: answered in place of the list, or set.
    let turned = null;
    for (const body of catches) {
      if (!ts.isBlock(body) && empty(body)) turned = body;
      const visit = (n) => {
        if (ts.isReturnStatement(n) && n.expression && empty(n.expression)) turned = n;
        if (ts.isCallExpression(n) && n.arguments[0] && empty(n.arguments[0])) { const s = stateOf(n.expression); if (s) { note(s, "failure becomes empty", where(n).line, w); } }
        ts.forEachChild(n, visit);
      };
      visit(body);
    }
    for (const s of filled.values()) {
      if (s.empty) note(s, "starts empty", where(s.decl).line, w);
      if (turned) note(s, "failure becomes empty", where(turned).line, w);
      if (s.list && quiet.length) note(s, "failure unseen", quiet[0].line, w);
    }
  }
  for (const f of p.sources) {
    const visit = (n) => {
      if (ts.isCallExpression(n) && n.expression.getText() === "useRead" && !/[\\/]lib[\\/]useRead\.ts$/.test(f.fileName)) {
        const d = ts.isVariableDeclaration(n.parent) ? n.parent : null, name = d?.name;
        const own = name && ts.isIdentifier(name) ? checker.getSymbolAtLocation(name) : null;
        let used = !d || (ts.isObjectBindingPattern(name) && name.elements.some((e) => (e.propertyName ?? e.name).getText() === "reason"));
        const uses = (m) => {
          if (own && ts.isIdentifier(m) && m !== name && (ts.isShorthandPropertyAssignment(m.parent) ? checker.getShorthandAssignmentValueSymbol(m.parent) : checker.getSymbolAtLocation(m)) === own) {
            const q = m.parent;
            const picked = ts.isPropertyAccessExpression(q) && q.expression === m ? [q.name.text]
              : ts.isVariableDeclaration(q) && ts.isObjectBindingPattern(q.name) ? q.name.elements.map((e) => (e.propertyName ?? e.name).getText()) : ["reason"];
            if (picked.includes("reason")) used = true;
          }
          ts.forEachChild(m, uses);
        };
        if (own) uses(functionOver(n) ?? f);
        if (!used) { const at = `${where(n).at}:${own ? name.text : "-"}`; out.set(`${at}|reason unused`, { at, why: "reason unused", line: where(n).line, read: `${where(n).at}:${where(n).line}` }); }
      }
      ts.forEachChild(n, visit);
    };
    visit(f);
  }
  return { reads: requests.length, found: [...out.values()].sort((a, b) => (a.at + a.why < b.at + b.why ? -1 : 1)) };
}
