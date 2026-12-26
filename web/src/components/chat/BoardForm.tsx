"use client";

// The sheet in which the person writes an entry of the board or changes one. What is typed is remembered per root and entry
// (lib/board-draft.ts): closing the sheet keeps it, "Discard" and saving remove it. Sent is only what was changed (lib/board.ts `changeOf`),
// against the version it was made on; a conflict (409) offers both ways, as with the instructions (components/AgentInstructions.tsx).
import { useEffect, useRef, useState } from "react";
import { Chevron, Hint, Menu, MenuEntry, Modal, RemoveButton, Segments, Toggle, field, ghost, ghostSm, primary, quietDanger } from "@/components/CbKit";
import { Which, WordsField, errorText, useBoardPlace } from "@/components/chat/BoardParts";
import { BOARD_STATUSES, changeBoardEntry, createBoardEntry, type BoardChange, type BoardEntry, type BoardHead, type BoardStatus, type BoardWho, type BoardWritten } from "@/lib/api";
import {
  BOARD_STATUS_WORD, EMPTY_FORM, added, addressOf, assigned, changeOf, characters, chatChoices, formOf, isUnchanged, possiblePrerequisites, tagKey, tooMuch, whoName, type EntryForm,
} from "@/lib/board";
import { readEntryDraft, writeBoardDraft, type EntryDraft } from "@/lib/board-draft";
import { dateLocale, useT } from "@/lib/i18n";

const LAB = "text-[11px] font-semibold uppercase tracking-wider text-dim";
export const CAPSULE = "flex max-w-full items-center gap-1.5 rounded-full bg-bg px-2.5 py-1 text-[12px] font-medium text-fg transition-colors hover:bg-hover aria-expanded:bg-hover";
/** A menu that scrolls in itself: a tree has many chats, a board many tasks. */
export const Long = ({ children }: { children: React.ReactNode }) => <div className="max-h-[300px] overflow-y-auto">{children}</div>;

/** Who has the task: nobody, the person, or a chat of the tree that is not in the archive; who has it now stands there in any case. */
export function AssigneeMenu({ value, now, disabled, onChoose }: { value: string; now: BoardWho | null; disabled?: boolean; onChoose: (address: string) => void }) {
  const t = useT();
  const { board } = useBoardPlace();
  const choices = [
    { address: "", label: t("Nobody"), which: "" }, { address: "human", label: t("You"), which: "" }, ...chatChoices(board.members, t).filter((m) => !m.archived),
  ];
  const shown = choices.find((c) => c.address === value)?.label ?? (now && addressOf(now) === value ? `${whoName(now, t)}${now.archived ? ` (${t("Archived")})` : ""}` : t("A chat that left the tree"));
  if (disabled) return <span className="px-0.5 text-[12px]" data-board-assignee>{shown}</span>;
  return (
    <Menu label={`${t("Assignee")}: ${shown}`} alignment="left" shrinks width={240} button={{ className: CAPSULE, data: { "data-board-assignee": "" }, content: <><span className="min-w-0 truncate">{shown}</span><Chevron open={false} size={11} /></> }}>
      <Long>{choices.map((c) => <MenuEntry key={c.address} label={c.label} right={<Which of={c} />} selected={c.address === value} onClick={() => onChoose(c.address)} data={{ "data-board-assign": c.address }} />)}</Long>
    </Menu>
  );
}

function Counted({ label, n, max, children }: { label: string; n: number; max: number; children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-col gap-1">
      <span className="flex items-baseline justify-between gap-2">
        <span className={LAB}>{label}</span>
        <span className={`text-[11px] tabular-nums ${n > max ? "text-danger" : "text-dim"}`}>{n.toLocaleString(dateLocale())} / {max.toLocaleString(dateLocale())}</span>
      </span>
      {children}
    </div>
  );
}
const Chip = ({ children, label, onRemove }: { children: React.ReactNode; label: string; onRemove: () => void }) => (
  <span className="flex min-w-0 max-w-full items-center gap-1 rounded-full bg-bg py-0.5 pl-2.5 pr-1 text-[12px]"><span className="min-w-0 truncate">{children}</span><RemoveButton label={label} onClick={onRemove} /></span>
);

