// The flow diagram of one function (spec "Codekarte", E5 / slice 3), as a pure calculation: the function's source is parsed with
// Lezer (the parsers behind @codemirror/lang-javascript and lang-python) into a small model: a sequence of steps with the control flow
// (if/else, switch/match, loops, try/catch/finally, return/throw, await) and the calls; runs of plain statements collapse into ONE
// grey step "n lines". A call whose name ENDS where a call site of an index edge ends (`sites` with `end`, 0-based like LSP: tsserver
// reports the whole callee expression `this.store.load`, Pyright the name; both end at the name) links to
// that function (double-click goes one level deeper); a site of an external call marks it external; any other call is unlinked
// (grey too). Anonymous callbacks belong to the surrounding flow: their bodies are not walked (E4).
//
// No React (web/test/codemap-flow.test.mjs compiles it with tsc and runs TS and Python samples). Every step carries the 0-based line
// range it covers (`from`/`to`, inclusive): the code panel marks those lines, and a click in the code finds the step (`stepAtLine`).
import { parser as jsParser } from "@lezer/javascript";
import { parser as pyParser } from "@lezer/python";
import type { SyntaxNode } from "@lezer/common";
import { highlightTree, tagHighlighter, tags as tg } from "@lezer/highlight";

export type FlowPos = { line: number; character: number };
export type FlowLanguage = "typescript" | "javascript" | "python";
/** The index around the function: its outgoing edges and external calls with their call sites. */
export type FlowSite = FlowPos & { end?: FlowPos };
export type FlowLinks = { edges: readonly { to: string; sites: readonly FlowSite[] }[]; external: readonly { name: string; where: string; sites: readonly FlowSite[] }[] };
export type FlowArm = { label: string; steps: FlowStep[] };
type Span = { from: number; to: number };
export type FlowStep = Span & (
  | { kind: "lines"; n: number }
  | { kind: "call"; label: string; await: boolean; target: string | null; external: string | null; site: FlowPos }
  | { kind: "await"; label: string }
  | { kind: "return" | "throw"; label: string }
  | { kind: "branch"; label: string; arms: FlowArm[] }
  | { kind: "loop"; label: string; body: FlowStep[] }
  | { kind: "try"; body: FlowStep[]; arms: FlowArm[]; final: FlowStep[] | null }
);
export type FlowModel = Span & { steps: FlowStep[] };

const FUNCTION_NODES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunction", "MethodDeclaration", "FunctionDefinition", "LambdaExpression"]);
const NESTED_SCOPES = new Set([...FUNCTION_NODES, "ClassDeclaration", "ClassExpression", "ClassDefinition"]);
const NOISE = new Set(["{", "}", ";", ":", "LineComment", "BlockComment", "Comment", "⚠"]);
const LABEL_MAX = 48;

/** The positions of the line starts (index = line). */
export function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) out.push(i + 1);
  return out;
}

