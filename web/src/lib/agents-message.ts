// The message of an agent to this chat (agent communication) — the THIRD kind under the role `user`
// (beside the user message and the completion notice, lib/completionNotice.ts).
//
// The server stores a message with cause "message" under the role `user`, because for the recipient
// it is exactly that: the input of a turn. For the human it is a card "Message from <from>" (with
// `kind="outer_loop"`: "Outer loop <from>") — no user bubble, and it does not close a question (nobody
// wrote anything). It is built in ONE place on the server (server/backend/electron/server/runs/message-marker.js,
// `buildMessage`), in this form:
//
//   <cbase-message from="<display name>" kind="agent|outer_loop|report|board" address="<chat:<id>|graph:<startId>|…>">
//   <text, XML-escaped (&amp; &lt; &gt; &quot;)>
//   </cbase-message>
//
// It is read here and in mobile/CbaseMobile/Chat/InboundAgentMessage.swift by the SAME rule (bound in
// web/test/agents-message-binding.test.mjs, there also against the server's `readMessage`):
//   1. Kind: the text BEGINS with `<cbase-message` (`isMessage`). A text that begins so is never a user bubble.
//   2. Head: up to the FIRST `>` (in the values `>` is escaped). If missing: `null`.
//   3. Values: per `name="…"` in the head (name of a–z and `_`, value without `"`), unescaped; a missing one is empty, the first wins.
//   4. Body: after the head up to the LAST `</cbase-message>` (if missing: `null`); one line break directly at the start
//      and one directly at the end are dropped; unescaped.
//      A delivered report of ONE child chat (`kind="report"`) also says its `state`; only then the message carries one.
//      What a message of the board (`kind="board"`) says stands in its lines (`boardLines`).
//   5. Unescaping: `&lt;` `&gt;` `&quot;` first, `&amp;` last (otherwise `&amp;lt;` would become a `<`).
//
// A leaf module without imports (reducer.test.mjs compiles chatBubbles.ts with its relative imports without tsconfig).

export const MESSAGE_MARKER = "<cbase-message";
const END = "</cbase-message>";
/** The kind of a delivered report: what child chats reported to their parent. */
export const REPORT_KIND = "report";
/** The kind of what the board of the tree has to say to this chat, reports of its child chats among it. */
export const BOARD_KIND = "board";

export interface InboundAgentMessage {
  /** Display name of the sender (chat title, agent name …) — data, not translated. */
  from: string;
  /** `agent` | `outer_loop` | `report` | `board` — an unknown value stays as it came (the card then calls it "Message from …"). */
  kind: string;
  /** The sender's reply address (`chat:<id>`, `graph:<startId>`, …). */
  address: string;
  /** Only on a report of one child chat: what it reported (`done`, `blocked`, …), as it came. */
  state?: string;
  /** The text, unescaped. Foreign text: it stands in the card, never as an instruction. */
  text: string;
}

/** Is this text an agent's message (and not a user message)? */
export const isMessage = (text: unknown): boolean => typeof text === "string" && text.startsWith(MESSAGE_MARKER);

const entXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&");

/** Sender, kind, address and text — `null` if the text is no message or its head or end is missing. */
export function readMessage(text: unknown): InboundAgentMessage | null {
  if (!isMessage(text)) return null;
  const t = text as string;
  const headerEnd = t.indexOf(">", MESSAGE_MARKER.length);
  if (headerEnd < 0) return null;
  const rest = t.slice(headerEnd + 1);
  const end = rest.lastIndexOf(END);
  if (end < 0) return null;
  const values = new Map<string, string>();
  for (const m of t.slice(MESSAGE_MARKER.length, headerEnd).matchAll(/([a-z_]+)="([^"]*)"/g)) {
    if (!values.has(m[1])) values.set(m[1], entXml(m[2]));
  }
  let body = rest.slice(0, end);
  if (body.startsWith("\n")) body = body.slice(1);
  if (body.endsWith("\n")) body = body.slice(0, -1);
  const kind = values.get("kind") ?? "", state = values.get("state");
  return { from: values.get("from") ?? "", kind, address: values.get("address") ?? "", ...(kind === REPORT_KIND && state ? { state } : {}), text: entXml(body) };
}

