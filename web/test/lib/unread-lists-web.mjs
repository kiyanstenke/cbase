// Finds the lists of the web client that look empty when they were never read. A read is `api(…)` or `fetch(…)` without a method (or GET);
// its promise is followed as in silent-writes-web.mjs, and its VALUE from there: through `await`, `.then`, variables, into the `useState`
// it fills. Three shapes are found, each under "file:function:state":
//   "starts empty"          the state is `[]`, `{}`, `0`, `new Map()` … before anything was read - nobody can tell it from "nothing there"
//   "failure becomes empty" a catch on the way answers or sets an empty value
//   "failure unseen"        the state is a list, and one way the read can fail ends without a word (silent-writes-web.mjs)
// The way out of all three is `useRead` (src/lib/useRead.ts): `null` until read, and the reason kept until then, for `<Unread>` in
// CbKit. The fourth shape is that way out left half open:
//   "reason unused"         a `useRead` whose result is only asked for its value; neither handed on nor its `reason` read
// and one that makes "not read" empty again on the last step:
//   "unread taken for empty" `const list = read.value ?? []`, and then "is it empty?" (`list.length === 0`, `!list.length`, `list.length ? … : …`)
//                           asked where no condition around it looks at the read, and answered with something to be seen: a sentence, an element
// A catch inside the function given to `useRead` that answers with an empty value is a "failure becomes empty" as well.
// Not seen: a list that is no `useState` (a ref, a store outside of React), a value handed on through props.
import path from "node:path";
import { parsed, silentRequests } from "./silent-writes-web.mjs";

