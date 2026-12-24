// The message of an agent to this chat (agent communication) — the THIRD kind under the role `user`
// (beside the user message and the completion notice, lib/completionNotice.ts).
//
// The server stores a message with cause "message" under the role `user`, because for the recipient
// it is exactly that: the input of a turn. For the human it is a card "Message from <from>" (with
// `kind="outer_loop"`: "Outer loop <from>") — no user bubble, and it does not close a question (nobody
// wrote anything). It is built in ONE place on the server (server/backend/electron/server/runs/message-marker.js,
// `buildMessage`), in this form:
//
//   <cbase-message from="<display name>" kind="agent|outer_loop|report" address="<chat:<id>|graph:<startId>|…>">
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
//   5. Unescaping: `&lt;` `&gt;` `&quot;` first, `&amp;` last (otherwise `&amp;lt;` would become a `<`).
//
// A leaf module without imports (reducer.test.mjs compiles chatBubbles.ts with its relative imports without tsconfig).

export const MESSAGE_MARKER = "<cbase-message";
const END = "</cbase-message>";
/** The kind of a delivered report: what child chats reported to their parent. */
export const REPORT_KIND = "report";

export interface InboundAgentMessage {
  /** Display name of the sender (chat title, agent name …) — data, not translated. */
  from: string;
  /** `agent` | `outer_loop` | `report` — an unknown value stays as it came (the card then calls it "Message from …"). */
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
    // `- "<title>" (chat:<id>) — <state>: <text>`: the address in its brackets first, a title or a text may name another one.
    const at = /\s*\(chat:([A-Za-z0-9_-]+)\)/.exec(line) ?? /\s*\bchat:([A-Za-z0-9_-]+)/.exec(line);
    const last = lines.at(-1);
    if (at) {
      const title = line.slice(0, at.index).replace(/^\s*[-*]\s+/, "").trimStart(), rest = line.slice(at.index + at[0].length).trimEnd();
      const word = /^(\s*—\s*)([a-z_]+)(?=:)/.exec(rest);
      const text = word ? rest.slice(word[0].length) : rest;
      lines.push({ chatId: at[1], before: `${title}${word?.[1] ?? ""}`, state: word?.[2] ?? "", text: title || text.trim() ? text : at[1] });
    }
    else if (last && last.chatId === null) last.text += `\n${line}`;
    else if (line.trim()) lines.push({ chatId: null, before: "", state: "", text: line });
  }
  return lines.some((l) => l.chatId) ? lines : null;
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