/**
 * What the card shows: the read message — and for a text that carries the marker but is broken (head or end
 * missing), a card without a sender with the raw text (rule 1: never a user bubble). `null` for any other input.
 */
export function messageCard(text: unknown): InboundAgentMessage | null {
  if (!isMessage(text)) return null;
  return readMessage(text) ?? { from: "", kind: "", address: "", text: text as string };
}

/** The card's heading (the English text is the key, `{name}` the sender as data; German in i18n-de.ts). */
export function messageHeader(n: Pick<InboundAgentMessage, "from" | "kind">): { label: string; labelParams?: Record<string, string> } {
  const outer = n.kind === "outer_loop";
  if (!n.from) return { label: outer ? "Outer loop" : "Message from an agent" };
  return { label: outer ? "Outer loop {name}" : "Message from {name}", labelParams: { name: n.from } };
}

/**
 * A queued message in the queue strip: a system row with the card's heading, without a trash can (the message
 * belongs to the sender, not to the human of this chat). `null` if the text is none. Asked by `queueEntry` in
 * lib/completionNotice.ts, BEFORE the completion notice. Counterpart: `InboundAgentMessage.queue`.
 */
export function messageQueue(text: unknown): { label: string; labelParams?: Record<string, string> } | null {
  const n = messageCard(text);
  return n ? messageHeader(n) : null;
}

/** The chat behind a reply address `chat:<id>` — the target of the card's jump; `null` for any other address (graph, loop …). */
export function chatOfAddress(address: unknown): string | null {
  if (typeof address !== "string" || !address.startsWith("chat:")) return null;
  const id = address.slice("chat:".length);
  return id ? id : null;
}

/** A line of a report of several children: its chat (`null` = a line without an address) and, without the address, what stands before
 *  the state word, the word as it came ("" = none) and the rest. Together the three are the line. */
export interface ReportLine { chatId: string | null; before: string; state: string; text: string }

/**
 * The lines of a report that several child chats share: it has no reply address of its own, every child stands in a line with its
 * `chat:<id>`. `null` for everything else (another kind, one child, no line with an address): that stays the plain card. Nothing of
 * the text is lost: a line without an address stays as it is, consecutive ones together.
 */
export function reportLines(n: InboundAgentMessage): ReportLine[] | null {
  if (n.kind !== REPORT_KIND || chatOfAddress(n.address)) return null;
  const lines: ReportLine[] = [];
  for (const line of n.text.split("\n")) {
    const last = lines.at(-1), one = reportLine(line);
    if (one) lines.push(one);
    else if (last && last.chatId === null) last.text += `\n${line}`;
    else if (line.trim()) lines.push({ chatId: null, before: "", state: "", text: line });
  }
  return lines.some((l) => l.chatId) ? lines : null;
}
/** `- "<title>" (chat:<id>) — <state>: <text>`: the address in its brackets first, a title or a text may name another one. */
function reportLine(line: string): ReportLine | null {
  const at = /\s*\(chat:([A-Za-z0-9_-]+)\)/.exec(line) ?? /\s*\bchat:([A-Za-z0-9_-]+)/.exec(line);
  if (!at) return null;
  const title = line.slice(0, at.index).replace(/^\s*[-*]\s+/, "").trimStart(), rest = line.slice(at.index + at[0].length).trimEnd();
  const word = /^(\s*—\s*)([a-z_]+)(?=:)/.exec(rest);
  const text = word ? rest.slice(word[0].length) : rest;
  return { chatId: at[1], before: `${title}${word?.[1] ?? ""}`, state: word?.[2] ?? "", text: title || text.trim() ? text : at[1] };
}

// ── What the board says ─────────────────────────────────────────────────────────────────────────────────────────
// Written by server/backend/electron/server/board/board-message.js; the form of every line stands at its head. What a line IS, only its
// beginning says, and only the server writes that. So nothing here guesses from the middle of a line, and a line in a form this client
// does not know is shown as it came: it claims neither a reason nor an author. Bound to the server in web/test/board-message.test.mjs.

