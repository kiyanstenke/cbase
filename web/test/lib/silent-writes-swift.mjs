// Finds the changes the iOS app sends whose failure nobody sees, by source: Swift has no checker at hand here, so names stand for functions.
// A write is `client.send/post/put/patch/delete/upload…(` (or on a constant that is the client, or without it inside the client itself); a
// function that throws and sends one is a write itself, under its name, and so on.
// Silent is: `try?` in front of one; a `catch` that neither reads the error (printing it is not reading) nor says a sentence; a
// `Task { try await … }` whose error nobody asks for; a `Told` that no page shows (`untoldTolds`).
import fs from "node:fs";
import path from "node:path";

/** The text with comments and the insides of strings blanked, same length and lines. */
export function blanked(text) {
  let out = "", i = 0;
  const keep = (n) => { out += text.slice(i, i + n); i += n; };
  const blank = (n) => { out += text.slice(i, i + n).replace(/[^\n]/g, " "); i += n; };
  const string = () => {
    const quote = text.startsWith('"""', i) ? '"""' : '"';
    keep(quote.length);
    while (i < text.length && !text.startsWith(quote, i)) {
      if (text.startsWith("\\(", i)) { // an interpolation is code
        blank(2);
        for (let depth = 1; i < text.length; ) {
          if (text[i] === '"') { string(); continue; }
          if (text[i] === "(") depth++;
          if (text[i] === ")" && !--depth) { blank(1); break; }
          keep(1);
        }
      } else blank(text[i] === "\\" ? 2 : 1);
    }
    keep(quote.length);
  };
  while (i < text.length) {
    if (text.startsWith("//", i)) { const e = text.indexOf("\n", i); blank((e < 0 ? text.length : e) - i); }
    else if (text.startsWith("/*", i)) { const e = text.indexOf("*/", i); blank((e < 0 ? text.length : e + 2) - i); }
    else if (text[i] === '"') string();
    else keep(1);
  }
  return out;
}
const closing = (t, open) => { const [a, b] = t[open] === "{" ? "{}" : "()"; for (let i = open, d = 0; i < t.length; i++) { if (t[i] === a) d++; else if (t[i] === b && !--d) return i; } return t.length; };

const VERBS = "(?:send|post|put|patch|delete|upload\\w*)\\s*\\(";
/** Where the client itself is written: there its own functions are called without its name. */
const clientBodies = (t) => [...t.matchAll(/\b(?:extension|class|struct|actor)\s+APIClient\b[^{]*\{/g)].map((m) => [m.index, closing(t, m.index + m[0].length - 1)]);
/** The expression behind a `try? await`, to the end of its last call. */
function expression(t, from) {
  let i = from;
  while (i < t.length) {
    if (t[i] === "(" || (t[i] === "{" && /\)\s*$/.test(t.slice(from, i)))) i = closing(t, i) + 1;
    else if (/[\w.?!\s\]\[]/.test(t[i]) && !(t[i] === "\n" && !/^\s*\./.test(t.slice(i)))) i++;
    else break;
  }
  return t.slice(from, i);
}

export function swiftSources(root) {
  const out = {};
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".swift")) out[path.relative(root, p)] = fs.readFileSync(p, "utf8"); } };
  walk(root);
  return out;
}

