// Finds the changes the web client sends whose failure nobody sees. A write is a call that takes request options (`api`, `fetch`, and every
// wrapper around them: the parameter is a `RequestInit`) with a method other than GET (the
// reads are followed the same way for unread-lists-web.mjs, which looks at where their value goes). From
// there the promise is followed outwards, as it runs: through `await`, `.then`, `Promise.all`, out of the function to every place that
// calls it (resolved by the TypeScript checker, across files, through props and callbacks) — until somebody reads the failure
// (`told(…)`, a catch that uses its error or says a sentence), or nobody does: an empty catch, a handler that is not waited for, the
// unread answer of a `fetch`, a catch that knows only the abort.
// Not followed: what goes through a value the checker knows only by its type (a context, a ref); such a place counts as heard.
import { createRequire } from "node:module";
import path from "node:path";

/** `files`: replaced or added texts (absolute path → text) for the counter-tests. → [{ at: "file:function", line, why, write }] */
export function silentWrites(web, files = {}) {
  const { requests, found } = silentRequests(parsed(web, files), (write) => write);
  return { writes: requests.length, found };
}

/** The web client through the TypeScript checker. `src`: the prefix of its own files. */
export function parsed(web, files = {}) {
  const ts = createRequire(path.join(web, "package.json"))("typescript");
  const cfg = ts.getParsedCommandLineOfConfigFile(path.join(web, "tsconfig.json"), { noEmit: true, incremental: false }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  const host = ts.createCompilerHost(cfg.options, true);
  const readFile = host.readFile.bind(host), getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (f) => files[f] !== undefined || fileExists(f);
  host.readFile = (f) => files[f] ?? readFile(f);
  host.getSourceFile = (f, ...rest) => (files[f] === undefined ? getSourceFile(f, ...rest) : ts.createSourceFile(f, files[f], rest[0], true));
  const src = path.join(web, "src") + path.sep;
  const program = ts.createProgram([...new Set([...cfg.fileNames, ...Object.keys(files)])], cfg.options, host), checker = program.getTypeChecker();
  return { ts, checker, src, sources: program.getSourceFiles().filter((f) => path.resolve(f.fileName).startsWith(src)) };
}

/** The requests `pick(isWrite)` takes, each with every place its promise passes (`passes`: request → nodes), and the silent ends. */
export function silentRequests({ ts, checker, src, sources }, pick) {
  const picked = (n) => {
    if (!ts.isCallExpression(n)) return false;
    const write = n.arguments.some((a, i) => {
      const options = literal(a), m = options?.properties.find((p) => p.name?.getText() === "method");
      if (!m || /^["'`]GET["'`]$/.test(m.initializer?.getText() ?? "")) return false;
      const parameter = checker.getResolvedSignature(n)?.parameters[i];
      return !!parameter && /\bRequestInit\b/.test(checker.typeToString(checker.getTypeOfSymbolAtLocation(parameter, n)));
    });
    return write ? pick(true) : ts.isIdentifier(n.expression) && /^(api|fetch)$/.test(n.expression.text) && pick(false);
  };
  /** The object an argument is: written there, or held in a constant. */
  const literal = (a) => {
    if (ts.isObjectLiteralExpression(a)) return a;
    const d = ts.isIdentifier(a) ? checker.getSymbolAtLocation(a)?.valueDeclaration : undefined;
    return d && ts.isVariableDeclaration(d) && d.initializer && ts.isObjectLiteralExpression(d.initializer) ? d.initializer : undefined;
  };
  const wrapped = (n) => ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n);
  /** The function a value stands for, or undefined. */
  const functionOf = (expr) => {
    const d = checker.getTypeAtLocation(expr).getCallSignatures()[0]?.declaration;
    return d && d.body ? d : undefined;
  };
  const calledFunction = (call) => { const d = checker.getResolvedSignature(call)?.declaration; return d?.body ? d : functionOf(call.expression); };

  // Every use of a function by its declaration: calls, and places that hand it on.
  const uses = new Map();
  const add = (fn, node) => { if (fn && src && fn.getSourceFile().fileName.startsWith(src)) (uses.get(fn) ?? uses.set(fn, []).get(fn)).push(node); };
  const writes = [];
  const collect = (n) => {
    if (picked(n)) writes.push(n);
    if (ts.isCallExpression(n)) add(calledFunction(n), n);
    const value = ts.isIdentifier(n) || ts.isPropertyAccessExpression(n);
    if (value && n.parent && (ts.isJsxExpression(n.parent) || (ts.isCallExpression(n.parent) && n.parent.arguments.includes(n)))) add(functionOf(n), n);
    ts.forEachChild(n, collect);
  };
  for (const f of sources) collect(f);

  const found = new Map();
  const where = (n) => {
    let f = n; while (f && !(ts.isFunctionLike(f) && nameOf(f))) f = f.parent;
    const file = n.getSourceFile();
    return { at: `${path.relative(src, file.fileName)}:${f ? nameOf(f) : "-"}`, line: file.getLineAndCharacterOfPosition(n.getStart()).line + 1 };
  };
  const nameOf = (f) => {
    if (f.name) return f.name.getText();
    let p = f.parent; while (p && (ts.isCallExpression(p) || wrapped(p))) p = p.parent;
    return p && (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) ? p.name.getText() : "";
  };
  const finding = (node, why, write) => { const w = where(node); found.set(`${where(write).at}|${w.at}|${w.line}|${why}`, { ...w, why, write: `${where(write).at}:${where(write).line}` }); };

  /** Does this handler do something with the failure: read the error, say a sentence, throw on? */
  const hears = (body, param) => {
    let yes = false;
    const visit = (n) => {
      if (ts.isCallExpression(n) && /^console\./.test(n.expression.getText())) return;
      // `if (e.name === "AbortError") return;` asks what kind it is and says nothing.
      if (ts.isIfStatement(n) && /AbortError/.test(n.expression.getText())) { visit(n.thenStatement); if (n.elseStatement) visit(n.elseStatement); return; }
      if (ts.isThrowStatement(n) || (ts.isIdentifier(n) && param && n.text === param) || (ts.isCallExpression(n) && /^(t|alert|told|say)$/.test(n.expression.getText()))) yes = true;
      // A switch of its own for the failure: `setFailed(true)`.
      if (ts.isCallExpression(n) && /^set\w*(fail|err|bad|broken)/i.test(n.expression.getText()) && n.arguments[0]?.kind === ts.SyntaxKind.TrueKeyword) yes = true;
      ts.forEachChild(n, visit);
    };
    visit(body);
    return yes;
  };
  const hearingHandler = (h) => {
    if (ts.isArrowFunction(h) || ts.isFunctionExpression(h)) {
      const p = h.parameters[0]?.name;
      return p && !ts.isIdentifier(p) ? true : hears(h.body, p?.text);
    }
    return !/^console\./.test(h.getText()); // setError, reject …
  };

  let done = new Set();
  /** The uses of a parameter (by position or prop name) inside a function: what is handed over there. */
  const parameterUses = (fn, index, prop) => {
    const p = fn.parameters?.[index];
    if (!p) return [];
    const symbols = [];
    let viaProps = null;
    if (prop === undefined) symbols.push(p.name);
    else if (ts.isObjectBindingPattern(p.name)) { const e = p.name.elements.find((x) => (x.propertyName ?? x.name).getText() === prop); if (e) symbols.push(e.name); }
    else viaProps = p.name.getText();
    const names = symbols.map((n) => checker.getSymbolAtLocation(n)), out = [];
    const visit = (n) => {
      const hit = ts.isIdentifier(n) && names.includes(checker.getSymbolAtLocation(n)) && !symbols.includes(n)
        ? n : viaProps && ts.isPropertyAccessExpression(n) && n.expression.getText() === viaProps && n.name.text === prop ? n : null;
      if (hit) out.push(ts.isCallExpression(hit.parent) && hit.parent.expression === hit ? hit.parent : hit);
      ts.forEachChild(n, visit);
    };
    visit(fn.body);
    return out;
  };
  /** A function whose promise may fail is handed over as a value. */
  const handedOver = (value, write) => {
    let p = value.parent;
    while (wrapped(p)) { value = p; p = p.parent; }
    if (ts.isJsxExpression(p)) {
      const attribute = p.parent;
      if (!ts.isJsxAttribute(attribute)) return;
      const tag = attribute.parent.parent.tagName, name = attribute.name.getText();
      if (/^[a-z]/.test(tag.getText())) return finding(value, "the event does not wait for it", write);
      const component = functionOf(tag);
      for (const u of component ? parameterUses(component, 0, name) : []) follow(u, write);
      return;
    }
    if (ts.isCallExpression(p) && p.arguments.includes(value)) {
      const callee = p.expression.getText();
      if (/(^|\.)told$/.test(callee)) return p.arguments[1] && hearingHandler(p.arguments[1]) ? undefined : finding(p, "its `say` reads nothing", write);
      if (/(^|\.)useCallback$/.test(callee)) return; // the same function under the variable's name
      if (/\.(then|map|flatMap)$/.test(callee)) return follow(p, write, true);
      if (/(^|\.)(useEffect|useLayoutEffect|setTimeout|setInterval|requestAnimationFrame|queueMicrotask|addEventListener|forEach|startTransition)$/.test(callee)) return finding(value, `${callee} does not wait for it`, write);
      const fn = calledFunction(p);
      if (fn) for (const u of parameterUses(fn, p.arguments.indexOf(value))) follow(u, write);
    }
  };
  /** `node`: a call that gives the promise of a write (or a value of such a function). `chained`: already part of the promise chain. */
  function follow(node, write) {
    if (done.has(node)) return;
    done.add(node);
    if (!ts.isCallExpression(node)) return handedOver(node, write);
    let c = node, awaited = false;
    while (c.parent) {
      const p = c.parent;
      if (ts.isAwaitExpression(p)) awaited = true;
      else if (ts.isPropertyAccessExpression(p) && ts.isCallExpression(p.parent) && p.parent.expression === p) {
        const call = p.parent, handler = p.name.text === "catch" ? call.arguments[0] : p.name.text === "then" ? call.arguments[1] : null;
        if (handler) return hearingHandler(handler) ? undefined : finding(call, "its catch reads nothing", write);
        c = call; continue;
      } else if (ts.isTryStatement(p) && p.tryBlock === c && p.catchClause && awaited) {
        return hears(p.catchClause.block, p.catchClause.variableDeclaration?.name.getText()) ? undefined : finding(p.catchClause, "its catch reads nothing", write);
      } else if (ts.isVoidExpression(p) || (ts.isExpressionStatement(p) && !awaited)) return finding(node, "nobody waits for it", write);
      else if (ts.isFunctionLike(p)) {
        // Out of the function: to everybody who calls it, or whoever it is handed to.
        if (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) handedOver(p, write);
        for (const u of uses.get(p) ?? []) follow(u, write);
        return;
      }
      c = p;
    }
  }
  const passes = new Map();
  for (const w of writes) {
    passes.set(w, done = new Set());
    // `fetch` does not fail on a refusal: an answer nobody looks at is a silent one, too.
    let p = w.parent; while (ts.isAwaitExpression(p) || wrapped(p)) p = p.parent;
    const then = ts.isPropertyAccessExpression(p) && p.name.text === "then" ? p.parent.arguments?.[0] : undefined;
    const unread = ts.isExpressionStatement(p) || (then && ts.isArrowFunction(then) && !then.parameters.length);
    if (w.expression.getText() === "fetch" && unread) finding(w, "the answer is not read", w);
    follow(w, w);
  }
  return { requests: writes, passes, where, found: [...found.values()].sort((a, b) => (a.write + a.at < b.write + b.at ? -1 : 1)) };
}
