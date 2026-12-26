"use client";

// What the pages of the board share (BoardView, BoardEntry, BoardForm): their one row on top, who and when in words, a text whose entries,
// chats and files can be opened, and the field in which an @ names a chat.
import { createContext, useContext, useId, useMemo, useRef, useState } from "react";
import { FileTabContext } from "@/components/AssistantBlocks";
import { BackButton, Point, ghostSm, menuRowGuided, popSurface } from "@/components/CbKit";
import { Markdown, MarkdownReferenceContext, type MarkdownReferences } from "@/components/Markdown";
import { useAnswerReferences } from "@/components/chat/answerPaths";
import type { BoardOwnChange } from "@/components/chat/chatBoard";
import type { Board, BoardStatus, BoardWho } from "@/lib/api";
import { sinceText } from "@/lib/agenda";
import { candidates, fileOfLink } from "@/lib/answer-paths";
import { BOARD_STATUS_WORD, mentionAt, mentionable, namedIn, targetOf, whoName, type BoardTarget, type ChatChoice, type Mention } from "@/lib/board";
import { openBoardTab, openFileTab } from "@/lib/chat-tabs";
import { dateLocale, useT } from "@/lib/i18n";

/** What every page of an open board knows. */
export type BoardPlace = {
  chatId: string;
  /** The tab's key: where a file is opened. */
  chatKey: string;
  board: Board;
  openEntry: (id: string) => void;
  /** After a change of one's own (chat/chatBoard.ts `wrote`). */
  wrote: (made: BoardOwnChange) => void;
};
export const BoardPlaceContext = createContext<BoardPlace | null>(null);
export const useBoardPlace = (): BoardPlace => {
  const place = useContext(BoardPlaceContext);
  if (!place) throw new Error("no board around it");
  return place;
};

/** The reading column of every page, as wide as the conversation's. */
export const BOARD_COLUMN = "mx-auto w-full max-w-[784px] px-4 @min-[560px]/board:px-6";
export const errorText = (e: unknown): string => String((e as Error)?.message || e);

/** The row on top: where one is or the way back, and what can be done here. */
export function BoardBar({ back, onBack, title, children }: { back?: string; onBack?: () => void; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b border-edge pl-3 pr-2 text-[12.5px]" data-board-bar>
      {back && onBack && <span className="shrink-0" data-board-back><BackButton label={back} onClick={onBack} /></span>}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-dim">{title}</div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </div>
  );
}

/** Why nothing can be written here. Where only the open chat is in the archive, the board goes on in the topmost one: the way there, to the same `entry`. */
export function BoardLocked({ entry = null }: { entry?: string | null }) {
  const t = useT();
  const { chatId, board } = useBoardPlace();
  const root = board.members.find((m) => m.id === board.rootId), elsewhere = board.rootId !== chatId && root?.archived === false;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-dim" data-board-locked>
      <span>{t("Only to read: its chat is in the archive.")}</span>
      {elsewhere && <button type="button" onClick={() => { openChat(board.rootId); openBoardTab(board.rootId, entry); }} className={ghostSm} data-board-elsewhere>{t("Open it in {name}", { name: root.title || t("Chat") })}</button>}
    </div>
  );
}

export function useSince(): (at: number) => string {
  const t = useT();
  return (at) => { const s = sinceText(at, Date.now()); return s ? t(s.key, { n: s.n }) : ""; };
}
export function When({ at }: { at: number }) {
  const since = useSince();
  return <time title={at ? new Date(at).toLocaleString(dateLocale()) : undefined}>{since(at)}</time>;
}
/** A name: a chat of the tree opens on a click, one in the archive says so. */
export function Who({ who, plain = false }: { who: BoardWho; plain?: boolean }) {
  const t = useT();
  const name = whoName(who, t), more = who.archived ? ` (${t("Archived")})` : "";
  if (plain || who.kind !== "chat" || who.gone) return <span className="[overflow-wrap:anywhere]">{name}{more}</span>;
  return <button type="button" onClick={() => openChat(who.chatId as string)} className="text-left [overflow-wrap:anywhere] hover:text-fg hover:underline" title={t("Open chat")}>{name}{more}</button>;
}
const openChat = (chatId: string) => window.dispatchEvent(new CustomEvent("cbase-open-chat", { detail: chatId }));