export function flowModel(source: string, language: FlowLanguage, fn: { start: FlowPos; selection: FlowPos; end: FlowPos }, links: FlowLinks, o: { path?: string } = {}): FlowModel | null {
  const starts = lineStarts(source);
  const offsetOf = (p: FlowPos) => Math.min(source.length, (starts[Math.min(Math.max(0, p.line), starts.length - 1)] ?? 0) + Math.max(0, p.character));
  const lineOf = (off: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= off) lo = m; else hi = m - 1; } return lo; };
  const python = language === "python";
  const tree = parserFor(language, o.path).parse(source);
  // The function node: the smallest function-like node that holds the selection (the name); else the largest one starting on the
  // function's first line (`const f = () => …`: the name stands before the arrow).
  const sel = offsetOf(fn.selection);
  let holding: SyntaxNode | null = null, onLine: SyntaxNode | null = null;
  tree.iterate({
    enter(r) {
      if (!FUNCTION_NODES.has(r.name)) return;
      const n = r.node;
      if (n.from <= sel && sel <= n.to && (!holding || n.to - n.from < holding.to - holding.from)) holding = n;
      if (lineOf(n.from) === fn.start.line && (!onLine || n.to - n.from > onLine.to - onLine.from)) onLine = n;
    },
  });
  // A holder that starts before the function's first line is an enclosing function (the name of `const f = () => …` lies outside the
  // arrow): then the node on the first line wins.
  const h = holding as SyntaxNode | null;
  const node: SyntaxNode | null = h && lineOf(h.from) >= fn.start.line ? h : onLine ?? h;
  if (!node) return null;
  const text = (a: number, b: number) => source.slice(a, b).replace(/\s+/g, " ").trim();
  const short = (s: string) => (s.length > LABEL_MAX ? `${s.slice(0, LABEL_MAX - 1)}…` : s);
  const span = (n: { from: number; to: number }): Span => ({ from: lineOf(n.from), to: lineOf(Math.max(n.from, n.to - 1)) });
  const kids = (n: SyntaxNode): SyntaxNode[] => { const out: SyntaxNode[] = []; for (let c = n.firstChild; c; c = c.nextSibling) out.push(c); return out; };

  // Call sites → link (see the header). A missing `end` is the start.
  type Site = { off: number; endOff: number; pos: FlowPos; target: string | null; external: string | null };
  const sites: Site[] = [];
  for (const e of links.edges) for (const s of e.sites) sites.push({ off: offsetOf(s), endOff: offsetOf(s.end ?? s), pos: { line: s.line, character: s.character }, target: e.to, external: null });
  for (const x of links.external) for (const s of x.sites) sites.push({ off: offsetOf(s), endOff: offsetOf(s.end ?? s), pos: { line: s.line, character: s.character }, target: null, external: x.where || x.name });

  const calleeOf = (call: SyntaxNode): SyntaxNode | null => {
    if (call.name === "NewExpression") return kids(call).find((c) => c.name !== "new" && c.name !== "ArgList") ?? null;
    return call.firstChild;
  };
  const nameSpan = (callee: SyntaxNode): Span => {
    if (callee.name === "MemberExpression") {
      const last = kids(callee).reverse().find((c) => c.name === "PropertyName" || c.name === "PrivatePropertyName" || c.name === "VariableName");
      if (last) return { from: last.from, to: last.to };
    }
    return { from: callee.from, to: callee.to };
  };
  // Every call of the function gets its site in two passes (callbacks included: their sites belong to them, not to a step):
  //   1. exact: the site's end is the end of the call's name;
  //   2. for a call still without one: a site starting within [callee start, name end], one starting AT the name first.
  const linkOf = new Map<string, Site>();
  const callKey = (x: { from: number; to: number }) => `${x.from}:${x.to}`;
  {
    const calls: { key: string; from: number; name: Span }[] = [];
    const walkAll = (x: SyntaxNode) => {
      for (const c of kids(x)) walkAll(c);
      if (x.name !== "CallExpression" && x.name !== "NewExpression") return;
      const callee = calleeOf(x);
      if (callee) calls.push({ key: callKey(x), from: callee.from, name: nameSpan(callee) });
    };
    walkAll(node);
    const used = new Set<number>();
    for (const c of calls) {
      const i = sites.findIndex((s, j) => !used.has(j) && s.endOff === c.name.to);
      if (i >= 0) { used.add(i); linkOf.set(c.key, sites[i]); }
    }
    for (const c of calls) {
      if (linkOf.has(c.key)) continue;
      const inside = sites.map((s, j) => ({ s, j })).filter(({ s, j }) => !used.has(j) && s.off >= c.from && s.off <= c.name.to);
      const pick = inside.find(({ s }) => s.off === c.name.from) ?? inside[0];
      if (pick) { used.add(pick.j); linkOf.set(c.key, pick.s); }
    }
  }
  /** The calls in a statement in evaluation order (arguments before the call), without nested function bodies. */
  const callsIn = (n: SyntaxNode): FlowStep[] => {
    const out: FlowStep[] = [];
    const walk = (x: SyntaxNode) => {
      if (NESTED_SCOPES.has(x.name)) return;
      for (const c of kids(x)) walk(c);
      if (x.name !== "CallExpression" && x.name !== "NewExpression") return;
      const callee = calleeOf(x);
      if (!callee) return;
      const ns = nameSpan(callee);
      const hit = linkOf.get(callKey(x)) ?? null;
      // A chain (`a.load(x).then`) is named by its last link (`….then`): the call before it is a step of its own.
      const whole = text(callee.from, callee.to), cut = whole.lastIndexOf(")");
      const label = short((x.name === "NewExpression" ? "new " : "") + (cut >= 0 ? `…${whole.slice(cut + 1)}` : whole));
      out.push({ ...span(x), kind: "call", label, await: x.parent?.name === "AwaitExpression", target: hit?.target ?? null, external: hit?.external ?? null, site: hit?.pos ?? { line: lineOf(ns.from), character: ns.from - starts[lineOf(ns.from)] } });
    };
    walk(n);
    return out;
  };
  const awaitsWithoutCall = (n: SyntaxNode): boolean => {
    let found = false;
    const walk = (x: SyntaxNode) => {
      if (found || NESTED_SCOPES.has(x.name)) return;
      if (x.name === "AwaitExpression" && !kids(x).some((c) => c.name === "CallExpression")) { found = true; return; }
      for (const c of kids(x)) walk(c);
    };
    walk(n);
    return found;
  };

  // Plain statements collect into a run; any other step closes it.
  const seq = (stmts: SyntaxNode[]): FlowStep[] => {
    const out: FlowStep[] = [];
    let run: Span | null = null;
    const close = () => { if (run) { out.push({ ...run, kind: "lines", n: run.to - run.from + 1 }); run = null; } };
    const plain = (n: SyntaxNode) => { const s = span(n); run = run ? { from: Math.min(run.from, s.from), to: Math.max(run.to, s.to) } : s; };
    for (const n of stmts) {
      const steps = statement(n);
      if (steps === null) { plain(n); continue; }
      close();
      out.push(...steps);
    }
    close();
    return out;
  };
  const bodyOf = (n: SyntaxNode | null | undefined): SyntaxNode[] => {
    if (!n) return [];
    if (n.name === "Block" || n.name === "Body") return kids(n).filter((c) => !NOISE.has(c.name));
    return [n];
  };
  /** The steps of one statement; null = a plain statement (collapses into "n lines"). */
  const statement = (n: SyntaxNode): FlowStep[] | null => {
    const s = span(n);
    switch (n.name) {
      case "Block": return seq(bodyOf(n));
      case "LabeledStatement": return seq(kids(n).filter((c) => !NOISE.has(c.name) && c.name !== "Label"));
      case "IfStatement": return python ? pyIf(n) : jsIf(n);
      case "ForStatement": case "ForInStatement": case "ForOfStatement": case "WhileStatement": case "DoStatement": {
        const parts = kids(n);
        const body = python ? parts.find((c) => c.name === "Body") ?? null : n.name === "DoStatement" ? parts.find((c) => c.name !== "do" && !NOISE.has(c.name)) ?? null : parts[parts.length - 1];
        const head = n.name === "DoStatement" ? `do … ${text(body ? body.to : n.from, n.to).replace(/;$/, "")}` : text(n.from, body ? body.from : n.to).replace(/:$/, "");
        return [{ ...s, kind: "loop", label: short(head), body: seq(bodyOf(body)) }];
      }
      case "SwitchStatement": return [jsSwitch(n)];
      case "MatchStatement": return [pyMatch(n)];
      case "TryStatement": return [python ? pyTry(n) : jsTry(n)];
      case "WithStatement": {
        const body = kids(n).find((c) => c.name === "Body");
        const head = kids(n).filter((c) => c !== body).flatMap(callsIn);
        return [...head, ...seq(bodyOf(body))];
      }
      case "ReturnStatement": case "ThrowStatement": case "RaiseStatement": {
        const kind = n.name === "ReturnStatement" ? "return" : "throw";
        return [...callsIn(n), { ...s, kind, label: short(text(n.from, n.to).replace(/;$/, "")) }];
      }
      case "FunctionDeclaration": case "ClassDeclaration": case "FunctionDefinition": case "ClassDefinition": case "DecoratedStatement":
        return null; // a named nested function is its own block on the map
      default: {
        const calls = callsIn(n);
        if (calls.length) return calls;
        if (awaitsWithoutCall(n)) return [{ ...s, kind: "await", label: short(text(n.from, n.to).replace(/;$/, "")) }];
        return null;
      }
    }
  };
  const condCalls = (n: SyntaxNode | null | undefined): FlowStep[] => (n ? callsIn(n) : []);
  // The calls in the conditions come first (they run before a branch is taken).
  const jsIf = (n: SyntaxNode): FlowStep[] => {
    const arms: FlowArm[] = [];
    const pre: FlowStep[] = [];
    let cur: SyntaxNode | null = n, word = "if";
    while (cur) {
      const parts = kids(cur);
      const cond = parts.find((c) => c.name === "ParenthesizedExpression") ?? null;
      pre.push(...condCalls(cond));
      const rest = parts.filter((c) => c !== cond && c.name !== "if");
      const elseAt = rest.findIndex((c) => c.name === "else");
      const then = elseAt < 0 ? rest[0] : rest[elseAt - 1] ?? rest[0];
      arms.push({ label: short(`${word} ${cond ? text(cond.from, cond.to) : ""}`.trim()), steps: seq(bodyOf(then)) });
      const alt = elseAt >= 0 ? rest[elseAt + 1] : null;
      if (alt?.name === "IfStatement") { cur = alt; word = "else if"; continue; }
      if (alt) arms.push({ label: "else", steps: seq(bodyOf(alt)) });
      cur = null;
    }
    return [...pre, { ...span(n), kind: "branch", label: "if", arms }];
  };
  const pyIf = (n: SyntaxNode): FlowStep[] => {
    const arms: FlowArm[] = [];
    const pre: FlowStep[] = [];
    const parts = kids(n);
    for (let i = 0; i < parts.length; i++) {
      const w = parts[i].name;
      if (w !== "if" && w !== "elif" && w !== "else") continue;
      const bodyAt = parts.findIndex((c, j) => j > i && c.name === "Body");
      if (bodyAt < 0) continue;
      const cond = w === "else" ? "" : text(parts[i + 1].from, parts[bodyAt - 1].to);
      if (w !== "else") for (const c of parts.slice(i + 1, bodyAt)) pre.push(...callsIn(c));
      arms.push({ label: short(w === "else" ? "else" : `${w} ${cond}`), steps: seq(bodyOf(parts[bodyAt])) });
      i = bodyAt;
    }
    return [...pre, { ...span(n), kind: "branch", label: "if", arms }];
  };
  const jsSwitch = (n: SyntaxNode): FlowStep => {
    const parts = kids(n);
    const cond = parts.find((c) => c.name === "ParenthesizedExpression");
    const body = parts.find((c) => c.name === "SwitchBody");
    const arms: FlowArm[] = [];
    let label: string[] = [], stmts: SyntaxNode[] = [];
    const flush = () => { if (label.length) arms.push({ label: short(label.join(" ")), steps: seq(stmts) }); label = []; stmts = []; };
    for (const c of body ? kids(body).filter((x) => !NOISE.has(x.name)) : []) {
      if (c.name === "CaseLabel" || c.name === "DefaultLabel") {
        if (stmts.length) flush();
        label.push(text(c.from, c.to).replace(/:$/, ""));
      } else if (c.name !== "BreakStatement") stmts.push(c);
    }
    flush();
    return { ...span(n), kind: "branch", label: short(`switch ${cond ? text(cond.from, cond.to) : ""}`.trim()), arms };
  };
  const pyMatch = (n: SyntaxNode): FlowStep => {
    const body = kids(n).find((c) => c.name === "MatchBody");
    const subject = kids(n).find((c) => c.name !== "match" && c.name !== "MatchBody");
    const arms: FlowArm[] = (body ? kids(body).filter((c) => c.name === "MatchClause") : []).map((c) => {
      const b = kids(c).find((x) => x.name === "Body");
      return { label: short(text(c.from, b ? b.from : c.to).replace(/:$/, "")), steps: seq(bodyOf(b)) };
    });
    return { ...span(n), kind: "branch", label: short(`match ${subject ? text(subject.from, subject.to) : ""}`.trim()), arms };
  };
  const jsTry = (n: SyntaxNode): FlowStep => {
    const parts = kids(n);
    const block = parts.find((c) => c.name === "Block");
    const arms: FlowArm[] = [];
    let final: FlowStep[] | null = null;
    for (const c of parts) {
      if (c.name === "CatchClause") {
        const b = kids(c).find((x) => x.name === "Block");
        arms.push({ label: short(text(c.from, b ? b.from : c.to)), steps: seq(bodyOf(b)) });
      } else if (c.name === "FinallyClause") final = seq(bodyOf(kids(c).find((x) => x.name === "Block")));
    }
    return { ...span(n), kind: "try", body: seq(bodyOf(block)), arms, final };
  };
  const pyTry = (n: SyntaxNode): FlowStep => {
    const parts = kids(n);
    let body: FlowStep[] = [], final: FlowStep[] | null = null;
    const arms: FlowArm[] = [];
    for (let i = 0; i < parts.length; i++) {
      const w = parts[i].name;
      if (w !== "try" && w !== "except" && w !== "else" && w !== "finally") continue;
      const at = parts.findIndex((c, j) => j > i && c.name === "Body");
      if (at < 0) continue;
      const steps = seq(bodyOf(parts[at]));
      if (w === "try") body = steps;
      else if (w === "finally") final = steps;
      else arms.push({ label: short(text(parts[i].from, parts[at].from).replace(/:$/, "")), steps });
      i = at;
    }
    return { ...span(n), kind: "try", body, arms, final };
  };

  // The body: a block, or the expression of an arrow function / lambda.
  const parts = kids(node);
  const body = parts.find((c) => c.name === "Block" || c.name === "Body") ?? null;
  let steps: FlowStep[];
  if (body) steps = seq(bodyOf(body));
  else {
    const expr = parts[parts.length - 1];
    const calls = expr ? callsIn(expr) : [];
    steps = expr ? [...calls, { ...span(expr), kind: "return", label: short(text(expr.from, expr.to)) }] : [];
  }
  return { ...span(node), steps };
}

