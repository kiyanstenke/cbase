"use client";

// One entry of the board, in place of the list (chat/BoardView.tsx): what it says and whose words that are, what stands about it (status, who
// has it, what it waits for), its replies, and the field to answer in, which says BEFORE sending who will hear it. Behind ⋯ its versions.
// An entry in the trash is shown the same way, only to read; one that is gone for good says so.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Chevron, Hint, Loading, Menu, MenuEntry, MenuSeparator, Placeholder, SYM, TITLE, Unread, field, ghostSm, primary } from "@/components/CbKit";
import { BOARD_COLUMN, BoardBar, BoardLocked, BoardText, EntryLinks, References, StatusWord, When, Who, WordsField, errorText, useBoardPlace } from "@/components/chat/BoardParts";
import { AssigneeMenu, BoardForm, CAPSULE } from "@/components/chat/BoardForm";
import {
  BOARD_STATUSES, addBoardReply, changeBoardEntry, changeBoardReply, deleteBoardEntry, deleteBoardReply, isNoEntry, loadBoardEntry, loadBoardHistory, normBoardWho,
  restoreBoardEntry, restoreBoardReply, restoreBoardWording, type BoardChange, type BoardEntry, type BoardReply, type BoardResult, type BoardWho, type BoardWords, type BoardWritten,
} from "@/lib/api";
import { BOARD_STATUS_WORD, answerWay, characters, chatChoices, eventText, historyRows, mentionsLeft, whoName, whoNames, type Mention } from "@/lib/board";
import { readReplyDraft, writeBoardDraft, type ReplyDraft } from "@/lib/board-draft";
import { reportWord } from "@/lib/chat-report";
import { useT } from "@/lib/i18n";
import { useRead } from "@/lib/useRead";

/** `null`: the entry is on no board of this chat any more. In a box, so that it is not taken for "not read". */
type Read = { entry: BoardEntry | null };
/** `at`: where on the page it was done ("" = on top); what became of it is said there, for the top may be out of sight. */
type Act = (work: () => Promise<BoardResult<BoardWritten>>, said?: (made: BoardWritten) => string, at?: string) => Promise<boolean>;
type Told = { at: string; text: string; tone: "danger" | "warn" | "note" };
const ANSWER = "answer";
function Outcome({ told, at }: { told: Told | null; at: string }) {
  if (told?.at !== at) return null;
  return told.tone === "note" ? <p role="status" className="text-[12.5px] leading-relaxed text-dim" data-board-note>{told.text}</p>
    : <div role="alert" data-board-told={at}><Hint tone={told.tone}>{told.text}</Hint></div>;
}
const done = async (work: Promise<BoardWritten>): Promise<BoardResult<BoardWritten>> => ({ ok: true, value: await work });

