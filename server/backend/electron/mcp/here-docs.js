// The here-documents of a shell command, for the rule against detached shells (detach-rule.js): their text is DATA ("a & b" in a
// file, a commit message, a Python program) unless a shell runs it. Read are only the parts of the grammar that decide where a
// here-document begins, where it ends and which command takes it: quotes, comments, `$(…)`, backticks, `<(…)`, `(…)`, arithmetic,
// pipelines. A leaf without imports.
//
// The command word of a command is its first word behind assignments, redirections and shell keywords; a command word that is a
// variable counts as a shell. A here-document counts as RUN when
//   - its text flows into a shell: one in its pipeline, in a command around it, or in the group, block or function that takes it;
//   - or the text lands under a name (a file, a variable; followed through `mv`, `cp`, `F=…` and other commands) and the rest of the
//     command runs that name: as command word, as input or argument of a shell, or — a shell script — as argument of any command
//     that is not known to only read it (READS, MOVES);
//   - or the rest runs a shell nobody can say of what it runs: its argument is a variable or a pattern, its input comes from a pipe.
// The last two not for a program in another language, by its `#!` line or the ending of its file (`x.ps1`, `x.py`).
// In a text with an unquoted delimiter the shell also runs every `$(…)` and backtick, in arithmetic too. Whatever is unclear stays
// part of the command (no closing line found), so it is judged as strictly as the command itself — and so is a command above the
// caps (DEPTH_MAX, DOCS_MAX, LENGTH_MAX). What is not seen stands in the header of detach-rule.js.

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish", "su", "ssh", "eval", "source", "parallel", "$SHELL", "$BASH"]);
const SHELLS_AS_COMMAND_WORD = new Set([".", "at", "batch"]);
const KEYWORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "{", "!", "time"]);
const BLOCK_ENDS = new Set(["}", "done", "fi", "esac"]);
const READS = new Set(["git", "cat", "ls", "chmod", "echo", "printf", "grep", "rm", "test", "["]); // they run none of their arguments
const MOVES = new Set(["cp", "mv"]);
const DEPTH_MAX = 50;
const DOCS_MAX = 100;
const LENGTH_MAX = 1_000_000;
const OTHER_LANGUAGE = /\.(ps1|psm1|bat|cmd|py|[mc]?js|ts|rb|pl|php|sql)$/i; // in PowerShell `&` calls a program
class TooMuch extends Error {}
const SUBSTITUTED = "$()"; // stands in a word for the output of a `$(…)`

/** The end of the arithmetic `((…))` whose first parenthesis stands at `at` — 0 if it is none (`((a) | (b))` is a group). */
function endOfArithmetic(s, at) {
  if (!s.startsWith("((", at)) return 0;
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (s[i] === "(") { if (++depth > DEPTH_MAX) throw new TooMuch(); }
    else if (s[i] === ")" && --depth === 1) return s[i + 1] === ")" ? i + 2 : 0;
  }
  return 0;
}

/**
 * Read shell commands from `from` up to the closing character `end` (")" or "`"; "" = the whole text).
 * → `{ docs, pipelines, functions, at }`: `docs` = `{ pipeline, quoted, channel, from, to, body }` in order (`from`–`to` includes the closing
 * line; `channel`: it stands on a numbered one, `exec 3<<EOF`),
 * `pipelines` = `{ segments, parent }` with `segments` = `{ words, inputs, outputs }[]` (the targets of redirections apart),
 * `functions` = the command defines a function, `at` = the place behind the closing character.
 */
