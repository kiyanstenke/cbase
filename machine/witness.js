// The commands an agent runs in its own shell are no starts of the service: they stand in what Claude Code and Codex print about their work
// (stream-json, `exec --json`), which passes here first. So they are read there, for the log of the machine, before the server sees them.
// OpenRouter needs none of this: each of its commands is a start.
const LONGEST = 4 * 1024 * 1024; // a longer line is an image or a file, no command

/** What one line of the output says was run: [{ id, command }] */
export function commandsIn(line) {
  if (!line.includes('"tool_use"') && !line.includes('"command_execution"')) return [];
  let e;
  try { e = JSON.parse(line); } catch { return []; }
  if (e?.type === "assistant" && Array.isArray(e.message?.content)) {
    return e.message.content.filter((c) => c?.type === "tool_use" && c.name === "Bash" && typeof c.input?.command === "string").map((c) => ({ id: c.id, command: c.input.command }));
  }
  if (/^item\.(started|completed)$/.test(e?.type) && e.item?.type === "command_execution") {
    const { id, command } = e.item;
    return [{ id, command: Array.isArray(command) ? command.join(" ") : String(command) }];
  }
  return [];
}

/** Does this line say that the turn is over? The program ends soon after, and with it the last sight of what it started. */
export function isResult(line) {
  if (!/"(result|turn\.completed|turn\.failed)"/.test(line)) return false;
  try { return ["result", "turn.completed", "turn.failed"].includes(JSON.parse(line)?.type); } catch { return false; }
}

export class Witness {
  #seen = new Set(); #parts = []; #size = 0; #skip = false; #say; #done;
  constructor(say, done = () => {}) { this.#say = say; this.#done = done; }
  /** The next bytes of stdout. */
  bytes(chunk) {
    let from = 0;
    for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) {
      this.#take(chunk.subarray(from, at));
      const line = this.#skip ? "" : Buffer.concat(this.#parts).toString("utf8");
      for (const { id, command } of commandsIn(line)) if (!this.#seen.has(id)) { this.#seen.add(id); this.#say(command); }
      if (isResult(line)) this.#done();
      this.#parts = []; this.#size = 0; this.#skip = false;
      from = at + 1;
    }
    this.#take(chunk.subarray(from));
  }
  #take(part) {
    this.#size += part.length;
    if (this.#size > LONGEST) { this.#skip = true; this.#parts = []; }
    if (!this.#skip && part.length) this.#parts.push(Buffer.from(part));
  }
}