export function BoardEntryPage({ id, trashed, back, onBack, onDeleted }: {
  id: string;
  /** It is not among the entries of the board: in the trash, or gone. */
  trashed: boolean;
  back: string;
  onBack: () => void;
  onDeleted: (entry: BoardEntry) => void;
}) {
  const t = useT();
  const { chatId, board, wrote } = useBoardPlace();
  const read = useRead<Read>(`${chatId}|${id}`, () => loadBoardEntry(chatId, id).then((entry) => ({ entry }), (e) => { if (isNoEntry(e)) return { entry: null }; throw e; }));
  const { load, change: put } = read;
  const [history, setHistory] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<Told | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const e = read.value?.entry ?? null, here = e !== null;
  // Before the page is painted: later it would take the focus from a field somebody is in already.
  useLayoutEffect(() => { if (here) top.current?.focus({ preventScroll: true }); }, [history, here]);
  // Something happened on the board: perhaps here. What one changed oneself stands already (`take`).
  const seen = useRef(board.version);
  useEffect(() => { if (seen.current !== board.version) { seen.current = board.version; void load(); } }, [board.version, load]);

  // An answer that comes after the board was read in a newer state holds the entry as it no longer is.
  const take = (made: BoardWritten) => {
    if (seen.current > made.version) void load(); else { seen.current = made.version; put({ entry: made.entry }); }
    wrote(made);
  };
  // How it stands now is shown at once, and read: this answer too may have been overtaken.
  const stale = (r: { conflict: BoardEntry | null; said: string }, at = "") => {
    if (r.conflict) put({ entry: r.conflict });
    void load();
    setTold({ at, text: `${r.said} ${t("This is how it stands now.")}`, tone: "warn" });
  };
  const act: Act = async (work, said, at = "") => {
    setBusy(true);
    setTold(null);
    try {
      const r = await work();
      if (r.ok) {
        take(r.value);
        const text = said?.(r.value) ?? "";
        if (text) setTold({ at, text, tone: "note" });
        return true;
      }
      stale(r, at);
      return false;
    } catch (e) { setTold({ at, text: errorText(e), tone: "danger" }); return false; } finally { setBusy(false); }
  };
  const woken = (made: BoardWritten) => (made.woken.length ? t("Woken: {names}", { names: whoNames(made.woken, t) }) : "");
  const patch = (e: BoardEntry, change: BoardChange, said: (made: BoardWritten) => string = woken) => act(() => changeBoardEntry(chatId, e.id, change, e.version), said);
  const erase = async (e: BoardEntry) => {
    setBusy(true);
    setTold(null);
    try {
      const r = await deleteBoardEntry(chatId, e.id, e.version);
      if (r.ok) { wrote({ deleted: e.id }); onDeleted(e); return; }
      stale(r);
    } catch (err) { setTold({ at: "", text: errorText(err), tone: "danger" }); }
    setBusy(false);
  };

  const writable = board.writable && !trashed;
  const bar = (children?: React.ReactNode) => (
    <BoardBar back={history ? id : back} onBack={history ? () => setHistory(false) : onBack} title={history ? <span className="truncate text-fg">{t("Versions")}</span> : <span className="font-mono text-[12px]">{id}</span>}>{children}</BoardBar>
  );
  if (!e) return (
    <>
      {bar()}
      {read.value ? <Placeholder title={t("This entry is gone")}>{t("It was deleted for good, or belongs to the board of another chat.")}</Placeholder>
        : read.reason ? <div className={BOARD_COLUMN}><Unread of={read} name="board-entry" className="mt-3" /></div> : <Loading />}
    </>
  );
  return (
    <>
      {bar(!history && (
        <Menu label={t("More")} button={{ className: MORE, content: <Dots />, data: { "data-board-more": "" } }} width={220}>
          {writable && <MenuEntry label={t("Edit")} onClick={() => setEditing(true)} data={{ "data-board-edit": "" }} />}
          {writable && <MenuEntry label={e.pinned ? t("Unpin") : t("Pin")} onClick={() => { void patch(e, { pinned: !e.pinned }, (made) => pinNote(made, t)); }} data={{ "data-board-pin": "" }} />}
          <MenuEntry label={t("Versions")} onClick={() => setHistory(true)} data={{ "data-board-versions": "" }} />
          {writable && <><MenuSeparator /><MenuEntry label={t("Move to the trash")} danger onClick={() => { void erase(e); }} data={{ "data-board-delete": "" }} /></>}
        </Menu>
      ))}
      <div ref={top} tabIndex={-1} data-board-page className="cb-scroll min-h-0 flex-1 overflow-y-auto outline-none" key={history ? "history" : "entry"}>
        <div className={`${BOARD_COLUMN} flex flex-col gap-5 pb-10 pt-6`} data-board-entry={e.id}>
          {(told?.at === "" || trashed || !board.writable) && (
            <div className="flex flex-col gap-2">
              <Outcome told={told} at="" />
              {!board.writable && <BoardLocked entry={id} />}
              {trashed && (
                <div className="flex flex-wrap items-center gap-3 text-[12.5px] text-dim" data-board-trashed>
                  <span>{t("This entry is in the trash.")}</span>
                  {board.writable && <button type="button" disabled={busy} onClick={() => { void act(() => done(restoreBoardEntry(chatId, e.id))); }} className={ghostSm}>{t("Restore")}</button>}
                </div>
              )}
            </div>
          )}
          {history ? <History entry={e} writable={writable} busy={busy} act={act} told={told} /> : (
            <>
              <Head e={e} writable={writable} busy={busy} patch={(change) => { void patch(e, change); }} />
              {e.text ? <BoardText text={e.text} className="cb-chat-text leading-[1.7]" /> : <p className="text-[13px] text-dim">{t("(no text)")}</p>}
              <References refs={e.refs} />
              <Replies e={e} writable={writable} busy={busy} act={act} told={told} />
              {writable && <Answer key={e.id} e={e} busy={busy} act={act} told={told} woken={woken} />}
            </>
          )}
        </div>
      </div>
      {editing && <BoardForm entry={e} onClose={() => setEditing(false)} onSaved={(made, change) => {
        setEditing(false);
        take(made);
        const text = [change.title !== undefined || change.text !== undefined || change.pinned ? pinNote(made, t) : "", woken(made)].filter(Boolean).join(" ");
        setTold(text ? { at: "", text, tone: "note" } : null);
      }} />}
    </>
  );
}
/** Whose words it is where that is not the author: the person took a text over as their own, or a chat changed or brought back what the
 *  person had written. */