function TagsField({ tags, known, onChange }: { tags: string[]; known: string[]; onChange: (tags: string[]) => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const add = (more: string) => { onChange(added(tags, more.replace(/,/g, "\n"), tagKey)); setText(""); };
  const others = known.filter((k) => !tags.some((x) => tagKey(x) === tagKey(k))).slice(0, 8);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((x) => <Chip key={x} label={t("Remove {name}", { name: x })} onRemove={() => onChange(tags.filter((y) => y !== x))}>{x}</Chip>)}
        <input value={text} aria-label={t("Add a tag")} placeholder={t("Add a tag")} className={`${field} min-w-[140px] flex-1`} data-board-tag-input
          onChange={(e) => (/,/.test(e.target.value) ? add(e.target.value) : setText(e.target.value))}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); add(text); } }} onBlur={() => { if (text.trim()) add(text); }} />
      </div>
      {others.length > 0 && <div className="flex flex-wrap gap-1.5">{others.map((k) => <button key={k} type="button" onClick={() => add(k)} className={ghostSm}>+ {k}</button>)}</div>}
    </div>
  );
}
function RefsField({ refs, onChange }: { refs: string[]; onChange: (refs: string[]) => void }) {
  const t = useT();
  const [text, setText] = useState(refs.join("\n"));
  return <textarea value={text} rows={2} spellCheck={false} aria-label={t("References")} placeholder={t("One per line: a path, an address, b3")} data-board-refs-input
    onChange={(e) => { setText(e.target.value); onChange(added([], e.target.value)); }} className={`${field} w-full resize-none font-mono text-[12.5px] leading-relaxed [field-sizing:content]`} />;
}