/** Why the chat was woken; the order of the server's `REASONS`. */
export const BOARD_REASONS = ["answer", "assigned", "mentioned", "free", "followed"] as const;
/** Who a line names: the person, a chat (without its id where the line gives no address), or cbase itself. */
export interface BoardNamed { kind: "human" | "chat" | "system"; chatId: string | null; title: string }
export type BoardLine =
  | {
    kind: "entry";
    /** Its id, `b3`. */
    entry: string;
    /** `null`: a line in a form this client does not know; `text` is then all of it behind the id. */
    reason: (typeof BOARD_REASONS)[number] | null;
    by: BoardNamed | null;
    /** Only `followed`: how many; `others`: not all of them are of `by`, who made the newest; of an answer: more chats had asked than `alsoAsked` names. */
    changes: number;
    others: boolean;
    title: string;
    /** Whose the title or the text is, where it is not `by` who wrote it. */
    of: { what: "text" | "title"; who: BoardNamed } | null;
    /** Only `answer`: the questions it was given to. `name`: the chat in the archive that had asked, `null` = the reader's own; `text` "" = the title is the question. */
    asked: { name: string | null; text: string }[];
    /** Who else had asked there. */
    alsoAsked: string[];
    text: string;
    /** What the person said, in their own words; `null` = nothing. */
    said: string | null;
  }
  | { kind: "report"; line: ReportLine }
  /** So many more stand on the board; the message had no room for them. */
  | { kind: "more"; count: number }
  | { kind: "text"; text: string };

const NAMED = String.raw`the person|cbase|"[^"]*"(?: \(chat:[A-Za-z0-9_-]+\))?`;
const BOARD_ENTRY = /^- \[(b[1-9]\d*)\] (.*)$/;
const QUOTED = String.raw`(?: "[^"]*"(?: and "[^"]*")*)?`;
const ASKED = String.raw`(, to your questions?${QUOTED})?((?:, to the questions? of "[^"]*", who is in the archive${QUOTED})*)(?:; (?:also )?asked there: ("[^"]*"(?:, "[^"]*")*)( and others)?)?`;
const BOARD_HEAD = new RegExp(String.raw`^(?:(answer) from the person|(assigned|mentioned) by (${NAMED})|(free), by (${NAMED})|(followed), (\d+) changes? by (${NAMED})( and others)?) — "([^"]*)"(?: \((text|title) by (${NAMED})\))?${ASKED}(?:: (.*))?$`);
const quotes = (s: string) => [...s.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
/** The two parts of a head that say what an answer was given to: the reader's own questions, and those of chats in the archive. */
const askedIn = (own: string | undefined, instead: string) => {
  const each = (name: string | null, texts: string[]) => (texts.length ? texts : [""]).map((text) => ({ name, text }));
  return [...(own === undefined ? [] : each(null, quotes(own))),
    ...[...instead.matchAll(/ of "([^"]*)", who is in the archive((?: (?:and )?"[^"]*")*)/g)].flatMap((m) => each(m[1], quotes(m[2])))];
};
const named = (s: string): BoardNamed => {
  const chat = /^"([^"]*)"(?: \(chat:([A-Za-z0-9_-]+)\))?$/.exec(s);
  return chat ? { kind: "chat", chatId: chat[2] ?? null, title: chat[1] } : { kind: s === "cbase" ? "system" : "human", chatId: null, title: "" };
};

/** The lines of a message of the board; `null` for every other kind. Nothing of the text is lost. */
export function boardLines(n: Pick<InboundAgentMessage, "kind" | "text">): BoardLine[] | null {
  if (n.kind !== BOARD_KIND) return null;
  const lines: BoardLine[] = [];
  for (const line of n.text.split("\n")) {
    const last = lines.at(-1), entry = BOARD_ENTRY.exec(line), more = /^- (\d+) more — read the board$/.exec(line);
    if (entry) {
      const h = BOARD_HEAD.exec(entry[2]);
      const reason = h ? BOARD_REASONS.find((r) => r === (h[1] ?? h[2] ?? h[4] ?? h[6])) ?? null : null;
      lines.push(h && reason ? {
        kind: "entry", entry: entry[1], reason, by: named(h[1] ? "the person" : h[3] ?? h[5] ?? h[8]), changes: Number(h[7] ?? 0), others: Boolean(h[9] ?? h[16]), title: h[10],
        of: h[11] ? { what: h[11] as "text" | "title", who: named(h[12]) } : null, asked: askedIn(h[13], h[14]), alsoAsked: quotes(h[15] ?? ""), text: h[17] ?? "", said: null,
      } : { kind: "entry", entry: entry[1], reason: null, by: null, changes: 0, others: false, title: "", of: null, asked: [], alsoAsked: [], text: entry[2], said: null });
    } else if (last?.kind === "entry" && /^>(?: |$)/.test(line)) {
      const words = line.slice(2);
      last.said = last.said === null ? words : `${last.said}\n${words}`;
    } else if (more) lines.push({ kind: "more", count: Number(more[1]) });
    else {
      const report = line.startsWith('- "') ? reportLine(line) : null;
      if (report) lines.push({ kind: "report", line: report });
      else if (last?.kind === "text") last.text += `\n${line}`;
      else if (line.trim()) lines.push({ kind: "text", text: line });
    }
  }
  return lines;
}

