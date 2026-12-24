// The here-documents of a shell command, for the rule against detached shells (detach-rule.js): their text is DATA ("a & b" in a
// file, a commit message, a Python program) unless a shell runs it. Read are only the parts of the grammar that decide where a
// here-document begins, where it ends and which command takes it: quotes, comments, `$(…)`, backticks, `<(…)`, `(…)`, arithmetic,
// pipelines. A leaf without imports.
//
// A here-document counts as RUN when
//   - a shell stands in the pipeline that takes it or in a command around that one (`bash <<EOF`, `cat <<EOF | ssh host`,
//     `eval "$(cat <<EOF …)"`) — also around or behind a block (`{ …; } | bash`, `while read c; do eval "$c"; done <<EOF`);
//   - its command names a file that the same shell command runs elsewhere (`cat > x.sh <<EOF … EOF` and then `bash x.sh`, `./x.sh`).
// In a text with an unquoted delimiter the shell also runs every `$(…)` and backtick. Whatever is unclear stays part of the
// command (no closing line found), so it is judged as strictly as the command itself. Not read: a program in another language
// that starts a shell itself (`python3 - <<EOF`, a Makefile).

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish", "su", "ssh", "eval", "source", "parallel", "$SHELL", "${SHELL}"]);
const SHELLS_AS_FIRST_WORD = new Set([".", "at", "batch"]);
const BEFORE_A_COMMAND = new Set(["sudo", "env", "time", "exec", "command", "nice", "timeout", "then", "do", "else", "{", "!"]);
const BLOCK_ENDS = new Set(["}", "done", "fi", "esac"]);
const baseName = (word) => word.split("/").pop();

/** The end of the arithmetic `((…))` whose first parenthesis stands at `at` — 0 if it is none. */
function endOfArithmetic(s, at) {
  if (!s.startsWith("((", at)) return 0;
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return s[i - 1] === ")" ? i + 1 : 0;
  }
  return 0;
}

/**
 * Read shell commands from `from` up to the closing character `end` (")" or "`"; "" = the whole text).
 * → `{ docs, pipelines, at }`: `docs` = `{ pipeline, quoted, from, to, body }` in order (`from`–`to` includes the closing line),
 * `pipelines` = `{ segments: words[][], parent }`, `at` = the place behind the closing character.
 */
function readCommands(s, from = 0, end = "") {
  const docs = [];
  const pipelines = [];
  let open = []; // here-documents whose text begins behind the next line break
  let i = from;

  function bodies() {
    for (const doc of open) {
      for (let line = i; line < s.length;) {
        const lineBreak = s.indexOf("\n", line);
        const lineEnd = lineBreak < 0 ? s.length : lineBreak;
        const text = s.slice(line, lineEnd);
        if ((doc.tabs ? text.replace(/^\t+/, "") : text) === doc.delimiter) {
          const to = Math.min(lineEnd + 1, s.length);
          docs.push({ pipeline: doc.pipeline, quoted: doc.quoted, from: i, to, body: s.slice(i, line) });
          i = to;
          break;
        }
        line = lineEnd + 1;
      }
    }
    open = [];
  }

  function delimiter(pipeline) {
    i += 2;
    const tabs = s[i] === "-";
    if (tabs) i++;
    while (s[i] === " " || s[i] === "\t") i++;
    let word = "";
    let quoted = false;
    while (i < s.length && !/[\s;&|<>()]/.test(s[i])) {
      const c = s[i];
      if (c === "\\") { quoted = true; word += s[i + 1] ?? ""; i += 2; continue; }
      if (c === "'" || c === '"') {
        quoted = true;
        const close = s.indexOf(c, i + 1);
        const to = close < 0 ? s.length : close;
        word += s.slice(i + 1, to);
        i = to + 1;
        continue;
      }
      word += c;
      i++;
    }
    if (word || quoted) open.push({ pipeline, delimiter: word, quoted, tabs });
  }

  // `$((…))`, `$(…)` and backticks — in a command as between double quotes. True if one stood here.
  function substitution(pipeline) {
    const arithmetic = s[i] === "$" ? endOfArithmetic(s, i + 1) : 0;
    if (arithmetic) i = arithmetic;
    else if (s.startsWith("$(", i)) { i += 2; commands(")", pipeline); }
    else if (s[i] === "`") { i++; commands("`", pipeline); }
    else return false;
    return true;
  }

  function doubleQuotes(pipeline) {
    let text = "";
    i++;
    while (i < s.length && s[i] !== '"') {
      if (s[i] === "\\") { text += s[i + 1] ?? ""; i += 2; continue; }
      if (substitution(pipeline)) continue;
      text += s[i++];
    }
    i++;
    return text;
  }

  function commands(close, parent) {
    let pipeline;
    let word = null;
    const begin = () => { pipeline = { segments: [[]], parent }; pipelines.push(pipeline); };
    const add = (text) => { word = (word ?? "") + text; };
    const wordEnds = () => { if (word !== null) pipeline.segments.at(-1).push(word); word = null; };
    const commandEnds = () => { wordEnds(); begin(); };
    begin();
    while (i < s.length) {
      const c = s[i];
      if (close && c === close) { wordEnds(); i++; return; }
      if (c === "\\") { if (s[i + 1] !== "\n") add(s[i + 1] ?? ""); i += 2; }
      else if (c === "'") {
        const to = s.indexOf("'", i + 1);
        add(s.slice(i + 1, to < 0 ? s.length : to));
        i = to < 0 ? s.length : to + 1;
      }
      else if (c === '"') add(doubleQuotes(pipeline));
      else if (substitution(pipeline)) add("");
      else if (c === "#" && word === null) { while (i < s.length && s[i] !== "\n") i++; }
      else if (c === "\n") { commandEnds(); i++; bodies(); }
      else if (/\s/.test(c)) { wordEnds(); i++; }
      else if (c === "(") {
        const arithmetic = word === null ? endOfArithmetic(s, i) : 0;
        wordEnds();
        if (arithmetic) i = arithmetic;
        else { i++; commands(")", pipeline); }
      }
      else if (c === "<" || c === ">") {
        wordEnds();
        if (s[i + 1] === "(") { i += 2; commands(")", pipeline); }
        else if (s.startsWith("<<<", i)) i += 3;
        else if (s.startsWith("<<", i)) delimiter(pipeline);
        else i += /[<>&|]/.test(s[i + 1] || "") ? 2 : 1;
      }
      else if (c === "|" && s[i + 1] !== "|") { wordEnds(); pipeline.segments.push([]); i += s[i + 1] === "&" ? 2 : 1; }
      else if (c === "&" && s[i + 1] === ">") { wordEnds(); i += 2; }
      else if (c === ";" || c === "&" || c === "|" || c === ")") { commandEnds(); i++; }
      else { add(c); i++; }
    }
    wordEnds();
  }

  commands(end, null);
  return { docs, pipelines, at: i };
}

