"use client";

// The tab "Board" of a coding chat (lib/chat-tabs.ts `BOARD`): what all chats of its tree and the person share – tasks, rules, decisions,
// questions. The list with its filters, the trash, and the page of one entry in place of the list (chat/BoardEntry.tsx); filters and the
// place in the list stay while one reads an entry. The data come from chat/chatBoard.ts, every calculation from lib/board.ts.
//
// Three things are kept apart: a board that was not read, a chat that has none, and a board without entries.
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Chevron, EmptyRow, FACTS, Fact, Hint, Loading, Menu, MenuEntry, Placeholder, SYM, Segments, Unread, ghostSm, primary, symbol } from "@/components/CbKit";
import { FileTabContext } from "@/components/AssistantBlocks";
import { useConfirm } from "@/components/Prompts";
import { BOARD_COLUMN, BoardBar, BoardLocked, BoardPlaceContext, StatusWord, When, errorText, useBoardPlace, type BoardPlace } from "@/components/chat/BoardParts";
import { BoardEntryPage, Dots, MORE, pinNote } from "@/components/chat/BoardEntry";
import { BoardForm, CAPSULE, Long } from "@/components/chat/BoardForm";
import { downloadBoard, savedAs, useSaveBoard } from "@/components/chat/BoardSave";
import type { BoardOwnChange, ChatBoard } from "@/components/chat/chatBoard";
import type { BoardWish } from "@/components/chat/chatTabs";
import { emptyBoardTrash, eraseBoardEntry, loadBoardTrash, restoreBoardEntry, type BoardHead, type BoardStatus, type TrashedHead } from "@/lib/api";
import { BOARD_STATUS_WORD, NOBODY, NO_FILTER, addressOf, assigneesOf, boardGroups, chatChoices, fits, isFiltered, plainWords, statusCounts, tagKey, whoName, whoNames, type BoardFilter } from "@/lib/board";
import { readEntryDraft } from "@/lib/board-draft";
import { openFileTab, type TabTarget } from "@/lib/chat-tabs";
import { useT } from "@/lib/i18n";
import { told } from "@/lib/told";
import { useRead } from "@/lib/useRead";

type Page = { kind: "list" } | { kind: "trash" } | { kind: "entry"; id: string; from: "list" | "trash" };