export function StatusWord({ status }: { status: BoardStatus }) {
  const t = useT();
  const s = BOARD_STATUS_WORD[status];
  return <span className="inline-flex shrink-0 items-center gap-1.5" data-board-status={status}><Point color={s.point} />{t(s.word)}</span>;
}

// ── A text ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
function useTargets() {
  const t = useT();
  const { board, openEntry } = useBoardPlace();
  return useMemo(() => {
    const entries = new Map(board.entries.map((e) => [e.id, e.title])), chats = new Map(board.members.map((m) => [m.id, m.title]));
    return {
      onBoard: (id: string) => entries.has(id),
      title: (x: BoardTarget) => (x.kind === "entry" ? entries.get(x.id) : x.kind === "chat" ? chats.get(x.id) || t("Open chat") : undefined),
      open: (x: BoardTarget) => { if (x.kind === "entry") openEntry(x.id); else if (x.kind === "chat") openChat(x.id); },
    };
  }, [board, openEntry, t]);
}
/** A text of the board. What it names can be opened: an entry, a chat, a file of the project at its line (chat/answerPaths.ts). */
export function BoardText({ text, className = "" }: { text: string; className?: string }) {
  const targets = useTargets();
  const row = useRef<HTMLDivElement>(null);
  const own = useMemo<MarkdownReferences>(() => {
    const path: MarkdownReferences["path"] = (s) => namedIn(s, targets.onBoard)?.map(({ text: part, target }) => (target ? { text: part, title: targets.title(target), open: () => targets.open(target) } : { text: part })) ?? null;
    return { image: () => null, link: (href) => { const parts = path(href); return parts?.length === 1 && parts[0].open ? parts[0] : null; }, path };
  }, [targets]);
  const { references, again } = useAnswerReferences(own, text, row, false);
  return (
    <div ref={row} onPointerDown={again} className={`min-w-0 [overflow-wrap:anywhere] ${className}`} data-board-text>
      <MarkdownReferenceContext.Provider value={references}><Markdown src={text} /></MarkdownReferenceContext.Provider>
    </div>
  );
}
const REF = "max-w-full text-left [overflow-wrap:anywhere]";
/** The references of an entry or a reply, one per line. A path outside of the project is a text. */
export function References({ refs }: { refs: string[] }) {
  const t = useT();
  const targets = useTargets();
  const { chatKey } = useBoardPlace();
  const tab = useContext(FileTabContext);
  if (!refs.length) return null;
  const one = (ref: string) => {
    const x = targetOf(ref);
    if (x.kind === "url") return <a href={x.href} target="_blank" rel="noreferrer noopener" className={`${REF} text-accent hover:underline`}>{ref}</a>;
    if (x.kind === "file") {
      const file = fileOfLink(x.path), path = file && tab?.root ? candidates(file.path, { root: tab.root, cwd: tab.cwd })[0] : undefined;
      if (!path) return <span className={`${REF} font-mono text-[12px]`}>{ref}</span>;
      return <button type="button" onClick={() => openFileTab(chatKey, path, { row: file?.row })} title={t("Open in the code area: {path}", { path })} className={`${REF} font-mono text-[12px] text-accent hover:underline`}>{ref}</button>;
    }
    if (x.kind === "entry" && !targets.onBoard(x.id)) return <span className={REF}>{ref}</span>;
    const title = targets.title(x);
    return <button type="button" onClick={() => targets.open(x)} className={`${REF} text-accent hover:underline`}>{x.kind === "entry" ? `${ref} · ${title}` : title}</button>;
  };
  return <ul className="flex min-w-0 flex-col items-start gap-1 text-[12.5px]" data-board-refs>{refs.map((r) => <li key={r} className="flex min-w-0 max-w-full">{one(r)}</li>)}</ul>;
}
/** Entries it waits for, as buttons. */
export function EntryLinks({ ids }: { ids: string[] }) {
  const targets = useTargets();
  return <>{ids.map((id, i) => <span key={id}>{i > 0 && ", "}{targets.onBoard(id) ? <button type="button" title={targets.title({ kind: "entry", id })} onClick={() => targets.open({ kind: "entry", id })} className="text-accent hover:underline">{id}</button> : id}</span>)}</>;
}