const chainOf = (pipeline) => { const out = []; for (let p = pipeline; p; p = p.parent) out.push(p); return out; };
const isShell = (word, k) => SHELLS.has(baseName(word)) || (k === 0 && SHELLS_AS_FIRST_WORD.has(word));
const hasShell = (p) => p.segments.some((words) => words.some(isShell));
const endsBlock = (p) => BLOCK_ENDS.has(p.segments[0][0]);

/** Does a shell run the text of this here-document? */
function isRun(doc, pipelines) {
  const chain = chainOf(doc.pipeline);
  const blocks = pipelines.filter(endsBlock);
  if (chain.some(hasShell) || blocks.some(hasShell)) return true;
  if (chain.some(endsBlock) && pipelines.some(hasShell)) return true;
  const own = [...new Set([...chain, ...blocks])];
  const files = new Set(own.flatMap((p) => p.segments.flatMap((words) => words.slice(1))).filter((w) => w && !w.startsWith("-")).map(baseName));
  return pipelines.some((p) => !own.includes(p) && p.segments.some((words) => words.some((w, k) => files.has(baseName(w))
    && (k === 0 || words.slice(0, k).some((v, n) => isShell(v, n) || BEFORE_A_COMMAND.has(v))))));
}

/** The commands in a text with an unquoted delimiter: every `$(…)` and every backtick. */
function substitutionsIn(body) {
  const out = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\") { i++; continue; }
    const arithmetic = body[i] === "$" ? endOfArithmetic(body, i + 1) : 0;
    if (arithmetic) { i = arithmetic - 1; continue; }
    const from = body.startsWith("$(", i) ? i + 2 : body[i] === "`" ? i + 1 : 0;
    if (!from) continue;
    const { at } = readCommands(body, from, body[i] === "`" ? "`" : ")");
    out.push(body.slice(from, at));
    i = at - 1;
  }
  return out;
}

/**
 * What of a command is run: `[the command without the texts of its here-documents, …the parts of those texts a shell runs]`.
 * The parts may carry here-documents of their own. Pure.
 */
export function runParts(command) {
  const s = String(command ?? "");
  if (!s.includes("<<")) return [s];
  const { docs, pipelines } = readCommands(s);
  let own = "";
  let at = 0;
  const parts = [];
  for (const doc of docs) {
    own += s.slice(at, doc.from);
    at = doc.to;
    if (isRun(doc, pipelines)) parts.push(doc.body);
    else if (!doc.quoted) parts.push(...substitutionsIn(doc.body));
  }
  return [own + s.slice(at), ...parts];
}