function Words({ who, words }: { who: BoardWho; words: BoardWords }) {
  const t = useT();
  const own = words === "human";
  return own === (who.kind === "human") ? null : <span data-board-words={words}>· {own ? t("in your words") : t("no longer your own words")}</span>;
}
type T = (key: string, params?: Record<string, string | number>) => string;
/** A rule does not reach into a turn that is running. */
export const pinNote = (made: BoardWritten, t: T): string => (made.entry.pinned ? t("Running chats get this with their next turn; with @ you reach them sooner.") : "");
export const MORE = "grid h-7 w-7 shrink-0 place-items-center rounded-lg text-dim transition-colors hover:bg-hover hover:text-fg aria-expanded:bg-hover aria-expanded:text-fg";
export const Dots = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>;

// ── The head ────────────────────────────────────────────────────────────────────────────────────────────────────────────
function Head({ e, writable, busy, patch }: { e: BoardEntry; writable: boolean; busy: boolean; patch: (change: BoardChange) => void }) {
  const t = useT();
  return (
    <header className="flex min-w-0 flex-col gap-3">
      <div>
        <h2 className={`${TITLE} [overflow-wrap:anywhere]`}>{e.title}</h2>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] leading-relaxed text-dim">
          <Who who={e.author} /> <span>· <When at={e.createdAt} /></span>
          <Words who={e.author} words={e.words} />
          {e.restoredBy && <span>· {t("brought back by {name}", { name: whoName(e.restoredBy, t, "by") })}</span>}
          {e.changedAt > e.createdAt && <span>· {t("last changed by {name}", { name: whoName(e.changedBy, t, "by") })}, <When at={e.changedAt} /></span>}
        </p>
      </div>
      {(writable || e.status || e.tags.length > 0 || e.pinned) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-dim">
          {writable ? (
            <Menu label={`${t("Status")}: ${e.status ? t(BOARD_STATUS_WORD[e.status].word) : t("No task")}`} alignment="left" width={180} button={{ className: CAPSULE, data: { "data-board-set-status": "" }, content: <>{e.status ? <StatusWord status={e.status} /> : <span className="text-dim">{t("No task")}</span>}<Chevron open={false} size={11} /></> }}>
              {BOARD_STATUSES.map((s) => <MenuEntry key={s} label={t(BOARD_STATUS_WORD[s].word)} selected={s === e.status} disabled={busy} onClick={() => { if (s !== e.status) patch({ status: s }); }} data={{ "data-board-status-to": s }} />)}
            </Menu>
          ) : e.status && <StatusWord status={e.status} />}
          {(e.status || e.assignee) && (
            <span className="flex min-w-0 items-center gap-1.5">{t("Assignee")}
              <AssigneeMenu value={e.assignee ? (e.assignee.kind === "human" ? "human" : `chat:${e.assignee.chatId}`) : ""} now={e.assignee} disabled={!writable || busy} onChoose={(assignee) => patch({ assignee })} />
            </span>
          )}
          {e.waitsFor.length > 0 && <span data-board-waits>{t("Waits for")} <EntryLinks ids={e.waitsFor} /></span>}
          {e.tags.length > 0 && <span className="[overflow-wrap:anywhere]" data-board-tags>{e.tags.map((x) => `#${x}`).join("  ")}</span>}
          {e.pinned && <span className="flex items-center gap-1" title={t("Every chat of the tree gets it in full, also one that starts later. The place for rules.")} data-board-pinned>{SYM.pin(12)}{e.pinnedBy ? t("pinned by {name}", { name: whoName(e.pinnedBy, t, "by") }) : t("pinned##board")}</span>}
        </div>
      )}
    </header>
  );
}