export function BoardView({ chatId, chatKey, board, wish }: {
  /** `null`: a new chat before its first message. */
  chatId: string | null;
  chatKey: string;
  board: ChatBoard;
  wish: BoardWish | null;
}) {
  const t = useT();
  const [page, setPage] = useState<Page>({ kind: "list" });
  const [filter, setFilter] = useState<BoardFilter>(NO_FILTER);
  const [doneOpen, setDoneOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState<{ text: string; undo?: string; file?: { path: string; target: TabTarget }; unsaved?: true } | null>(null);
  const tab = useContext(FileTabContext), save = useSaveBoard();
  // Asked for from outside (lib/chat-tabs.ts `openBoardTab`): the entry, or the list.
  const answered = useRef(0);
  useEffect(() => {
    if (!wish || answered.current === wish.seq) return;
    answered.current = wish.seq;
    setPage(wish.entry ? { kind: "entry", id: wish.entry, from: "list" } : { kind: "list" });
  }, [wish]);
  // The list keeps its place while an entry stands in front of it; not every browser does that for a hidden element.
  const list = useRef<HTMLDivElement>(null), scrolled = useRef(0), opener = useRef<string | null>(null);
  const inFront = page.kind === "list";
  useLayoutEffect(() => {
    if (!inFront || !list.current) return;
    list.current.scrollTop = scrolled.current;
    if (opener.current) list.current.querySelector<HTMLElement>(`[data-board-row="${opener.current}"]`)?.focus({ preventScroll: true });
    opener.current = null;
  }, [inFront]);

  const value = board.value, rootId = value?.rootId ?? "", own = board.wrote;
  const wrote = useCallback((made: BoardOwnChange) => own(rootId, made), [own, rootId]);
  const place = useMemo<BoardPlace | null>(() => (chatId && value ? {
    chatId, chatKey, board: value, wrote,
    openEntry: (id) => { opener.current = id; setNote(null); setPage((p) => ({ kind: "entry", id, from: p.kind === "trash" ? "trash" : "list" })); },
  } : null), [chatId, chatKey, value, wrote]);

  if (!place || !value) return (
    <div className="@container/board flex min-h-0 flex-1 flex-col" data-board="none">
      <BoardBar title={<span className="text-fg">{t("Board")}</span>} />
      {!chatId ? <Placeholder title={t("No board yet")}>{t("The board comes with the first message of this chat.")}</Placeholder>
        : board.none ? <Placeholder title={t("This chat has no board")}>{t("Its server does not know boards yet, or the chat belongs to a workflow running in the background.")}</Placeholder>
        : board.reason ? <div className={BOARD_COLUMN}><Unread of={{ value: null, reason: board.reason, byHand: board.byHand, again: board.again }} name="board" className="mt-3" /></div> : <Loading />}
    </div>
  );
  const foreign = value.rootId !== chatId ? value.rootTitle || t("Untitled") : "";
  const create = () => setCreating(true);
  const undo = (id: string) => { restoreBoardEntry(chatId as string, id).then((made) => { setNote(null); wrote(made); }, (e) => setNote({ text: errorText(e) })); };
  // Into the project and the instance the chat works in; the note leads to the file.
  const keep = async (target: TabTarget) => {
    setNote(null);
    let path: string | null = null;
    const well = await told(async () => { path = await save(chatId as string, target); }, (text) => setNote({ text, unsaved: true }))();
    if (well && path) setNote({ text: savedAs(path, target, t), file: { path, target } });
  };
  const download = told(async () => { setNote({ text: t("Downloaded as {name}", { name: await downloadBoard(chatId as string) }) }); }, (text) => setNote({ text, unsaved: true }));
  return (
    <BoardPlaceContext.Provider value={place}>
      <div className="@container/board flex min-h-0 flex-1 flex-col" data-board={value.version}>
        <div className={`min-h-0 flex-1 flex-col ${inFront ? "flex" : "hidden"}`}>
          <BoardBar title={<><span className="shrink-0 text-fg">{t("Board")}</span>{foreign && <span className="truncate" title={t("One board for all chats of the tree of “{name}”", { name: foreign })}>· {foreign}</span>}</>}>
            {value.writable && value.entries.length > 0 && <button type="button" onClick={create} className={ghostSm} data-board-new>{readEntryDraft(value.rootId, "new") ? t("Go on writing") : t("New entry")}</button>}
            {(value.trash > 0 || (tab && value.entries.length > 0)) && (
              <Menu label={t("More")} width={200} button={{ className: MORE, content: <Dots />, data: { "data-board-list-more": "" } }}>
                {tab && value.entries.length > 0 && <MenuEntry label={t("Save as Markdown")} onClick={() => { void keep(tab.target); }} data={{ "data-board-save-file": "" }} />}
                {value.trash > 0 && <MenuEntry label={t("Trash")} right={<span className="tabular-nums text-dim">{value.trash}</span>} onClick={() => { setNote(null); setPage({ kind: "trash" }); }} data={{ "data-board-trash": "" }} />}
              </Menu>
            )}
          </BoardBar>
          <div ref={list} onScroll={(e) => { if (inFront) scrolled.current = e.currentTarget.scrollTop; }} className="cb-scroll min-h-0 flex-1 overflow-y-auto">
            <div className={`${BOARD_COLUMN} flex flex-col gap-3 pb-10 pt-4`}>
              {note && <div role="status" className="flex flex-wrap items-center gap-3 text-[12.5px] text-dim" data-board-note><span className="min-w-0 [overflow-wrap:anywhere]">{note.text}</span>{note.undo && value.writable && <button type="button" onClick={() => undo(note.undo as string)} className={ghostSm}>{t("Undo")}</button>}
                {note.file && <button type="button" onClick={() => { if (note.file) openFileTab(chatKey, note.file.path, { target: note.file.target }); }} className={ghostSm} data-board-saved-open>{t("Open")}</button>}
                {note.unsaved && <button type="button" onClick={() => { void download(); }} className={ghostSm} data-board-download>{t("Download instead")}</button>}</div>}
              {board.byHand && board.reason && <Unread of={{ value, reason: board.reason, byHand: true, again: board.again }} name="board" />}
              {!value.writable && <BoardLocked />}
              {value.entries.length === 0 ? (
                <div className="flex max-w-[58ch] flex-col items-start gap-1.5 py-10" data-board-empty>
                  <h3 className="text-[15px] font-medium tracking-[-0.01em]">{t("Nothing on the board yet")}</h3>
                  <p className="text-[13px] leading-relaxed text-dim">{t("Tasks, rules, decisions and questions that all chats of this tree and you share. What is pinned reaches every chat in full, so rules can stand here before the first child chat starts.")}</p>
                  {value.writable && <button type="button" onClick={create} className={`${primary} mt-4`} data-board-new>{t("New entry")}</button>}
                </div>
              ) : <List filter={filter} setFilter={setFilter} doneOpen={doneOpen} setDoneOpen={setDoneOpen} />}
            </div>
          </div>
        </div>
        {page.kind === "trash" && <Trash onBack={() => setPage({ kind: "list" })} />}
        {page.kind === "entry" && (
          <BoardEntryPage key={page.id} id={page.id} trashed={!value.entries.some((e) => e.id === page.id)} back={page.from === "trash" ? t("Trash") : t("Board")}
            onBack={() => setPage({ kind: page.from })} onDeleted={(e) => { setPage({ kind: "list" }); setNote({ text: t("“{title}” is in the trash.", { title: e.title }), undo: e.id }); }} />
        )}
        {creating && <BoardForm entry={null} onClose={() => setCreating(false)} onSaved={(made) => {
          setCreating(false);
          wrote(made);
          // What was just written has to stand there: a filter that hides it goes, and the done ones unfold.
          if (!fits(made.entry, filter)) setFilter(NO_FILTER);
          if (made.entry.status === "done") setDoneOpen(true);
          const text = [pinNote(made, t), made.woken.length ? t("Woken: {names}", { names: whoNames(made.woken, t) }) : ""].filter(Boolean).join(" ");
          setNote(text ? { text } : null);
        }} />}
      </div>
    </BoardPlaceContext.Provider>
  );
}

// ── The list ────────────────────────────────────────────────────────────────────────────────────────────────────────────
function List({ filter, setFilter, doneOpen, setDoneOpen }: { filter: BoardFilter; setFilter: (f: BoardFilter) => void; doneOpen: boolean; setDoneOpen: (open: boolean) => void }) {
  const t = useT();
  const { board } = useBoardPlace();
  const groups = useMemo(() => boardGroups(board.entries, filter), [board.entries, filter]);
  const counts = useMemo(() => statusCounts(board.entries, filter), [board.entries, filter]);
  const assignees = useMemo(() => assigneesOf(board.entries), [board.entries]);
  const tasks = board.entries.some((e) => e.status !== null);
  const choices = useMemo(() => new Map(chatChoices(board.members, t).map((c) => [c.address, c])), [board.members, t]);
  const nameOf = (address: string) => choices.get(address)?.label ?? (address === "human" ? t("You") : "");
  const chosen = assignees.find((w) => addressOf(w) === filter.assignee);
  // A filter whose last entry went stays visible with its name, else nothing here would say why the list is empty.
  const who = filter.assignee === "" ? t("Everyone") : filter.assignee === NOBODY ? t("Nobody") : nameOf(filter.assignee) || (chosen ? whoName(chosen, t) : t("A chat that left the tree"));
  const show = [["pinned", t("Pinned"), groups.pinned], ["forYou", t("For you"), groups.forYou], ["rest", groups.pinned.length || groups.forYou.length ? t("Latest") : "", groups.rest]] as const;
  const none = !groups.pinned.length && !groups.forYou.length && !groups.rest.length && !groups.done.length;
  return (
    <>
      {(tasks || board.tags.length > 0) && (
        <div className="flex flex-wrap items-center gap-2" data-board-filters>
          {tasks && <Segments label={t("Status")} value={filter.status} onChange={(k) => setFilter({ ...filter, status: k as BoardFilter["status"] })}
            items={[{ key: "all", label: t("All") }, ...(Object.keys(BOARD_STATUS_WORD) as BoardStatus[]).map((s) => ({ key: s as string, label: t(BOARD_STATUS_WORD[s].word), n: counts[s] || null }))].map((x) => ({ ...x, data: { "data-board-filter-status": x.key } }))} />}
          {tasks && (
            <Menu label={`${t("Assignee")}: ${who}`} alignment="left" shrinks button={{ className: CAPSULE, data: { "data-board-filter-assignee": "" }, content: <><span className={`min-w-0 truncate ${filter.assignee ? "" : "text-dim"}`}>{filter.assignee ? who : t("Assignee")}</span><Chevron open={false} size={11} /></> }}>
              <Long>
                <MenuEntry label={t("Everyone")} selected={filter.assignee === ""} onClick={() => setFilter({ ...filter, assignee: "" })} />
                {assignees.map((w) => <MenuEntry key={addressOf(w)} label={`${nameOf(addressOf(w)) || whoName(w, t)}${w.archived ? ` (${t("Archived")})` : ""}`} selected={filter.assignee === addressOf(w)} onClick={() => setFilter({ ...filter, assignee: addressOf(w) })} data={{ "data-board-of": addressOf(w) }} />)}
                <MenuEntry label={t("Nobody")} selected={filter.assignee === NOBODY} onClick={() => setFilter({ ...filter, assignee: NOBODY })} data={{ "data-board-of": NOBODY }} />
              </Long>
            </Menu>
          )}
          {(board.tags.length > 0 || filter.tag) && (
            <Menu label={`${t("Tag")}: ${filter.tag || t("All")}`} alignment="left" shrinks width={200} button={{ className: CAPSULE, data: { "data-board-filter-tag": "" }, content: <><span className={`min-w-0 truncate ${filter.tag ? "" : "text-dim"}`}>{filter.tag ? `#${filter.tag}` : t("Tag")}</span><Chevron open={false} size={11} /></> }}>
              <Long>
                <MenuEntry label={t("All")} selected={filter.tag === ""} onClick={() => setFilter({ ...filter, tag: "" })} />
                {board.tags.map((x) => <MenuEntry key={x} label={x} selected={tagKey(filter.tag) === tagKey(x)} onClick={() => setFilter({ ...filter, tag: x })} data={{ "data-board-tag": x }} />)}
              </Long>
            </Menu>
          )}
        </div>
      )}
      {none ? (
        <div className="flex flex-wrap items-center gap-3 text-[13px] text-dim" data-board-no-match><EmptyRow>{t("No entry matches these filters.")}</EmptyRow>{isFiltered(filter) && <button type="button" onClick={() => setFilter(NO_FILTER)} className={ghostSm}>{t("Clear filters")}</button>}</div>
      ) : (
        <div className="cb-kit-pane overflow-hidden rounded-2xl" data-board-list>
          {show.map(([key, title, entries]) => entries.length > 0 && (
            <section key={key} className="border-t border-edge first:border-t-0" data-board-group={key} aria-label={title || undefined}>
              {title && <h3 className="px-4 pb-0.5 pt-3 text-[11px] font-medium text-dim">{title}</h3>}
              {entries.map((e, i) => <Row key={e.id} e={e} first={i === 0} under={i === 0 && title !== ""} />)}
            </section>
          ))}
          {groups.done.length > 0 && (
            <section className="border-t border-edge first:border-t-0" data-board-group="done">
              <button type="button" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)} className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left text-[12px] text-dim transition-colors hover:bg-hover hover:text-fg" data-board-done>
                {t("{n} done", { n: groups.done.length })}<Chevron open={doneOpen} size={11} />
              </button>
              {doneOpen && groups.done.map((e) => <Row key={e.id} e={e} first={false} />)}
            </section>
          )}
        </div>
      )}
    </>
  );
}
const PERSON = symbol(<><circle cx="12" cy="8" r="3.8" /><path d="M4.8 20c.6-3.9 3.5-6 7.2-6s6.6 2.1 7.2 6" /></>, 12);
/** `first`: no hairline above; `under`: a small heading stands directly over it. */
function Row({ e, first, under = false }: { e: BoardHead; first: boolean; under?: boolean }) {
  const t = useT();
  const { openEntry } = useBoardPlace();
  return (
    <button type="button" onClick={() => openEntry(e.id)} className={`group flex w-full min-w-0 flex-col gap-1 px-4 pb-3 text-left transition-colors hover:bg-hover ${under ? "pt-2" : "pt-3"} ${first ? "" : "border-t border-edge"}`} data-board-row={e.id}>
      <span className="flex w-full min-w-0 items-baseline gap-3">
        <span className={`line-clamp-2 min-w-0 flex-1 text-[14px] font-medium tracking-[-0.01em] [overflow-wrap:anywhere] ${e.status === "done" ? "text-dim" : ""}`}>{e.title}</span>
        {e.forYou && e.pinned && <span className="shrink-0 text-[12px] text-accent">{t("For you")}</span>}
        {e.status && <span className="shrink-0 text-[12px] text-dim"><StatusWord status={e.status} /></span>}
      </span>
      {e.excerpt && <span className="line-clamp-1 w-full text-[12.5px] leading-relaxed text-dim [overflow-wrap:anywhere]">{plainWords(e.excerpt)}</span>}
      <span className={`${FACTS} w-full`}>
        {e.assignee && <Fact symbol={e.assignee.kind === "human" ? PERSON : SYM.agent(12)} title={t("Assignee")}><span className="min-w-0 truncate">{whoName(e.assignee, t)}{e.assignee.archived ? ` (${t("Archived")})` : ""}</span></Fact>}
        {e.waitsFor.length > 0 && <Fact symbol={SYM.clock(12)}>{t("waits for {ids}", { ids: e.waitsFor.join(", ") })}</Fact>}
        {e.replies > 0 && <Fact symbol={SYM.chat(12)}>{e.replies === 1 ? t("1 reply") : t("{n} replies", { n: e.replies })}</Fact>}
        {e.tags.length > 0 && <span className="min-w-0 truncate">{e.tags.map((x) => `#${x}`).join(" ")}</span>}
        <span className="ml-auto shrink-0"><span className="font-mono text-[11px]">{e.id}</span> · <When at={e.changedAt} /></span>
      </span>
    </button>
  );
}

