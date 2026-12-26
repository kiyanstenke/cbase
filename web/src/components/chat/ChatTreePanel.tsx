"use client";

// The section "Child chats" of the right chat bar: the whole tree of the open chat, the same in every chat of it. One row per member,
// indented like the chat list (lib/chat-tree.ts): title, state as one word, below it what it reported last (two lines, the whole text
// and its references behind "Show more"). A click opens the chat, the way of the message card (`cbase-open-chat`). Below the rows the
// role of the OPEN chat, the only thing here a person changes: it stands in that chat's instructions.
//
// The state comes from the bar (chat/chatFamily.ts); a tree that could not be read says so, it is never "no child chats".
import { useLayoutEffect, useRef, useState } from "react";
import { field, ghostSm, Hint, pillSm, Unread } from "@/components/CbKit";
import { patchChat } from "@/components/chat/chatPatch";
import type { ChatFamily } from "@/components/chat/chatFamily";
import { CHAT_ROLE_MAX, type ChatReport, type ChatTreeMember } from "@/lib/api";
import { entriesNamed } from "@/lib/agents-message";
import { memberWord } from "@/lib/chat-report";
import { openBoardTab } from "@/lib/chat-tabs";
import { CHAT_TREE_INDENT, chatTree } from "@/lib/chat-tree";
import { told } from "@/lib/told";

type T = (key: string, params?: Record<string, string | number>) => string;

const Sentence = ({ children }: { children: React.ReactNode }) => (
  <div className="grid min-h-0 flex-1 place-items-center px-7 text-center text-[12px] leading-relaxed text-dim">{children}</div>
);

/** A text of two lines; "Show more" only where something is hidden (measured, not counted: the bar has any width).
 *  `chatId`: the open chat, on whose board an entry among the references (`board:b3`) opens. */
function ReportText({ report, chatId, t }: { report: ChatReport; chatId: string; t: T }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const el = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const p = el.current;
    if (!p || open) return;
    const measure = () => setCut(p.scrollHeight - p.clientHeight > 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(p);
    return () => ro.disconnect();
  }, [open]);
  return (
    <>
      {report.text && (
        // Open it is there to be read and selected: a click in it no longer opens the chat.
        <p ref={el} data-tree-report onClick={open ? (e) => e.stopPropagation() : undefined}
          className={`mt-0.5 whitespace-pre-line text-[12px] leading-[1.45] text-dim [overflow-wrap:anywhere] ${open ? "cursor-text" : "line-clamp-2"}`}>
          {report.text}
        </p>
      )}
      {open && report.refs.length > 0 && (
        <ul data-tree-refs onClick={(e) => e.stopPropagation()} className="mt-1 cursor-text font-mono text-[11px] leading-[1.5] text-dim [overflow-wrap:anywhere]">
          {report.refs.map((r, i) => { const entry = entriesNamed(r)?.[0].entry; return <li key={i}>{entry ? <button type="button" title={t("Open on the board")} data-board-jump={entry} onClick={() => openBoardTab(chatId, entry)} className="text-left text-accent hover:underline">{r}</button> : r}</li>; })}
        </ul>
      )}
      {(open || cut || report.refs.length > 0) && (
        <button type="button" data-tree-more aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
          className="mt-0.5 rounded-md text-[11.5px] text-dim underline-offset-2 hover:text-fg hover:underline">
          {open ? t("Show less") : t("Show more")}
        </button>
      )}
    </>
  );
}

function MemberRow({ member, depth, chatId, t }: { member: ChatTreeMember; depth: number; chatId: string; t: T }) {
  const here = member.id === chatId;
  const { word, tone } = memberWord(member);
  return (
    // The whole row is the target of the pointer; the button inside is that of the keyboard (its click arrives here too).
    <li data-tree-member={member.id} data-tree-depth={depth} style={depth > 0 ? { marginLeft: depth * CHAT_TREE_INDENT } : undefined}
      onClick={() => window.dispatchEvent(new CustomEvent("cbase-open-chat", { detail: member.id }))}
      className={`cursor-pointer rounded-lg px-2 py-1.5 transition-colors ${here ? "bg-edge" : "hover:bg-hover"}`}>
      <button type="button" aria-current={here ? "true" : undefined} title={member.title} className="flex w-full min-w-0 items-baseline gap-2 text-left">
        <span className="min-w-0 flex-1 truncate text-[13px] leading-snug text-fg">{member.title || t("Untitled")}</span>
        <span data-tree-state className={`shrink-0 text-[11.5px] ${tone}`}>{t(word)}</span>
      </button>
      {member.report && <ReportText key={member.report.at} report={member.report} chatId={chatId} t={t} />}
    </li>
  );
}

/** The role of the open chat. What was typed stays in the field until it is stored; a refusal says its reason below. */
function Role({ chatId, role, locked, onSaved, t }: { chatId: string; role: string; locked: boolean; onSaved: (role: string) => void; t: T }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => { setDraft(null); setError(""); };
  const save = async () => {
    const text = (draft ?? "").trim();
    if (text === role) return close();
    setBusy(true);
    setError("");
    if (await told(() => patchChat(chatId, { role: text }), setError)()) { onSaved(text); close(); }
    setBusy(false);
  };
  if (locked && !role) return null;
  return (
    <div data-chat-role className="mt-3 border-t border-edge px-2 pt-3">
      {draft === null ? (
        <>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-dim">{t("Role of this chat")}</span>
            {!locked && <button type="button" onClick={() => setDraft(role)} className={`${ghostSm} shrink-0`}>{role ? t("Edit") : t("Add role")}</button>}
          </div>
          {role && <p data-chat-role-text className="cb-scroll mt-1 max-h-48 overflow-y-auto whitespace-pre-line text-[12.5px] leading-[1.5] text-fg [overflow-wrap:anywhere]">{role}</p>}
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={CHAT_ROLE_MAX} rows={5} autoFocus readOnly={busy}
            aria-label={t("Role of this chat")} placeholder={t("For example: You only review, you change no code.")}
            className={`${field} block w-full resize-y leading-[1.5]`} />
          {error && <div className="mt-2"><Hint tone="danger">{t("The role was not saved: {error}", { error })}</Hint></div>}
          <div className="mt-2 flex justify-end gap-1.5">
            <button type="button" disabled={busy} onClick={close} className={ghostSm}>{t("Cancel")}</button>
            <button type="submit" disabled={busy} className={`${pillSm} bg-accent text-white transition-opacity hover:opacity-90 disabled:opacity-40`}>{t("Save")}</button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ChatTreePanel({ t, chatId, tree, archived }: { t: T; chatId: string; tree: ChatFamily; archived: boolean }) {
  const members = tree.value;
  if (members === null) return tree.reason ? <Unread of={tree} name="chat-tree" className="mx-1" /> : <Sentence>{t("Loading …")}</Sentence>;
  if (members.length < 2) return <Sentence>{t("This chat has no child chats.")}</Sentence>;
  const own = members.find((m) => m.id === chatId);
  const saved = (role: string) => {
    tree.change((old) => old.map((m) => (m.id === chatId ? { ...m, role } : m)));
    void tree.load();
  };
  return (
    <div data-chat-tree className="cb-scroll min-h-0 flex-1 overflow-y-auto px-1.5 pb-5">
      <Unread of={tree} name="chat-tree" />
      <ul className="flex flex-col gap-px">
        {chatTree(members).map(({ chat, depth }) => <MemberRow key={chat.id} member={chat} depth={depth} chatId={chatId} t={t} />)}
      </ul>
      {own && <Role chatId={chatId} role={own.role} locked={archived} onSaved={saved} t={t} />}
    </div>
  );
}
