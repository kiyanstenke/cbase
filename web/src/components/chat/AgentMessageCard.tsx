"use client";

// A message between agents, as a card on the surface — neither a user bubble nor an agent reply. Two directions:
//   - inbound: the third kind under the role `user` (lib/agents-message.ts `messageCard`): header "Message from <from>"
//     (Outer Loop: "Outer loop <from>"), then the text; a reply address `chat:<id>` offers the jump to the sending chat.
//     A delivered report (`kind="report"`): from one child chat the same card with its state as a word in the header; from several
//     one line per child with its state and the jump to its chat. In any other form it is the plain card, an unknown state stays as it came.
//     What the board of the tree has to say (`kind="board"`, `boardLines`): one row per entry with the reason, the title as the way to the
//     entry, and what was said; the words of the person stand behind a line of their own. The header names the chat all of it comes from.
//     Reports among them look as above.
//     An entry a report names (`board:b3`, or as unfinished) opens on the board of the chat the card stands in.
//   - outgoing: the sender's own row `message_out` (`readMessageOut`): header "Message to <name>", the text, and the jump
//     to the target chat.
// The text is foreign text; it is shown here as data. The jump goes through `cbase-open-chat`, the path of the bell and the
// graph run card (ChatPane `openTarget`, which also opens an archived chat). Building block of the coding chat (ChatBubbleRow).
import { useContext, useMemo } from "react";
import { FileTabContext } from "@/components/AssistantBlocks";
import { Markdown, MarkdownReferenceContext, type MarkdownReferences } from "@/components/Markdown";
import { ic } from "@/components/CbKit";
import { BoardIcon } from "@/components/chat/ChatIcons";
import { CARD, CARDS_HEADER } from "@/components/chat/StatusLine";
import { useT } from "@/lib/i18n";
import { plainWords, whoName } from "@/lib/board";
import { reportWord } from "@/lib/chat-report";
import { openBoardTab } from "@/lib/chat-tabs";
import { REPORT_KIND, boardLines, chatOfAddress, entriesNamed, messageHeader, outgoingHeader, reportLines, type BoardLine, type BoardNamed, type ReportLine, type InboundAgentMessage, type OutgoingAgentMessage } from "@/lib/agents-message";

const MessageIcon = () => ic(<><path d="M4 5h16v11H8l-4 4z" /><path d="M8 9h8" /><path d="M8 12h5" /></>, 14);
const SentIcon = () => ic(<><path d="M4 12 20 4l-4 16-4-7z" /><path d="m12 13 8-9" /></>, 14);

const openChat = (chatId: string) => window.dispatchEvent(new CustomEvent("cbase-open-chat", { detail: chatId }));
function OpenChat({ chatId }: { chatId: string }) {
  const t = useT();
  return (
    <button type="button" data-agent-message-open={chatId}
      onClick={() => openChat(chatId)}
      className="ml-auto shrink-0 rounded-md border border-edge px-2 py-0.5 text-[11px] text-dim transition-colors hover:bg-accent/10 hover:text-fg">
      {t("Open chat")}
    </button>
  );
}

/** The state word of a report; `raw`: what stands there for one this client does not know. */
function StateWord({ state, raw = "" }: { state: string | undefined; raw?: string }) {
  const t = useT();
  const known = reportWord(state);
  return known ? <span data-agent-message-state={state} className={`shrink-0 ${known.tone}`}>{t(known.word)}</span> : raw || null;
}