function readCommands(s, from = 0, end = "") {
  const docs = [];
  const pipelines = [];
  let functions = false;
  let depth = 0;
  let begun = 0;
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
          docs.push({ pipeline: doc.pipeline, quoted: doc.quoted, channel: doc.channel, from: i, to, body: s.slice(i, line) });
          i = to;
          break;
        }
        line = lineEnd + 1;
      }
    }
    open = [];
  }

  function delimiter(pipeline, channel) {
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
    if (!word && !quoted) return;
    if (++begun > DOCS_MAX) throw new TooMuch();
    open.push({ pipeline, delimiter: word, quoted, tabs, channel });
  }

  // `$((…))`, `$(…)` and backticks — in a command as between double quotes. True if one stood here.
  function substitution(pipeline) {
    const arithmetic = s[i] === "$" ? endOfArithmetic(s, i + 1) : 0;
    if (arithmetic) { i += 3; inArithmetic(arithmetic, pipeline); }
    else if (s.startsWith("$(", i)) { i += 2; commands(")", pipeline); }
    else if (s[i] === "`") { i++; commands("`", pipeline); }
    else return false;
    return true;
  }

  // Arithmetic up to `to`: a number, but the shell runs every `$(…)` in it.
  function inArithmetic(to, pipeline) {
    while (i < to) if (!substitution(pipeline)) i++;
  }

  function doubleQuotes(pipeline) {
    let text = "";
    i++;
    while (i < s.length && s[i] !== '"') {
      if (s[i] === "\\") { text += s[i + 1] ?? ""; i += 2; continue; }
      if (substitution(pipeline)) { text += SUBSTITUTED; continue; }
      text += s[i++];
    }
    i++;
    return text;
  }

  function commands(close, parent) {
    if (++depth > DEPTH_MAX) throw new TooMuch();
    let pipeline;
    let word = null;
    let kind = "words"; // where the next word belongs: behind `<` and `>` it is a target
    const segment = () => ({ words: [], inputs: [], outputs: [] });
    const begin = () => { pipeline = { segments: [segment()], parent }; pipelines.push(pipeline); };
    const add = (text) => { word = (word ?? "") + text; };
    const wordEnds = () => { if (word !== null) { pipeline.segments.at(-1)[kind].push(word); kind = "words"; } word = null; };
    const commandEnds = () => { wordEnds(); kind = "words"; begin(); };
    begin();
    while (i < s.length) {
      const c = s[i];
      if (close && c === close) { wordEnds(); i++; depth--; return; }
      if (c === "\\") { if (s[i + 1] !== "\n") add(s[i + 1] ?? ""); i += 2; }
      else if (c === "'") {
        const to = s.indexOf("'", i + 1);
        add(s.slice(i + 1, to < 0 ? s.length : to));
        i = to < 0 ? s.length : to + 1;
      }
      else if (c === '"') add(doubleQuotes(pipeline));
      else if (substitution(pipeline)) add(SUBSTITUTED);
      else if (c === "#" && word === null) { while (i < s.length && s[i] !== "\n") i++; }
      else if (c === "\n") { commandEnds(); i++; bodies(); }
      else if (/\s/.test(c)) { wordEnds(); i++; }
      else if (c === "(") {
        const arithmetic = word === null ? endOfArithmetic(s, i) : 0;
        wordEnds();
        if (arithmetic) { i += 2; inArithmetic(arithmetic, pipeline); }
        else {
          if (pipeline.segments.at(-1).words.length && /^\(\s*\)/.test(s.slice(i, i + 20))) functions = true;
          i++;
          commands(")", pipeline);
        }
      }
      else if (c === "<" || c === ">") {
        const channel = /^\d+$/.test(word ?? ""); // `2>log`: the number belongs to the redirection
        if (channel) word = null;
        wordEnds();
        if (s[i + 1] === "(") { i += 2; commands(")", pipeline); }
        else if (s.startsWith("<<", i) && s[i + 2] !== "<") delimiter(pipeline, channel);
        else {
          kind = c === "<" ? "inputs" : "outputs";
          i += s.startsWith("<<<", i) ? 3 : /[<>&|]/.test(s[i + 1] || "") ? 2 : 1;
        }
      }
      else if (c === "|" && s[i + 1] !== "|") { wordEnds(); kind = "words"; pipeline.segments.push(segment()); i += s[i + 1] === "&" ? 2 : 1; }
      else if (c === "&" && s[i + 1] === ">") { wordEnds(); kind = "outputs"; i += s[i + 2] === ">" ? 3 : 2; }
      else if (c === ";" || c === "&" || c === "|" || c === ")") { commandEnds(); i++; }
      else { add(c); i++; }
    }
    wordEnds();
    depth--;
  }

  commands(end, null);
  return { docs, pipelines, functions, at: i };
}