// ── The replies ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function Replies({ e, ...rest }: { e: BoardEntry; writable: boolean; busy: boolean; act: Act; told: Told | null }) {
  const t = useT();
  if (!e.replies.length) return null;
  return (
    <section className="flex min-w-0 flex-col" aria-label={t("Replies")} data-board-replies>
      {e.replies.map((r) => <Reply key={r.n} e={e} r={r} {...rest} />)}
    </section>
  );
}
const THEN = "mt-1.5 border-l-2 border-edge pl-3 text-[13px] leading-relaxed";
/** A reply this one answers has another wording today, or none: its first words of then, all of it on a click. */
function ReplyThen({ n, text }: { n: number; text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 text-[12px] text-dim" data-board-earlier-reply={n}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex max-w-full items-center gap-1 text-left transition-colors hover:text-fg">
        <span className="min-w-0 truncate">{open ? t("Reply {n} read then:", { n }) : `${t("Reply {n} read then:", { n })} ${text}`}</span><Chevron open={open} size={11} />
      </button>
      {open && <p className={`${THEN} whitespace-pre-line [overflow-wrap:anywhere]`}>{text}</p>}
    </div>
  );
}
function Reply({ e, r, writable, busy, act: actAt, told }: { e: BoardEntry; r: BoardReply; writable: boolean; busy: boolean; act: Act; told: Told | null }) {
  const t = useT();
  const { chatId, board } = useBoardPlace();
  const place = `${e.id}/${r.n}`, here = `reply ${r.n}`;
  const act: Act = (work, said) => actAt(work, said, here);
  const [draft, setDraft] = useState<ReplyDraft | null>(() => readReplyDraft(board.rootId, place));
  const [before, setBefore] = useState(false);
  const text = draft?.text ?? null;
  const change = (next: ReplyDraft | null) => { setDraft(next); writeBoardDraft(board.rootId, place, next?.text === r.text ? null : next); };
  const now = (): ReplyDraft => ({ text: r.text, mentions: [], version: r.version });
  const state = reportWord(r.state);
  if (r.deleted) return (
    <div className="flex min-h-[44px] flex-wrap items-center gap-3 border-t border-edge py-2 text-[12.5px] text-dim" data-board-reply={r.n}>
      <span className="min-w-0 flex-1">{t("Deleted reply of {name}", { name: whoName(r.author, t, "by") })}</span>
      {writable && <button type="button" disabled={busy} onClick={() => { void act(() => done(restoreBoardReply(chatId, e.id, r.n, null))); }} className={ghostSm}>{t("Restore")}</button>}
      {told?.at === here && <div className="basis-full"><Outcome told={told} at={here} /></div>}
    </div>
  );
  const long = text !== null && characters(text) > board.limits.reply, same = text?.trim() === r.text;
  // Somebody changed it after this change of it was begun: nothing goes over a wording that does not stand here.
  const overtaken = draft !== null && !same && r.version > draft.version;
  const save = (version: number) => { void act(() => changeBoardReply(chatId, e.id, r.n, (text ?? "").trim(), version)).then((ok) => { if (ok) change(null); }); };
  return (
    <article className="group flex min-w-0 flex-col gap-1.5 border-t border-edge py-4" data-board-reply={r.n}>
      <div className="flex min-h-6 min-w-0 items-center gap-2 text-[12.5px] text-dim">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5">
          <span className="font-medium text-fg"><Who who={r.author} /></span> <span>· <When at={r.at} /></span>
          <Words who={r.author} words={r.words} />
          {r.changedAt !== null && <span>· {t("edited")}</span>}
          {state && <span className={state.tone} data-board-reported={r.state}>· {t(state.word)}</span>}
          {r.mentions.length > 0 && <span className="[overflow-wrap:anywhere]">· {t("to {names}", { names: whoNames(r.mentions, t) })}</span>}
        </span>
        {writable && text === null && (
          <Menu label={t("Reply: more")} silent width={180}>
            <MenuEntry label={t("Edit")} onClick={() => change(now())} data={{ "data-board-reply-edit": String(r.n) }} />
            <MenuEntry label={t("Delete")} danger onClick={() => { void act(() => deleteBoardReply(chatId, e.id, r.n, r.version)); }} data={{ "data-board-reply-delete": String(r.n) }} />
          </Menu>
        )}
      </div>
      {r.earlier && (
        <div className="text-[12px] text-dim" data-board-earlier>
          <button type="button" onClick={() => setBefore(!before)} aria-expanded={before} className="flex items-center gap-1 transition-colors hover:text-fg">{t("Answers an earlier version")}<Chevron open={before} size={11} /></button>
          {before && <div className={THEN}><div className="font-medium">{r.earlier.title}</div><p className="whitespace-pre-line [overflow-wrap:anywhere]">{r.earlier.text}</p></div>}
        </div>
      )}
      {r.earlierReplies.map((x) => <ReplyThen key={x.n} n={x.n} text={x.text} />)}
      {text === null ? <BoardText text={r.text} className="cb-chat-text leading-[1.65]" /> : (
        <div className="flex flex-col gap-2">
          {overtaken && (
            <Hint tone="warn">
              <div>{t("This reply was changed in the meantime. Your input is not saved yet. It now reads:")}</div>
              <BoardText text={r.text} className="mt-2 max-h-[30vh] overflow-y-auto" />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy} className={ghostSm} onClick={() => change(now())} data-board-load-new>{t("Load new version")}</button>
                <button type="button" disabled={busy || long || !text.trim()} className={ghostSm} onClick={() => save(r.version)} data-board-save-mine>{t("Save my version over it")}</button>
              </div>
            </Hint>
          )}
          <textarea value={text} autoFocus readOnly={busy} aria-label={t("Edit reply")} onChange={(ev) => change({ text: ev.target.value, mentions: [], version: same ? r.version : draft?.version ?? 0 })} className={`${field} max-h-[40vh] min-h-[72px] w-full resize-none leading-relaxed [field-sizing:content]`} />
          <div className="flex items-center justify-end gap-2">
            {long && <span className="mr-auto text-[12px] text-danger">{t("Too long.")}</span>}
            <button type="button" onClick={() => change(null)} className={ghostSm}>{t("Cancel")}</button>
            <button type="button" disabled={busy || long || !text.trim() || same || overtaken} onClick={() => save(draft?.version ?? 0)}
              title={overtaken ? t("Resolve the conflict above first.") : undefined} className={`${primary} disabled:opacity-50`} data-board-reply-save>{t("Save")}</button>
          </div>
        </div>
      )}
      <References refs={r.refs} />
      <Outcome told={told} at={here} />
    </article>
  );
}