export function BoardForm({ entry, onClose, onSaved }: {
  /** `null` = a new one. */
  entry: BoardEntry | null;
  onClose: () => void;
  onSaved: (made: BoardWritten, change: BoardChange) => void;
}) {
  const t = useT();
  const { board, chatId } = useBoardPlace();
  const place = entry?.id ?? "new", limits = board.limits;
  const fresh = (e: BoardEntry | null): EntryDraft => ({ form: e ? formOf(e) : EMPTY_FORM, base: e ? formOf(e) : EMPTY_FORM, version: e?.version ?? 0 });
  const [draft, setDraft] = useState<EntryDraft>(() => readEntryDraft(board.rootId, place) ?? fresh(entry));
  const [conflict, setConflict] = useState<{ entry: BoardEntry; said: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0); // the fields that keep a text of their own begin anew
  const { form, base } = draft;
  const unchanged = isUnchanged(base, form), wrong = tooMuch(form, limits);
  // Remembered as it is typed, not on closing: a reload does not ask. Saved, it must not come back with the last render.
  const saved = useRef(false);
  useEffect(() => { if (!saved.current) writeBoardDraft(board.rootId, place, unchanged ? null : draft); }, [draft, unchanged, board.rootId, place]);
  const set = (part: Partial<EntryForm>) => setDraft((d) => ({ ...d, form: { ...d.form, ...part } }));
  const begin = (e: BoardEntry | null) => { setDraft(fresh(e)); setConflict(null); setError(""); setRound((r) => r + 1); };

  async function save(version: number) {
    setBusy(true);
    setError("");
    const change = changeOf(base, form);
    try {
      const r = entry ? await changeBoardEntry(chatId, entry.id, change, version) : { ok: true as const, value: await createBoardEntry(chatId, { ...change, title: form.title.trim() }) };
      if (r.ok) {
        saved.current = true;
        writeBoardDraft(board.rootId, place, null);
        onSaved(r.value, change);
        return;
      }
      if (r.conflict) setConflict({ entry: r.conflict, said: r.said }); else setError(t("Changed in the meantime. Close this and open the entry again; what you typed stays."));
    } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }
  const statusItems = [...(base.status ? [] : [{ key: "", label: t("No task") }]), ...BOARD_STATUSES.map((s) => ({ key: s as string, label: t(BOARD_STATUS_WORD[s].word), data: { "data-board-form-status": s } }))];
  const titles = new Map(board.entries.map((e) => [e.id, e.title]));
  const waitable: BoardHead[] = possiblePrerequisites(entry?.id ?? null, board.entries).filter((e) => !form.after.includes(e.id));
  const heading = entry ? t("Edit entry") : t("New entry");
  return (
    <Modal onClose={onClose} width={720} className="p-0" label={heading}>
      {/* Locked while it is saved: with the answer the sheet and its draft go, and what was typed since would go with them. */}
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4 px-6 pb-5 pt-6" data-board-form>
        <h2 className="text-[15px] font-semibold tracking-tight">{heading}</h2>
        {conflict && (
          <Hint tone="warn">
            <div>{conflict.said} {t("Your input is not saved yet.")}</div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={ghostSm} onClick={() => begin(conflict.entry)} data-board-load-new>{t("Load new version")}</button>
              <button type="button" className={ghostSm} onClick={() => { const v = conflict.entry.version; setConflict(null); void save(v); }} data-board-save-mine>{t("Save my version over it")}</button>
            </div>
          </Hint>
        )}
        <Counted label={t("Title")} n={characters(form.title)} max={limits.title}>
          <input value={form.title} onChange={(e) => set({ title: e.target.value })} aria-label={t("Title")} autoFocus={!entry} className={`${field} w-full`} data-board-title-input />
        </Counted>
        <Counted label={t("Text")} n={characters(form.text)} max={limits.text}>
          <WordsField value={form.text} mentions={form.mentions} onChange={(text, mentions) => set({ text, mentions })} label={t("Text")} placeholder={t("Markdown. With @ you reach a chat at once.")}
            className={`${field} max-h-[42vh] min-h-[150px] w-full resize-none leading-relaxed [field-sizing:content]`} />
        </Counted>
        {entry && entry.words !== "human" && (
          <div className="flex items-start gap-3 text-[12.5px]">
            <Toggle on={form.ownWords} onClick={() => set({ ownWords: !form.ownWords })} title={t("This version counts as my words")} />
            <div className="min-w-0"><div>{t("This version counts as my words")}</div><p className="mt-0.5 text-[12px] leading-relaxed text-dim">{t("Then every chat takes title and text as said by you. Otherwise they stay the words of a chat, also after your change.")}</p></div>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <span className={LAB}>{t("Task")}</span>
          <div className="flex flex-wrap items-center gap-2">
            <Segments label={t("Status")} items={statusItems} value={form.status ?? ""} onChange={(k) => (k ? set({ status: k as BoardStatus }) : set({ status: null, assignee: "" }))} />
            <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-dim">{t("Assignee")} <AssigneeMenu value={form.assignee} now={entry?.assignee ?? null} onChoose={(a) => setDraft((d) => ({ ...d, form: assigned(d.form, a) }))} /></span>
          </div>
        </div>
        {(waitable.length > 0 || form.after.length > 0) && (
          <div className="flex flex-col gap-1.5">
            <span className={LAB}>{t("Waits for")}</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {form.after.map((id) => <Chip key={id} label={t("Remove {name}", { name: id })} onRemove={() => set({ after: form.after.filter((x) => x !== id) })}>{id}{titles.has(id) ? ` · ${titles.get(id)}` : ""}</Chip>)}
              {waitable.length > 0 && (
                <Menu label={t("Add a task")} alignment="left" width={320} button={{ className: ghostSm, content: `+ ${t("Task")}`, data: { "data-board-add-task": "" } }}>
                  <Long>{waitable.map((e) => <MenuEntry key={e.id} label={`${e.id} · ${e.title}`} right={null} onClick={() => set({ after: [...form.after, e.id] })} />)}</Long>
                </Menu>
              )}
            </div>
          </div>
        )}
        <div className="flex flex-col gap-1.5"><span className={LAB}>{t("Tags")}</span><TagsField key={round} tags={form.tags} known={board.tags} onChange={(tags) => set({ tags })} /></div>
        <div className="flex flex-col gap-1.5"><span className={LAB}>{t("References")}</span><RefsField key={round} refs={form.refs} onChange={(refs) => set({ refs })} /></div>
        <div className="flex items-start gap-3 text-[12.5px]">
          <Toggle on={form.pinned} onClick={() => set({ pinned: !form.pinned })} title={t("Pinned")} />
          <div className="min-w-0"><div>{t("Pinned")}</div><p className="mt-0.5 text-[12px] leading-relaxed text-dim">{t("Every chat of the tree gets it in full, also one that starts later. The place for rules.")}</p></div>
        </div>
      </fieldset>
      <div className="sticky bottom-0 flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-edge bg-inherit px-6 py-4">
        {error ? <span role="alert" className="min-w-0 flex-1 text-[12px] text-danger [overflow-wrap:anywhere]">{error}</span>
          : wrong.length > 0 ? <span className="min-w-0 flex-1 text-[12px] text-danger">{wrong.includes("title") || wrong.includes("text") ? t("Too long.") : t("Too many tags, references or tasks, or one of them is too long.")}</span>
          : !unchanged && <button type="button" onClick={() => begin(entry)} disabled={busy} className={`${quietDanger} mr-auto`} data-board-discard>{t("Discard")}</button>}
        <button type="button" onClick={onClose} className={ghost}>{t("Close")}</button>
        <button type="button" onClick={() => void save(draft.version)} disabled={busy || !form.title.trim() || wrong.length > 0 || unchanged || !!conflict} className={`${primary} disabled:opacity-50`}
          title={conflict ? t("Resolve the conflict above first.") : undefined} data-board-save>{busy ? t("Saving…") : entry ? t("Save") : t("Create")}</button>
      </div>
    </Modal>
  );
}