// `${F}`, `${SHELL:-/bin/sh}` → `$F`, `$SHELL`; then the last part of a path.
const baseName = (word) => word.replace(/\$\{(\w+)[^}]*\}/g, "$$$1").split("/").pop();
const isAssignment = (word) => /^\w+\+?=/.test(word);
const commandWord = ({ words }) => baseName(words.find((w) => !isAssignment(w) && !KEYWORDS.has(w)) ?? "");
const argumentsOf = ({ words }) => words.slice(words.findIndex((w) => !isAssignment(w) && !KEYWORDS.has(w)) + 1);
const isUnclear = (word) => /[$*?[{]/.test(baseName(word));
const chainOf = (pipeline) => { const out = []; for (let p = pipeline; p; p = p.parent) out.push(p); return out; };
const endsBlock = (p) => BLOCK_ENDS.has(p.segments[0].words[0]);
/** The names in a word: `./x.sh` → x.sh, `$F` → F, `F=x.sh` → F and x.sh, a quoted command → each of its words. */
const namesIn = (word) => word.split(/[\s;&|()<>`'"=]+/).map((w) => baseName(w).replace(/^\$/, "")).filter((w) => w && w !== "." && !w.startsWith("-"));

const isShell = (segment) => {
  const command = commandWord(segment);
  return !READS.has(command) && (command.startsWith("$") || SHELLS_AS_COMMAND_WORD.has(command) || segment.words.some((w) => SHELLS.has(baseName(w))));
};
const onlyReads = (segment) => READS.has(commandWord(segment)) && !segment.words.some(isAssignment) && !segment.outputs.some((w) => namesIn(w).some((n) => n !== "null" && !/^\d+$/.test(n)));

/** What isRun asks about the commands around the here-documents, worked out once. */
function overview({ pipelines, functions }) {
  const withShell = new Set(pipelines.filter((p) => p.segments.some(isShell)));
  const shellBelow = new Set(); // the pipelines with a shell in themselves or in a group or substitution in them
  for (const p of withShell) for (let q = p; q && !shellBelow.has(q); q = q.parent) shellBelow.add(q);
  // The names a command gives on from one to the other (`mv a b`, `F=a`, `cat a > b`).
  const givesOn = new Map();
  for (const p of pipelines) {
    if (p.segments.every(onlyReads)) continue;
    const names = [...new Set(p.segments.flatMap(namesOf))];
    for (const n of names) givesOn.set(n, [...(givesOn.get(n) || []), names]);
  }
  return { pipelines, withShell, shellBelow, givesOn, functions, blocks: pipelines.filter(endsBlock) };
}
const namesOf = (segment) => [...segment.words.filter(isAssignment), ...argumentsOf(segment), ...segment.inputs, ...segment.outputs]
  .filter((w) => !/\s/.test(w)).flatMap(namesIn);

/** Does a shell run the text of this here-document? */
function isRun(doc, { pipelines, withShell, shellBelow, givesOn, functions, blocks }) {
  const flowsIntoShell = (p) => shellBelow.has(p) || chainOf(p).some((q) => withShell.has(q) || (q.segments.length > 1 && shellBelow.has(q)));
  const chain = chainOf(doc.pipeline);
  if (flowsIntoShell(doc.pipeline) || blocks.some(flowsIntoShell)) return true;
  if ((functions || doc.channel || chain.some(endsBlock)) && withShell.size) return true;
  if (chain.every((p) => p.segments.every(onlyReads)) && !blocks.length) return false; // a commit message: it lands nowhere

  const own = new Set([...chain, ...blocks]);
  const segments = [...own].flatMap((p) => p.segments);
  if (withShell.size && segments.some((g) => g.outputs.some((w) => isUnclear(w) && !/^\$\w+$/.test(baseName(w))))) return true;
  const names = new Set(segments.flatMap(namesOf));
  for (const n of names) for (const others of givesOn.get(n) || []) for (const o of others) names.add(o);

  const interpreter = /^#!.*/.exec(doc.body)?.[0] ?? "";
  const files = doc.pipeline.segments.flatMap((g) => g.outputs).filter((w) => !/^\d$|\/dev\/null$/.test(w));
  // A program in another language, whoever starts it.
  if (interpreter ? !/sh\b/.test(interpreter) : files.length && files.every((w) => OTHER_LANGUAGE.test(w))) return false;
  const isNamed = (word) => namesIn(word).some((n) => names.has(n));
  const rest = pipelines.filter((p) => !own.has(p));
  const executable = /sh\b/.test(interpreter) || rest.some((p) => p.segments.some((g) => commandWord(g) === "chmod" && argumentsOf(g).some(isNamed)));
  const isScript = (word) => isNamed(word) && (executable || /sh$/.test(namesIn(word).at(-1)));
  return rest.some((p) => {
    if (p.segments.some((g) => isNamed(commandWord(g)))) return true;
    if (flowsIntoShell(p)) {
      if (p.segments.some((g, k) => (k > 0 && isShell(g)) || [...argumentsOf(g), ...g.inputs].some((w) => isUnclear(w) || isNamed(w)))) return true;
    }
    return p.segments.some((g) => !READS.has(commandWord(g)) && !MOVES.has(commandWord(g)) && argumentsOf(g).some(isScript));
  });
}

/** The commands in a text with an unquoted delimiter: every `$(…)` and every backtick. */
function substitutionsIn(body) {
  const out = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\") { i++; continue; }
    const arithmetic = body[i] === "$" ? endOfArithmetic(body, i + 1) : 0;
    if (arithmetic) { i += 2; continue; } // a number — but a `$(…)` in it is run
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
 * The parts may carry here-documents of their own. Above the caps the whole command, unread: then every text counts as run. Pure.
 */
export function runParts(command) {
  const s = String(command ?? "");
  if (!s.includes("<<") || s.length > LENGTH_MAX) return [s];
  try { return readParts(s); } catch (e) {
    if (e instanceof TooMuch) return [s];
    throw e;
  }
}

function readParts(s) {
  const read = readCommands(s);
  const around = overview(read);
  let own = "";
  let at = 0;
  const parts = [];
  for (const doc of read.docs) {
    own += s.slice(at, doc.from);
    at = doc.to;
    if (isRun(doc, around)) parts.push(doc.body);
    if (!doc.quoted) parts.push(...substitutionsIn(doc.body));
  }
  return [own + s.slice(at), ...parts];
}