/** Every step in order (depth-first, arms in order): for the line ↔ step marking. */
export function flatSteps(steps: readonly FlowStep[]): FlowStep[] {
  const out: FlowStep[] = [];
  const walk = (list: readonly FlowStep[]) => {
    for (const s of list) {
      out.push(s);
      if (s.kind === "branch") for (const a of s.arms) walk(a.steps);
      else if (s.kind === "loop") walk(s.body);
      else if (s.kind === "try") { walk(s.body); for (const a of s.arms) walk(a.steps); if (s.final) walk(s.final); }
    }
  };
  walk(steps);
  return out;
}

/** The innermost step that covers `line` (a click in the code marks it). */
export function stepAtLine(steps: readonly FlowStep[], line: number): FlowStep | null {
  let best: FlowStep | null = null;
  for (const s of flatSteps(steps)) if (s.from <= line && line <= s.to && (!best || s.to - s.from <= best.to - best.from)) best = s;
  return best;
}

// ── Code colours (the code beside the flow) ──────────────────────────────────────────────────────────────────────────────────────
function parserFor(language: FlowLanguage, path = "") {
  if (language === "python") return pyParser;
  const jsx = /\.[jt]sx$/.test(path);
  return jsParser.configure({ dialect: [language === "typescript" ? "ts" : "", jsx ? "jsx" : ""].filter(Boolean).join(" ") });
}
/** The roles of components/code/codeTheme.ts (SyntaxColors keys): the panel colours the code like the editor (Dark/Light Modern). */
export type CodeRole = "keyword" | "controlWord" | "string" | "regexp" | "escape" | "fn" | "type" | "variable" | "constant" | "count" | "comment" | "tag" | "attribute" | "operator" | "punctuation" | "meta";
export type CodeSegment = { text: string; role: CodeRole | null };
// The same tag → role rules as the editor's syntaxRules (the most specific tag wins).
const HIGHLIGHTER = tagHighlighter([
  { tag: [tg.keyword, tg.definitionKeyword, tg.modifier, tg.operatorKeyword, tg.self, tg.bool, tg.null, tg.atom, tg.special(tg.brace), tg.function(tg.punctuation)], class: "keyword" },
  { tag: [tg.controlKeyword, tg.moduleKeyword], class: "controlWord" },
  { tag: [tg.name, tg.variableName, tg.propertyName], class: "variable" },
  { tag: [tg.function(tg.variableName), tg.function(tg.propertyName), tg.function(tg.definition(tg.variableName)), tg.function(tg.definition(tg.propertyName)), tg.macroName], class: "fn" },
  { tag: [tg.typeName, tg.className, tg.namespace], class: "type" },
  { tag: [tg.constant(tg.name), tg.constant(tg.variableName), tg.constant(tg.propertyName)], class: "constant" },
  { tag: [tg.number, tg.integer, tg.float, tg.unit], class: "count" },
  { tag: [tg.string, tg.special(tg.string), tg.docString, tg.character, tg.attributeValue], class: "string" },
  { tag: [tg.regexp], class: "regexp" },
  { tag: [tg.escape], class: "escape" },
  { tag: [tg.comment, tg.lineComment, tg.blockComment, tg.docComment], class: "comment" },
  { tag: [tg.tagName], class: "tag" },
  { tag: [tg.attributeName], class: "attribute" },
  { tag: [tg.operator], class: "operator" },
  { tag: [tg.punctuation, tg.separator, tg.bracket], class: "punctuation" },
  { tag: [tg.meta, tg.processingInstruction], class: "meta" },
]);

