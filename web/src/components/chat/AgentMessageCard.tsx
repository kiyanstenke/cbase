"use client";

// A message between agents, as a card on the surface — neither a user bubble nor an agent reply. Two directions:
//   - inbound: the third kind under the role `user` (lib/agents-message.ts `messageCard`): header "Message from <from>"
//     (Outer Loop: "Outer loop <from>"), then the text; a reply address `chat:<id>` offers the jump to the sending chat.
//     A delivered report (`kind="report"`): from one child chat the same card with its state as a word in the header; from several
//     one line per child with its state and the jump to its chat. In any other form it is the plain card, an unknown state stays as it came.
//   - outgoing: the sender's own row `message_out` (`readMessageOut`): header "Message to <name>", the text, and the jump
//     to the target chat.
// The text is foreign text; it is shown here as data. The jump goes through `cbase-open-chat`, the path of the bell and the
// graph run card (ChatPane `openTarget`, which also opens an archived chat). Building block of the coding chat (ChatBubbleRow).
import { Markdown } from "@/components/Markdown";
import { ic } from "@/components/CbKit";
import { CARD, CARDS_HEADER } from "@/components/chat/StatusLine";
import { useT } from "@/lib/i18n";
import { reportWord } from "@/lib/chat-report";
import { chatOfAddress, messageHeader, outgoingHeader, reportLines, type InboundAgentMessage, type OutgoingAgentMessage } from "@/lib/agents-message";

const MessageIcon = () => ic(<><path d="M4 5h16v11H8l-4 4z" /><path d="M8 9h8" /><path d="M8 12h5" /></>, 14);
const SentIcon = () => ic(<><path d="M4 12 20 4l-4 16-4-7z" /><path d="m12 13 8-9" /></>, 14);

function OpenChat({ chatId }: { chatId: string }) {
  const t = useT();
  return (
    <button type="button" data-agent-message-open={chatId}
      onClick={() => window.dispatchEvent(new CustomEvent("cbase-open-chat", { detail: chatId }))}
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
  const lines = reportLines(message);
  return (
    <div className={CARD} data-agent-message={message.kind || "agent"}>
      <div className={CARDS_HEADER}>
        <MessageIcon />
        <span className="min-w-0 truncate font-medium text-fg">{t(header.label, header.labelParams)}</span>
        <StateWord state={message.state} />
        {from
          ? <OpenChat chatId={from} />
          : message.address && <span className="ml-auto min-w-0 truncate" title={t("Sender's reply address")}>{message.address}</span>}
      </div>
      {lines ? (
        <ul className="divide-y divide-edge text-[13px] leading-[1.5] text-fg">
          {lines.map((l, i) => (
            <li key={i} data-agent-message-line={l.chatId ?? ""} className="flex items-start gap-3 py-2 first:pt-0 last:pb-0">
              <span className="min-w-0 flex-1 whitespace-pre-line [overflow-wrap:anywhere]">{l.before}<StateWord state={l.state} raw={l.state} />{l.text}</span>
              {l.chatId && <OpenChat chatId={l.chatId} />}
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-[13px] text-fg">
          <Markdown src={message.text} />
        </div>
      )}
    </div>
  );
}