// ── The trash ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** What was deleted, the last first. Out of here an entry goes for good, and only the person can do that. */
function Trash({ onBack }: { onBack: () => void }) {
  const t = useT();
  const question = useConfirm();
  const { chatId, board, wrote, openEntry } = useBoardPlace();
  const read = useRead(`${chatId}|trash|${board.version}`, () => loadBoardTrash(chatId), `${chatId}|trash`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const entries: TrashedHead[] | null = read.value ?? read.old;
  const { again } = read;
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try { await work(); wrote(null); await again(); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  };
  const erase = async (e: TrashedHead) => {
    if (await question(t("Delete “{title}” for good? Its replies and versions go too. This cannot be undone.", { title: e.title }), { ok: t("Delete permanently"), danger: true })) await run(() => eraseBoardEntry(chatId, e.id));
  };
  const empty = async (n: number) => {
    if (await question(n === 1 ? t("Empty the trash? 1 entry is deleted for good. This cannot be undone.") : t("Empty the trash? {n} entries are deleted for good. This cannot be undone.", { n }), { ok: t("Empty trash"), danger: true })) await run(() => emptyBoardTrash(chatId));
  };
  return (
    <>
      <BoardBar back={t("Board")} onBack={onBack} title={<span className="text-fg">{t("Trash")}</span>}>
        {board.writable && entries !== null && entries.length > 0 && <button type="button" disabled={busy} onClick={() => { void empty(entries.length); }} className={ghostSm} data-board-empty-trash>{t("Empty trash")}</button>}
      </BoardBar>
      <div className="cb-scroll min-h-0 flex-1 overflow-y-auto">
        <div className={`${BOARD_COLUMN} flex flex-col gap-3 pb-10 pt-4`} data-board-trash-page>
          {error && <Hint tone="danger">{error}</Hint>}
          {entries === null ? (read.reason ? <Unread of={read} name="board-trash" /> : <Loading />)
            : entries.length === 0 ? <EmptyRow>{t("The trash is empty.")}</EmptyRow> : (
              <div className="cb-kit-pane overflow-hidden rounded-2xl">
                {entries.map((e) => (
                  <div key={e.id} className="group flex min-w-0 items-center gap-2 border-t border-edge pr-3 transition-colors first:border-t-0 hover:bg-hover" data-board-trashed-row={e.id}>
                    <button type="button" onClick={() => openEntry(e.id)} className="flex min-w-0 flex-1 flex-col gap-1 py-3 pl-4 text-left">
                      <span className="line-clamp-2 text-[14px] font-medium tracking-[-0.01em] [overflow-wrap:anywhere]">{e.title}</span>
                      <span className="text-[12px] text-dim">{e.deletedBy ? t("deleted by {name}", { name: whoName(e.deletedBy, t, "by") }) : t("deleted")} · <When at={e.deletedAt} /></span>
                    </button>
                    {board.writable && <button type="button" disabled={busy} onClick={() => { void run(() => restoreBoardEntry(chatId, e.id)); }} className={`${ghostSm} shrink-0`} data-board-restore={e.id}>{t("Restore")}</button>}
                    {board.writable && <Menu label={t("More")} width={200} button={{ className: MORE, content: <Dots /> }}><MenuEntry label={t("Delete permanently")} danger onClick={() => { void erase(e); }} data={{ "data-board-erase": e.id }} /></Menu>}
                  </div>
                ))}
              </div>
            )}
        </div>
      </div>
    </>
  );
}