// ── The answer ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function Answer({ e, busy, act, told, woken }: { e: BoardEntry; busy: boolean; act: Act; told: Told | null; woken: (made: BoardWritten) => string }) {
  const t = useT();
  const { chatId, board } = useBoardPlace();
  const place = `${e.id}/reply`;
  const [draft, setDraft] = useState(() => readReplyDraft(board.rootId, place) ?? { text: "", mentions: [] as Mention[], version: 0 });
  // What stood here when this answer was begun: a question that comes while somebody writes is not answered by what they write. It is kept with
  // the text, also over a reload or a look at the list; a text without it was begun nobody knows when, so it answers nothing that is open.
  const readAt = draft.text.trim() ? draft.version || 1 : e.version;
  const change = (text: string, mentions: Mention[], version = readAt) => { const next = { text, mentions, version }; setDraft(next); writeBoardDraft(board.rootId, place, text.trim() ? next : null); };
  const mentions = mentionsLeft(draft.text, draft.mentions), way = answerWay(e, mentions, board.members, readAt);
  const long = characters(draft.text) > board.limits.reply, ready = !busy && !long && !way.blocked.length && draft.text.trim() !== "";
  // The questions the server left open are those the answer did not know, also one this page had not heard of yet. Said here at the field:
  // what the page says at its top may be out of sight.
  const [left, setLeft] = useState(false);
  const send = () => {
    if (!ready) return;
    let open = false;
    const said = (made: BoardWritten) => { open = made.entry.asks.length > 0; return woken(made); };
    void act(() => done(addBoardReply(chatId, e.id, draft.text.trim(), mentions.map((m) => m.address), readAt)), said, ANSWER).then((ok) => { if (ok) { change("", []); setLeft(open); } });
  };
  const assignee = way.assignee;
  return (
    <section className="flex min-w-0 flex-col gap-2 border-t border-edge pt-4" aria-label={t("Reply")} data-board-answer>
      {e.asks.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px]" data-board-asks>
          <span className="min-w-0 flex-1 basis-[240px] text-accent">{left && !draft.text.trim() ? t("Still open is what {names} asked while you were writing.", { names: whoNames(e.asks.map((a) => a.who), t) }) : t("A chat waits for your answer.")}</span>
          <button type="button" disabled={busy} onClick={() => { void act(() => changeBoardEntry(chatId, e.id, { answered: true }, e.version), undefined, ANSWER); }} className={ghostSm} data-board-answered>{t("Settle without an answer")}</button>
        </div>
      )}
      {way.later.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-dim" data-board-later>
          <span className="min-w-0 flex-1 basis-[240px]">{t("While you were writing there came a question from {names}. Your answer leaves it open.", { names: whoNames(way.later, t) })}</span>
          <button type="button" disabled={busy} onClick={() => change(draft.text, draft.mentions, e.version)} className={ghostSm} data-board-answer-later>{t("Answer it too")}</button>
        </div>
      )}
      <WordsField above value={draft.text} mentions={draft.mentions} onChange={change} readOnly={busy} onSend={send} label={t("Reply")} placeholder={t("Reply; with @ you reach a chat")}
        className={`${field} max-h-[40vh] min-h-[72px] w-full resize-none leading-relaxed [field-sizing:content]`} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[12px] text-dim">
        <span className="min-w-0 flex-1 basis-[240px]" data-board-way>
          {way.to.length ? t("Goes to: {names}.", { names: whoNames(way.to, t) }) : t("Wakes nobody.")}
          {way.unreachable.length > 0 && ` ${t("In the archive: {names}.", { names: whoNames(way.unreachable, t) })}`}
        </span>
        {way.blocked.length > 0 && <span className="text-danger" data-board-blocked>{t("Cannot be reached: {names}. Take the @ out to send.", { names: whoNames(way.blocked, t) })}</span>}
        {long && <span className="text-danger">{t("Too long.")}</span>}
        {assignee && <button type="button" onClick={() => { const address = `chat:${assignee.chatId}`, label = chatChoices(board.members, t).find((c) => c.address === address)?.label ?? whoName(assignee, t); change(`@${label} ${draft.text}`, [...draft.mentions, { address, label }]); }} className={ghostSm} data-board-wake-assignee>{t("Wake the assignee")}</button>}
        <button type="button" disabled={!ready} onClick={send} className={`${primary} disabled:opacity-50`} data-board-send>{t("Reply")}</button>
      </div>
      <Outcome told={told} at={ANSWER} />
    </section>
  );
}