/** `sources`: { "Folder/File.swift": text } → [{ at: "Folder/File.swift:function", line, why }] */
export function silentSwiftWrites(sources) {
  const files = Object.entries(sources).map(([file, text]) => {
    const t = blanked(text), functions = [];
    for (const m of t.matchAll(/\bfunc\s+(\w+)\s*(?:<[^>{]*>)?\s*\(/g)) {
      const close = closing(t, m.index + m[0].length - 1);
      const signature = /^[^{}]*\{/.exec(t.slice(close + 1));
      if (!signature) continue;
      const open = close + signature[0].length;
      functions.push({ name: m[1], from: m.index, open, to: closing(t, open), throws: /\bthrows\b/.test(signature[0]) });
    }
    const names = ["client", ...[...t.matchAll(/\blet\s+(\w+)\s*=\s*(?:self\.)?(?:\w+\.)?client\b(?!\s*[.?(\w])/g)].map((m) => m[1])];
    const direct = new RegExp(`\\b(?:${[...new Set(names)].join("|")})\\??\\.${VERBS}`), own = new RegExp(`(?:^|[^\\w.]|\\bself\\.)${VERBS}`), bodies = clientBodies(t);
    return { file, t, functions, sends: (s, at) => direct.test(s) || (bodies.some(([a, b]) => a <= at && at < b) && own.test(s)) };
  });
  // Which names send something: from the ones that call the client outwards. A name counts only if EVERY throwing function of it sends.
  const writers = new Set();
  const all = files.flatMap(({ t, functions, sends }) => functions.filter((f) => f.throws).map((f) => ({ name: f.name, body: t.slice(f.open, f.to), direct: sends(t.slice(f.open, f.to), f.open) })));
  const named = (s) => [...s.matchAll(/\b(\w+)\s*(?=\()/g)].some((m) => writers.has(m[1]));
  for (let before = -1; before !== writers.size; ) {
    before = writers.size;
    for (const { name } of all) if (!writers.has(name) && !/^(send|post|put|patch|delete)$/.test(name) && all.every((f) => f.name !== name || f.direct || named(f.body))) writers.add(name);
  }
  const found = [];
  for (const { file, t, functions, sends: direct } of files) {
    const sends = (s, at) => direct(s, at) || named(s);
    const add = (at, why) => {
      const f = functions.filter((x) => x.from <= at && at < x.to).at(-1);
      found.push({ at: `${file}:${f?.name ?? "-"}`, line: t.slice(0, at).split("\n").length, why });
    };
    for (const m of t.matchAll(/\btry\?\s*await\s+/g)) if (sends(expression(t, m.index + m[0].length), m.index)) add(m.index, "try?");
    for (const m of t.matchAll(/\basync\s+let\s+(\w+)[^=\n]*=\s*/g)) {
      const f = functions.filter((x) => x.from <= m.index && m.index < x.to).at(-1), rest = t.slice(m.index, f?.to);
      if (sends(expression(t, m.index + m[0].length), m.index) && new RegExp(`\\btry\\?\\s*await\\s+${m[1]}\\b`).test(rest)) add(m.index, "try?");
    }
    for (const m of t.matchAll(/\bdo\s*\{/g)) {
      const open = m.index + m[0].length - 1;
      let end = closing(t, open), last = null;
      for (let c; (c = /^\s*catch\b([^{]*)\{/.exec(t.slice(end + 1))); ) { const from = end + c[0].length; end = closing(t, from); last = { head: c[1], body: t.slice(from, end), at: from }; }
      const name = last?.head.trim() ? /^let\s+(\w+)$/.exec(last.head.trim())?.[1] : "error";
      if (!name || !sends(t.slice(open, closing(t, open)), open)) continue;
      const body = last.body.replace(/\b(?:print|debugPrint|NSLog|os_log|logger\.\w+)\s*\([^\n]*/g, "").replace(/\bif\s+\w+\s+is\s+CancellationError\s*\{\s*return\s*\}/g, "");
      // Heard: the error read or thrown on, a sentence, a switch of its own for the failure.
      if (!new RegExp(`\\b(?:${name}|throw|L\\s*\\(|say\\s*\\()`).test(body) && !/=\s*"[^"\n]+"|\b\w*(?:fail|err|bad|broken)\w*\s*=\s*true\b/i.test(body)) add(last.at, "its catch reads nothing");
    }
    for (const m of t.matchAll(/(^|[^\w.])Task(?:\.detached)?\s*(?:\([^)]*\)\s*)?\{/g)) {
      const open = m.index + m[0].length - 1, body = t.slice(open, closing(t, open));
      const line = t.slice(t.lastIndexOf("\n", m.index + m[1].length - 1) + 1, m.index + m[1].length);
      if (/\breturn\s*$/.test(line)) continue; // whoever gets the task asks for its result
      const held = /(\w+)(?:\s*:[^=\n]*)?\s*=\s*$/.exec(line)?.[1];
      if (held && new RegExp(`\\b${held}[?!]?\\.(?:value|result)\\b`).test(t)) continue;
      // Only what stands in the task itself: a `do` has its catch, a closure handed to a function (`told.send { … }`) is that one's concern.
      let rest = "";
      for (let k = 1; k < body.length; k++) {
        if (body[k] !== "{") { rest += body[k]; continue; }
        const before = /[^\n;{}]*$/.exec(body.slice(0, k))[0];
        if (/[(,]\s*$/.test(before) || !/\b(if|else|for|while|guard|switch|repeat)\b/.test(before)) k = closing(body, k);
      }
      for (const call of rest.matchAll(/\btry\s+await\s+/g)) if (sends(expression(rest, call.index + call[0].length), open)) { add(open, "nobody asks for the task's error"); break; }
    }
  }
  return found;
}

/** Every `let x = Told()` that no page shows: a reason said to nobody. → ["Folder/File.swift:Type.x"] */
export function untoldTolds(sources) {
  const files = Object.entries(sources).map(([file, text]) => [file, blanked(text)]);
  const shows = (t, name) => new RegExp(`(?:\\bToldLine\\s*\\(told:|\\.toldAbove\\s*\\()\\s*${name}\\s*[,)]`).test(t);
  return files.flatMap(([file, t]) => [...t.matchAll(/\b(?:let|var)\s+(\w+)(?:\s*:\s*Told)?\s*=\s*Told\(\)/g)].flatMap((m) => {
    const types = [...t.slice(0, m.index).matchAll(/\b(class|struct)\s+(\w+)[^{\n]*\{/g)];
    const type = types.filter((x) => closing(t, x.index + x[0].length - 1) > m.index).at(-1);
    if (!type) return [];
    // A page shows its own; the one of a model is shown by some page that holds such a model.
    const heard = type[1] === "struct"
      ? shows(t.slice(type.index, closing(t, type.index + type[0].length - 1)), m[1])
      : files.some(([, x]) => new RegExp(`[:=]\\s*${type[2]}\\b`).test(x) && shows(x, `[\\w.?!]+\\.${m[1]}`));
    return heard ? [] : [`${file}:${type[2]}.${m[1]}`];
  }));
}