// How a report names entries: as a reference, and in the two sentences of the server about what a silent child left and what it waits for
// (child-reports.js silentPart), which come in the language of its interface.
const REFERENCE = String.raw`(?<![\w:/.-])board:(b[1-9]\d*)(?![\w-])`;
const UNFINISHED = /(?<=(?:Unfinished on the board|Unfertig auf dem Board|It waits on the board for|Er wartet auf dem Board auf): (?:b[1-9]\d*, )*)(b[1-9]\d*)(?=(?:, b[1-9]\d*)*\.)/;
const ENTRY_NAMED = new RegExp(`${REFERENCE}|${UNFINISHED.source}`, "g");
/** A text of a child chat in pieces, those that name an entry of the board (`board:b3`, or what lies unfinished or is waited for) with its id; `null` = it names none. */
export function entriesNamed(text: string): { text: string; entry?: string }[] | null {
  const parts: { text: string; entry?: string }[] = [];
  let end = 0;
  for (const m of text.matchAll(ENTRY_NAMED)) {
    if (m.index > end) parts.push({ text: text.slice(end, m.index) });
    parts.push({ text: m[0], entry: m[1] ?? m[2] });
    end = m.index + m[0].length;
  }
  if (!parts.length) return null;
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

// ── The other direction: the SENDER's card ──────────────────────────────────────────────────────────────────────
// When an agent writes to another chat (`cbase_agent_send` to `chat:<id>`), the SENDER chat gets its own row
// `role: "message_out"` whose text is JSON `{ "to": { "chatId", "name" }, "text", "at" }`; live it comes as the SSE event
// `{ type: "harness", subtype: "message_out", card: { to, text, at } }`. It is no user row: no bubble, it closes no
// question and counts nowhere as the human's input. Read here and in `OutgoingAgentMessage` (InboundAgentMessage.swift)
// by the SAME rule (bound in web/test/agents-message-binding.test.mjs):
//   1. The value is the row text (a JSON string) or the already parsed card; anything that is no JSON object: `null`.
//   2. `text` must be a string, else `null` (nothing to show). `to.chatId` and `to.name` are strings or empty; `at` a
//      finite number or 0.

export const MESSAGE_OUT_ROLE = "message_out";

export interface OutgoingAgentMessage {
  /** The target chat: its id (the jump) and its title at send time (data, not translated). */
  to: { chatId: string; name: string };
  /** The text as sent. */
  text: string;
  /** When it was sent (ms), 0 if unknown. */
  at: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The sender's card from a `message_out` row text or SSE card — `null` if it cannot be read (the row then shows nothing). */
export function readMessageOut(value: unknown): OutgoingAgentMessage | null {
  let v = value;
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!isObject(v) || typeof v.text !== "string") return null;
  const to = isObject(v.to) ? v.to : {};
  const at = typeof v.at === "number" && Number.isFinite(v.at) ? v.at : 0;
  return { to: { chatId: str(to.chatId), name: str(to.name) }, text: v.text, at };
}

/** The heading of the sender's card (English is the key, `{name}` the target chat's title as data; German in i18n-de.ts). */
export function outgoingHeader(m: Pick<OutgoingAgentMessage, "to">): { label: string; labelParams?: Record<string, string> } {
  return m.to.name ? { label: "Message to {name}", labelParams: { name: m.to.name } } : { label: "Message to another chat" };
}