/** Opens an entry on the board of the chat the card stands in, `null` its list; without a chat around the card there is no way. */
function useOpenEntry(): ((entry: string | null) => void) | null {
  const chatKey = useContext(FileTabContext)?.chatKey;
  return useMemo(() => (chatKey ? (entry: string | null) => openBoardTab(chatKey, entry) : null), [chatKey]);
}
const LINK = "text-left text-accent hover:underline";
/** A line of a report: the entries it names open on the board. */
function Named({ text }: { text: string }) {
  const t = useT();
  const open = useOpenEntry(), parts = open && entriesNamed(text);
  if (!open || !parts) return text;
  return parts.map((p, i) => (p.entry ? <button key={i} type="button" title={t("Open on the board")} data-board-jump={p.entry} onClick={() => open(p.entry as string)} className={LINK}>{p.text}</button> : p.text));
}
/** The text of a message; that of a report with the entries it names, everything else as the history shows it. */
function Text({ src, entries }: { src: string; entries: boolean }) {
  const t = useT();
  const around = useContext(MarkdownReferenceContext), open = useOpenEntry();
  const references = useMemo<MarkdownReferences | null>(() => (entries && open ? {
    ...around, image: around?.image ?? (() => null), link: around?.link ?? (() => null),
    path: (s) => entriesNamed(s)?.flatMap(({ text, entry }) => (entry ? [{ text, title: t("Open on the board"), open: () => open(entry) }] : around?.path?.(text) ?? [{ text }])) ?? around?.path?.(s) ?? null,
  } : around), [around, entries, open, t]);
  return <MarkdownReferenceContext.Provider value={references}><Markdown src={src} /></MarkdownReferenceContext.Provider>;
}
const ReportText = ({ line: l }: { line: ReportLine }) => (
  <>
    <span className="min-w-0 flex-1 whitespace-pre-line [overflow-wrap:anywhere]">{l.before}<StateWord state={l.state} raw={l.state} /><Named text={l.text} /></span>
    {l.chatId && <OpenChat chatId={l.chatId} />}
  </>
);

// ── What the board says ──
const person = (w: BoardNamed) => ({ ...w, archived: false, gone: false });
/** A sentence about somebody, their name in it: a chat with an address opens on a click. */
function About({ say, who }: { say: string; who: BoardNamed }) {
  const t = useT();
  const [before, after = ""] = t(say, { name: "\u0000" }).split("\u0000"), name = whoName(person(who), t, "by");
  return <>{before}{who.chatId ? <button type="button" title={t("Open chat")} onClick={() => openChat(who.chatId as string)} className="text-left hover:text-fg hover:underline">{name}</button> : name}{after}</>;
}
function Reason({ line: l }: { line: Extract<BoardLine, { kind: "entry" }> }) {
  const t = useT();
  if (l.reason === "answer") return t("Your answer");
  if (!l.by || !l.reason) return null;
  if (l.reason === "free") return <>{t("Can begin now")} · <About say="by {name}" who={l.by} /></>;
  if (l.reason === "followed") return <>{l.changes === 1 ? t("Followed, 1 change") : t("Followed, {n} changes", { n: l.changes })} · <About say={l.others ? "by {name} and others" : "by {name}"} who={l.by} /></>;
  return <About say={l.reason === "assigned" ? "Assigned by {name}" : "Mentioned by {name}"} who={l.by} />;
}
/** What an answer was given to, where the title does not say it already. */
function Asked({ line: l }: { line: Extract<BoardLine, { kind: "entry" }> }) {
  const t = useT();
  const to = l.asked.flatMap(({ name, text }) => (name === null ? (text ? [t("To the question “{text}”", { text: plainWords(text) })] : [])
    : [text ? t("For {name}, who is in the archive: “{text}”", { name, text: plainWords(text) }) : t("For {name}, who is in the archive", { name })]));
  if (l.alsoAsked.length) to.push(t(l.others ? "Also asked there: {names} and others" : "Also asked there: {names}", { names: l.alsoAsked.join(", ") }));
  return to.map((say, i) => <p key={i} className="text-[12px] leading-relaxed text-dim [overflow-wrap:anywhere]" data-board-asked>{say}</p>);
}
function EntryRow({ line: l }: { line: Extract<BoardLine, { kind: "entry" }> }) {
  const t = useT();
  const open = useOpenEntry();
  const title = l.title || (l.reason ? t("Untitled") : l.entry);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex min-w-0 items-baseline gap-3 text-[12px] text-dim">
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]" data-board-reason={l.reason ?? ""}>
          {l.reason && <Reason line={l} />}{l.of && <> · <About say={l.of.what === "text" ? "text by {name}" : "title by {name}"} who={l.of.who} /></>}
        </span>
        {l.reason && <span className="shrink-0 font-mono text-[11px]">{l.entry}</span>}
      </div>
      {open ? <button type="button" title={t("Open on the board")} data-board-jump={l.entry} onClick={() => open(l.entry)} className="self-start text-left font-medium text-fg [overflow-wrap:anywhere] hover:underline">{title}</button>
        : <span className="font-medium [overflow-wrap:anywhere]">{title}</span>}
      <Asked line={l} />
      {l.text && <p className="text-[12.5px] leading-relaxed text-dim [overflow-wrap:anywhere]">{l.reason ? plainWords(l.text) : l.text}</p>}
      {l.said !== null && <div className="mt-0.5 border-l-2 border-edge pl-3 [overflow-wrap:anywhere]" data-board-said><Markdown src={l.said} /></div>}
    </div>
  );
}
function BoardRow({ line: l }: { line: BoardLine }) {
  const t = useT();
  const open = useOpenEntry();
  if (l.kind === "entry") return <EntryRow line={l} />;
  if (l.kind === "report") return <ReportText line={l.line} />;
  if (l.kind === "text") return <span className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{l.text}</span>;
  const more = t("{n} more on the board", { n: l.count });
  return open ? <button type="button" data-board-jump="" onClick={() => open(null)} className={`${LINK} text-[12.5px]`}>{more}</button> : <span className="text-[12.5px] text-dim">{more}</span>;
}