// ── The versions ────────────────────────────────────────────────────────────────────────────────────────────────────────
function History({ entry: e, writable, busy, act, told }: { entry: BoardEntry; writable: boolean; busy: boolean; act: Act; told: Told | null }) {
  const t = useT();
  const { chatId, board } = useBoardPlace();
  const read = useRead(`${chatId}|${e.id}|${board.version}`, () => loadBoardHistory(chatId, e.id), `${chatId}|${e.id}`);
  const [open, setOpen] = useState<number | null>(null);
  const history = read.value ?? read.old;
  if (!history) return read.reason ? <Unread of={read} name="board-history" /> : <Loading />;
  const name = (raw: unknown, as: "by" | "to") => { const who = normBoardWho(raw); return who ? whoName(who, t, as) : ""; };
  const gone = new Set(e.replies.filter((r) => r.deleted).map((r) => r.n));
  return (
    <div className="flex min-w-0 flex-col" data-board-history>
      {historyRows(history).map((row, i) => {
        if (row.kind === "event") return (
          <div key={i} className="flex min-w-0 flex-wrap gap-x-1.5 border-t border-edge py-2.5 text-[12.5px] text-dim first:border-t-0" data-board-event={row.event.kind}>
            <span className="text-fg">{whoName(row.event.by, t)}</span><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{eventText(row.event, name, t)}</span><When at={row.at} />
          </div>
        );
        const v = row.version, shown = open === v.version;
        return (
          <div key={i} className="border-t border-edge py-2.5 text-[12.5px] first:border-t-0" data-board-version={v.version}>
            <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? null : v.version)} className="flex w-full min-w-0 items-center gap-1.5 text-left text-dim transition-colors hover:text-fg">
              <span className="text-fg">{whoName(v.by, t)}</span>
              <span className="min-w-0 flex-1 truncate">{v.replyN ? t("Reply {n}", { n: v.replyN }) : t("Title and text")}{v.words === "human" ? ` · ${t("in your words")}` : ""}{row.now && !gone.has(v.replyN ?? 0) ? ` · ${t("applies now")}` : ""}</span>
              <When at={v.at} /><Chevron open={shown} size={11} />
            </button>
            {shown && (
              <div className="mt-2 flex min-w-0 flex-col items-start gap-3">
                <div className="min-w-0 max-w-full text-[13.5px] leading-relaxed">{v.title !== null && <div className="mb-1 font-semibold [overflow-wrap:anywhere]">{v.title}</div>}{v.text ? <BoardText text={v.text} /> : <span className="text-dim">{t("(no text)")}</span>}</div>
                {writable && !row.now && !gone.has(v.replyN ?? 0) && (
                  <button type="button" disabled={busy} className={ghostSm} data-board-bring-back
                    onClick={() => { void act(() => (v.replyN ? done(restoreBoardReply(chatId, e.id, v.replyN, v.version)) : restoreBoardWording(chatId, e.id, v.version, e.version)), () => t("Brought back as a new version."), `version ${v.version}`); }}>{t("Bring back this version")}</button>
                )}
              </div>
            )}
            {told?.at === `version ${v.version}` && <div className="mt-2"><Outcome told={told} at={told.at} /></div>}
          </div>
        );
      })}
    </div>
  );
}