const EMPTY = /^\(?(\[\]( as .*)?|\{\s*\}|0|new (Map|Set)(<[\s\S]*>)?\(\))\)?$/;
export function unreadLists(web, files = {}) {
  const p = parsed(web, files), { ts, checker } = p;
  const { requests, passes, where, found: silent } = silentRequests(p, (write) => !write);
  const empty = (e) => EMPTY.test(e.getText().trim());
  // Also by name (`?? NO_ROWS`), and an object of nothing but empty ones.
  const emptyValue = (e) => {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e)) e = e.expression;
    if (ts.isIdentifier(e)) { const d = checker.getSymbolAtLocation(e)?.valueDeclaration; return !!d && ts.isVariableDeclaration(d) && !!d.initializer && emptyValue(d.initializer); }
    if (ts.isObjectLiteralExpression(e)) return e.properties.every((x) => ts.isPropertyAssignment(x) && (emptyValue(x.initializer) || /^(null|undefined|false|"")$/.test(x.initializer.getText())));
    if (ts.isCallExpression(e) && e.expression.getText() === "Promise.resolve") return !!e.arguments[0] && emptyValue(e.arguments[0]);
    return empty(e);
  };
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
  // What a name stands for, once: its symbol, also behind a shorthand property.
  const symbolOf = (m) => (ts.isShorthandPropertyAssignment(m.parent) ? checker.getShorthandAssignmentValueSymbol(m.parent) : checker.getSymbolAtLocation(m));
  const has = (n, f) => { let yes = false; const v = (m) => { if (f(m)) yes = true; else if (!yes) ts.forEachChild(m, v); }; v(n); return yes; };
  // The read behind `const { value: a, load } = useRead(…)` or `const read = useRead(…)`: every name that knows whether it was read, and
  // the lists made out of its value with an empty one in place of `null`.
  const takenForEmpty = (call, d) => {
    const scope = functionOver(call), knows = new Set(), lists = new Map(), names = (x) => (ts.isIdentifier(x) ? [x] : x.elements.flatMap((e) => (e.name ? names(e.name) : [])));
    for (const x of names(d.name)) knows.add(checker.getSymbolAtLocation(x));
    const mentions = (n) => has(n, (m) => ts.isIdentifier(m) && knows.has(symbolOf(m)));
    const collect = (n) => {
      if (ts.isVariableDeclaration(n) && n !== d && n.initializer && !ts.isFunctionLike(n.initializer) && functionOver(n) === scope && mentions(n.initializer)) {
        const e = n.initializer;
        if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && emptyValue(e.right)) {
          // `const { rows, more } = read.value ?? { rows: [], more: null }`: only `rows` is a list then.
          const part = (x) => (ts.isObjectBindingPattern(n.name) && ts.isObjectLiteralExpression(e.right) ? e.right.properties.find((y) => y.name?.getText() === (x.parent.propertyName ?? x).getText())?.initializer : e.right);
          for (const x of names(n.name)) if (part(x) && emptyValue(part(x))) lists.set(checker.getSymbolAtLocation(x), x);
        }
        else if (!ts.isCallExpression(e) && !ts.isAwaitExpression(e)) for (const x of names(n.name)) knows.add(checker.getSymbolAtLocation(x));
      }
      ts.forEachChild(n, collect);
    };
    if (scope) collect(scope);
    if (!lists.size) return;
    // A condition around the question: what stands left of `&&` and `||`, the test of `?:` and `if`, an early return before it.
    const guarded = (n) => {
      for (let c = n; c.parent && c !== scope; c = c.parent) {
        const q = c.parent;
        if (ts.isBinaryExpression(q) && q.right === c && /^(&&|\|\|)$/.test(q.operatorToken.getText()) && mentions(q.left)) return true;
        if (ts.isBinaryExpression(q) && q.left === c && /^(&&|\|\|)$/.test(q.operatorToken.getText()) && mentions(q.right)) return true;
        if ((ts.isConditionalExpression(q) && c !== q.condition && mentions(q.condition)) || (ts.isIfStatement(q) && c !== q.expression && mentions(q.expression))) return true;
        if (ts.isBlock(q) && q.statements.slice(0, q.statements.indexOf(c)).some((s) => ts.isIfStatement(s) && mentions(s.expression) && has(s.thenStatement, ts.isReturnStatement))) return true;
      }
      return false;
    };
    // Something to be seen: an element, a text of the interface.
    const seen = (n) => has(n, (m) => ts.isJsxElement(m) || ts.isJsxSelfClosingElement(m) || (ts.isCallExpression(m) && m.expression.getText() === "t")) || (ts.isStringLiteral(n) && !!n.text.trim());
    const ask = (n) => {
      if (ts.isPropertyAccessExpression(n) && n.name.text === "length" && ts.isIdentifier(n.expression) && lists.has(checker.getSymbolAtLocation(n.expression))) {
        const q = n.parent, whole = ts.isBinaryExpression(q) && q.left === n ? q : n, up = whole.parent;
        const compared = whole === q ? `${q.operatorToken.getText()} ${q.right.getText()}` : "", turned = ts.isPrefixUnaryExpression(up) && up.operator === ts.SyntaxKind.ExclamationToken;
        const none = turned || /^(===? 0|<= 0|< 1)$/.test(compared), some = !turned && /^(|> 0|!==? 0|>= 1|&& .*)$/s.test(compared);
        // Up to the place that decides what an empty list shows.
        let c = turned ? up : whole;
        while (ts.isParenthesizedExpression(c.parent) || (ts.isBinaryExpression(c.parent) && (c.parent.left === c || c.parent.right === c) && !seen(c.parent.right))) c = c.parent;
        const p2 = c.parent, shown = ts.isConditionalExpression(p2) && p2.condition === c ? (none ? p2.whenTrue : p2.whenFalse)
          : ts.isIfStatement(p2) && p2.expression === c ? (none ? p2.thenStatement : null) : none && ts.isBinaryExpression(p2) && p2.left === c ? p2.right : null;
        if ((none || some) && shown && seen(shown) && !guarded(whole)) {
          const at = `${where(call).at}:${n.expression.text}`; out.set(`${at}|unread taken for empty`, { at, why: "unread taken for empty", line: where(n).line, read: `${where(call).at}:${where(call).line}` });
        }
      }
      ts.forEachChild(n, ask);
    };
    ask(scope);
  };
  for (const f of p.sources) {
    const visit = (n) => {
      if (ts.isCallExpression(n) && n.expression.getText() === "useRead" && !/[\\/]lib[\\/]useRead\.ts$/.test(f.fileName)) {
        const d = ts.isVariableDeclaration(n.parent) ? n.parent : null;
        if (d) takenForEmpty(n, d);
        let read = n.arguments[1];
        if (read && ts.isIdentifier(read)) { const s = checker.getSymbolAtLocation(read), o = s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s; read = o?.valueDeclaration ?? read; }
        const answers = (body) => (ts.isBlock(body) ? has(body, (m) => ts.isReturnStatement(m) && !!m.expression && emptyValue(m.expression)) : emptyValue(body));
        const swallowed = (m) => (ts.isCatchClause(m) && answers(m.block))
          || (ts.isCallExpression(m) && ts.isPropertyAccessExpression(m.expression) && m.expression.name.text === "catch" && !!m.arguments[0] && ts.isFunctionLike(m.arguments[0]) && answers(m.arguments[0].body));
        if (read && has(read, swallowed)) {
          const at = `${where(n).at}:${d && ts.isIdentifier(d.name) ? d.name.text : "-"}`;
          out.set(`${at}|failure becomes empty`, { at, why: "failure becomes empty", line: where(n).line, read: `${where(n).at}:${where(n).line}` });
        }
      }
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