export function AgentMessageCard({ message, outgoing }: { message?: InboundAgentMessage; outgoing?: OutgoingAgentMessage }) {
  const t = useT();
  if (outgoing) {
    const header = outgoingHeader(outgoing);
    return (
      <div className={CARD} data-agent-message="out">
        <div className={CARDS_HEADER}>
          <SentIcon />
          <span className="min-w-0 truncate font-medium text-fg">{t(header.label, header.labelParams)}</span>
          {outgoing.to.chatId && <OpenChat chatId={outgoing.to.chatId} />}
        </div>
        <div className="text-[13px] text-fg">
          <Markdown src={outgoing.text} />
        </div>
      </div>
    );
  }
  if (!message) return null;
  const header = messageHeader(message);
  const from = chatOfAddress(message.address);
  const board = boardLines(message);
  const lines = board ?? reportLines(message)?.map((line): BoardLine => ({ kind: "report", line }));
  return (
    <div className={CARD} data-agent-message={message.kind || "agent"}>
      <div className={CARDS_HEADER}>
        {board ? <BoardIcon /> : <MessageIcon />}
        <span className="min-w-0 truncate font-medium text-fg">{board ? `${t("From the board")}${from && message.from ? ` · ${message.from}` : ""}` : t(header.label, header.labelParams)}</span>
        <StateWord state={message.state} />
        {from
          ? <OpenChat chatId={from} />
          : message.address && <span className="ml-auto min-w-0 truncate" title={t("Sender's reply address")}>{message.address}</span>}
      </div>
      {lines ? (
        <ul className="divide-y divide-edge text-[13px] leading-[1.5] text-fg">
          {lines.map((l, i) => (
            <li key={i} {...(l.kind === "report" ? { "data-agent-message-line": l.line.chatId ?? "" } : { "data-board-line": l.kind === "entry" ? l.entry : l.kind })} className="flex items-start gap-3 py-2 first:pt-0 last:pb-0">
              <BoardRow line={l} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-[13px] text-fg">
          <Text src={message.text} entries={message.kind === REPORT_KIND} />
        </div>
      )}
    </div>
  );
}