/** Lines `from`..`to` (0-based, inclusive) of a file as coloured segments; the whole file is parsed (a line needs its context). */
export function highlightLines(source: string, language: FlowLanguage, o: { path?: string; from: number; to: number }): CodeSegment[][] {
  const starts = lineStarts(source);
  const from = Math.max(0, Math.min(o.from, starts.length - 1)), to = Math.max(from, Math.min(o.to, starts.length - 1));
  const endOf = (l: number) => (l + 1 < starts.length ? starts[l + 1] - 1 : source.length);
  const marks: { from: number; to: number; role: CodeRole }[] = [];
  highlightTree(parserFor(language, o.path).parse(source), HIGHLIGHTER, (a, b, cls) => { marks.push({ from: a, to: b, role: cls.split(" ")[0] as CodeRole }); }, starts[from], endOf(to));
  const lines: CodeSegment[][] = [];
  let k = 0;
  for (let l = from; l <= to; l++) {
    const ls = starts[l], le = endOf(l);
    const segs: CodeSegment[] = [];
    let pos = ls;
    while (k < marks.length && marks[k].to <= ls) k++;
    for (let j = k; j < marks.length && marks[j].from < le; j++) {
      const a = Math.max(marks[j].from, ls), b = Math.min(marks[j].to, le);
      if (b <= pos) continue;
      if (a > pos) segs.push({ text: source.slice(pos, a), role: null });
      segs.push({ text: source.slice(Math.max(a, pos), b), role: marks[j].role });
      pos = b;
    }
    if (pos < le) segs.push({ text: source.slice(pos, le), role: null });
    lines.push(segs.map((x) => ({ ...x, text: x.text.replace(/\r$/, "") })).filter((x) => x.text));
  }
  return lines;
}