/** Behind the name of a chat to choose: which one it is, where several are called the same. */
export const Which = ({ of }: { of: Pick<ChatChoice, "which"> }) => (of.which ? <span className="ml-auto max-w-[50%] shrink-0 truncate pl-2 text-[11.5px] text-dim" data-board-which>{of.which}</span> : null);

// ── A field with @ ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** A text in which an @ offers the chats of the tree. What it names travels as an address (`mentions`), not as text. `above`: the list
 *  stands over the field instead of in its lower part – for a field of a few lines. */
export function WordsField({ value, mentions, onChange, label, placeholder, className, above = false, autoFocus, readOnly, onSend }: {
  value: string; mentions: Mention[]; onChange: (text: string, mentions: Mention[]) => void; label: string; placeholder?: string; className: string;
  above?: boolean; autoFocus?: boolean; readOnly?: boolean; onSend?: () => void;
}) {
  const t = useT();
  const { board } = useBoardPlace();
  const field = useRef<HTMLTextAreaElement>(null);
  const [at, setAt] = useState<{ query: string; start: number } | null>(null);
  const [index, setIndex] = useState(0);
  const list = useId();
  const found = at ? mentionable(board.members, at.query, t) : [];
  const open = found.length > 0, front = Math.min(index, found.length - 1);
  const look = (el: HTMLTextAreaElement) => { setAt(mentionAt(el.value, el.selectionStart)); setIndex(0); };
  const choose = (m: Mention) => {
    if (!at) return;
    const before = `${value.slice(0, at.start)}@${m.label} `;
    onChange(before + value.slice(at.start + 1 + at.query.length), [...mentions, { address: m.address, label: m.label }]);
    setAt(null);
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(before.length, before.length); });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setIndex((front + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); return; }
    if (open && (e.key === "Enter" || e.key === "Tab") && !e.metaKey && !e.ctrlKey) { e.preventDefault(); choose(found[front]); return; }
    if (open && e.key === "Escape") { e.preventDefault(); setAt(null); return; } // used up: a sheet around it stays open
    if (onSend && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSend(); }
  };
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <textarea
        ref={field} value={value} aria-label={label} placeholder={placeholder} autoFocus={autoFocus} readOnly={readOnly} className={className}
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? list : undefined} aria-activedescendant={open ? `${list}-${front}` : undefined}
        onChange={(e) => { onChange(e.target.value, mentions); look(e.target); }} onKeyDown={onKeyDown} onClick={(e) => look(e.currentTarget)} onBlur={() => setAt(null)}
      />
      {open && (
        <div id={list} role="listbox" aria-label={t("Mention a chat")} className={`${popSurface} absolute left-0 max-h-44 w-[min(320px,100%)] overflow-y-auto p-1.5 ${above ? "bottom-full mb-1" : "bottom-1"}`} data-board-mentions>
          {found.map((m, i) => (
            // The pointer press would take the focus from the field, and with it the list.
            <div key={m.address} id={`${list}-${i}`} role="option" aria-selected={i === front} onMouseDown={(e) => { e.preventDefault(); choose(m); }} onMouseEnter={() => setIndex(i)}
              className={`${menuRowGuided} rounded-lg ${i === front ? "bg-hover" : ""}`}>
              <span className="min-w-0 truncate">{m.label}</span><Which of={m} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
