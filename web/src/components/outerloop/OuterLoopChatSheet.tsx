"use client";

import { useEffect, useRef, useState } from "react";
import {
  outerLoopInventory, outerLoopChat, outerLoopChatActive, outerLoopChatNotes, deleteOuterLoop, subscribeGlobalEvents,
  type OuterLoopInventory, type OuterLoopChatAgent, type OuterLoopChatState, type OuterLoopNote,
} from "@/lib/api";
import { ghostSm, Hint, Loading, Menu, MenuEntry, Modal, Toggle, Unread, StateMark } from "@/components/CbKit";
import { useConfirm } from "@/components/Prompts";
import { dateLocale, useT } from "@/lib/i18n";
import type { Room } from "@/lib/modal-room";
import { useRead } from "@/lib/useRead";
import { OuterLoopEditor } from "@/components/outerloop/OuterLoopEditor";
import { fixedName, originName, runError, sourceText, ineffectiveText, stateName } from "@/components/outerloop/outerLoopText";

// The outer loop "chat info": a sheet from the ⋯ menu of the Coding chat header (chat/ChatStage.tsx). The web has no other chat info; a
// sheet of its own instead of a section in a foreign view.
//
//  · Agents: per available agent a switch for THIS chat (row on/off, three-valued with "no row") and the reason of the state (`source`).
//    Locked where the server says it cannot be switched (ineffective, archived, …). The fixed ones carry their role as an accent mark
//    ("Summarizer", "Agenda keeper").
//  · Create and edit chat-own agents — only the human creates them, via the same editor.
//  · Notes: read-only, newest first, an unlimited history ("more" pages via `before`).
// No stop button: a run ends by itself; it is aborted by deleting.

const time = (ms: number) => new Date(ms).toLocaleString(dateLocale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function Marker({ children, tone = "dim" }: { children: React.ReactNode; tone?: "dim" | "accent" | "warn" }) {
  if (tone !== "dim" && tone !== "accent") return <StateMark tone={tone}>{children}</StateMark>;
  const color = { dim: "bg-edge text-dim", accent: "bg-accent/12 text-accent" }[tone];
  return <span className={`shrink-0 rounded-full px-1.5 py-[1px] text-[10.5px] font-semibold ${color}`}>{children}</span>;
}

export function OuterLoopChatSheet({ chatId, workspaceId, onClose }: { chatId: string; workspaceId: string; onClose: () => void }) {
  const t = useT();
  const own = useRef<Room | null>(null), question = useConfirm(own);
  const statusRead = useRead<OuterLoopChatState>(chatId, () => outerLoopChat(chatId));
  const [filter, setFilter] = useState("");
  const notesRead = useRead<{ items: OuterLoopNote[]; additional: boolean }>(`${chatId} ${filter}`, () => outerLoopChatNotes(chatId, { agentId: filter || null, limit: 20 }), chatId);
  const { value: status, load } = statusRead, loadNotes = notesRead.load;
  const { items: notes, additional } = notesRead.value ?? notesRead.old ?? { items: null, additional: false };
  const [err, setErr] = useState("");
  const [toggles, setToggles] = useState<string | null>(null);
  // The catalog for the editor comes only when it is needed (most people open the sheet to read).
  const [inventory, setInventory] = useState<OuterLoopInventory | null>(null);
  const [editor, setEditor] = useState<{ agentId: string | null } | null>(null);

  // A run on this chat changes state ⇒ reload state and notes (the note is created at the end of the run).
  useEffect(() => subscribeGlobalEvents((evt) => {
    if (evt.type === "outer_loop" && String(evt.chatId ?? "") === chatId) { void load(); void loadNotes(); }
  }), [chatId, load, loadNotes]);

  async function more() {
    if (!notes?.length) return;
    try {
      const n = await outerLoopChatNotes(chatId, { agentId: filter || null, limit: 20, before: notes[notes.length - 1].id });
      notesRead.change((r) => ({ items: [...r.items, ...n.items.filter((x) => !r.items.some((y) => y.id === x.id))], additional: n.additional }));
    } catch (e) { setErr((e as Error).message); }
  }

  async function toggle(a: OuterLoopChatAgent) {
    setToggles(a.id); setErr("");
    try { await outerLoopChatActive(chatId, a.id, !a.active); await load(); }
    catch (e) { setErr((e as Error).message); }
    finally { setToggles(null); }
  }

  async function openEditor(agentId: string | null) {
    setErr("");
    try {
      const b = inventory ?? await outerLoopInventory(workspaceId);
      setInventory(b);
      setEditor({ agentId });
    } catch (e) { setErr((e as Error).message); }
  }

  async function erase(a: OuterLoopChatAgent) {
    if (!(await question(t("Delete outer-loop agent “{name}”? Its notes and runs go with it.", { name: a.name }), { ok: t("Delete"), danger: true }))) return;
    try { await deleteOuterLoop(workspaceId, a.id); await load(); await loadNotes(); }
    catch (e) { setErr((e as Error).message); }
  }

  const editorAgent = editor?.agentId ? inventory?.items.find((x) => x.id === editor.agentId) ?? null : null;
  // The error of the last run: red, except an intended end (agenda keeper: abort at the turn, deferral in a busy chat) — that
  // shows calmly with its own text (`runError`). One line; the whole text in the tooltip.
  const errorOf = (a: OuterLoopChatAgent) => {
    const f = a.lastRun ? runError(a.lastRun, t) : null;
    return f && (
      <div title={f.text} className={`mt-0.5 truncate text-[11.5px] ${f.quiet ? "text-dim" : "text-danger"}`} data-outerloop-run-error={f.quiet ? "quiet" : "error"}>{f.text}</div>
    );
  };
  // The state as one dot in front of the name: running pulses, a failed last run is red, on is green, off is a ring.
  const dotOf = (a: OuterLoopChatAgent) => {
    const failed = !!a.lastRun && runError(a.lastRun, t)?.quiet === false;
    const tone = a.running ? "bg-accent animate-pulse" : failed ? "bg-danger" : a.active && a.effective ? "bg-ok" : "border border-dim/60";
    const name = a.running ? t("running") : failed ? t("Error") : a.active && a.effective ? t("On") : t("Off");
    return <span aria-label={name} title={name} className={`mt-[7px] h-[7px] w-[7px] shrink-0 rounded-full ${tone}`} />;
  };

  // The editor INSTEAD of the sheet, not over it: two sheets would both listen to Escape and close together.
  if (editor && inventory && (editor.agentId === null || editorAgent)) {
    return (
      <OuterLoopEditor
        workspaceId={workspaceId}
        inventory={inventory}
        agent={editorAgent}
        fresh={editor.agentId === null ? { origin: "chat", chatId } : undefined}
        onClose={() => { setEditor(null); void load(); }}
        onSaved={() => { outerLoopInventory(workspaceId).then(setInventory).catch((e) => setErr((e as Error).message)); }}
      />
    );
  }

  return (
    <Modal own={own} onClose={onClose} width={600} label={t("Outer loop")} className="h-[min(640px,100%)] p-0">
      {/* Fixed head and agents, only the notes scroll: the sheet keeps its height however many notes there are. */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 px-6 pt-5" data-outerloop-chat={chatId}>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold tracking-tight">{t("Outer loop")}</h2>
            <p className="mt-0.5 text-[12px] text-dim">{t("Background agents watching this chat. Only the summarizer's notes reach other agents.")}</p>
          </div>
          <button type="button" onClick={onClose} title={t("Close")} aria-label={t("Close")}
            className="-mr-1.5 -mt-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-dim transition-colors hover:bg-hover hover:text-fg">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        {err && <Hint tone="danger">{err}</Hint>}
        {!status && !statusRead.reason && <Loading />}
        <Unread of={statusRead} name="outer-loop" />
        {status && !status.targetChat && (
          <Hint tone="warn">{status.reason || t("This chat is not a target of the outer loop — it observes regular coding chats.")}</Hint>
        )}

        {status && (
          <section className="flex shrink-0 flex-col gap-1">
            <div className="flex h-7 items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-dim">{t("Agents")}</span>
              <span className="flex-1" />
              {status.targetChat && <button type="button" onClick={() => { void openEditor(null); }} className={ghostSm} data-outerloop-chat-new="">{t("+ Own agent")}</button>}
            </div>
            <div className="-mx-2 flex flex-col">
              {status.agents.length === 0 && <div className="px-2 py-2 text-[12.5px] text-dim">{t("No outer-loop agent is available here.")}</div>}
              {status.agents.map((a) => (
                <div key={a.id} data-outerloop-chat-agent={a.id}
                  title={[sourceText(a.source, t), a.active && a.since ? t("since {time}", { time: time(a.since) }) : ""].filter(Boolean).join(" · ")}
                  className="flex items-start gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-hover/60">
                  {dotOf(a)}
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`min-w-0 truncate text-[13.5px] font-medium ${a.active ? "" : "text-dim"}`}>{a.name}</span>
                      {a.summarizer || a.agendaKeeper || a.timeline ? <Marker tone="accent">{fixedName(a, t)}</Marker> : <Marker>{originName(a.origin, t)}</Marker>}
                      {!a.effective && <Marker tone="warn">{ineffectiveText(a.ineffectiveReason, t) || t("off")}</Marker>}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-dim">
                      {sourceText(a.source, t)}
                      {a.lastRun ? ` · ${t("last run {time}, {state}", { time: time(a.lastRun.startedAt), state: stateName(a.lastRun.state, t) })}` : ""}
                    </div>
                    {errorOf(a)}
                  </div>
                  <div className="flex shrink-0 items-center gap-1 pt-0.5">
                    {a.origin === "chat" && (
                      <Menu label={t("More")} silent>
                        <MenuEntry label={t("Edit")} onClick={() => { void openEditor(a.id); }} />
                        <MenuEntry label={t("Delete")} onClick={() => { void erase(a); }} danger />
                      </Menu>
                    )}
                    <Toggle on={a.active} disabled={!a.toggleable || toggles === a.id} onClick={() => { void toggle(a); }}
                      title={!a.toggleable ? sourceText(a.source, t) : a.active ? t("On for this chat — click to switch off") : t("Off for this chat — click to switch on")} />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="-mx-6 flex min-h-0 flex-1 flex-col border-t border-edge/60">
          <div className="flex h-11 shrink-0 items-center gap-2 px-6">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-dim">{t("Notes")}</span>
            <span className="flex-1" />
            {status && status.agents.length > 1 && (
              // The filter as chips: one click instead of a dropdown, and the choice stays visible.
              <div role="radiogroup" aria-label={t("Notes by")} className="flex min-w-0 flex-wrap justify-end gap-1">
                {[{ id: "", name: t("All") }, ...status.agents.map((a) => ({ id: a.id, name: a.name }))].map((c) => (
                  <button key={c.id || "all"} type="button" role="radio" aria-checked={filter === c.id} onClick={() => setFilter(c.id)}
                    className={`rounded-full px-2.5 py-[3px] text-[11.5px] transition-colors ${filter === c.id ? "bg-fg/10 text-fg" : "text-dim hover:bg-hover hover:text-fg"}`}
                    data-outerloop-notes-filter={c.id}>
                    {c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          {!notes && !notesRead.reason && <Loading />}
          <Unread of={notesRead} name="outer-loop-notes" className="px-6" />
          {notes && (
            <ol className="min-h-0 flex-1 overflow-y-auto px-6 pb-5" data-outerloop-notes="">
              {notesRead.value?.items.length === 0 && <li className="py-2 text-[12.5px] text-dim">{t("No note on this chat yet.")}</li>}
              {notes.map((n) => <NoteRow key={n.id} name={n.agentName || status?.agents.find((a) => a.id === n.agentId)?.name || t("(deleted agent)")} at={n.at} text={n.text} />)}
            </ol>
          )}
          {additional && <div className="shrink-0 px-6 pb-4"><button type="button" onClick={() => { void more(); }} className={ghostSm}>{t("Load more")}</button></div>}
        </section>
      </div>
    </Modal>
  );
}

// One note on a quiet timeline: a rail with a dot, the author and time small above, the text below. Long notes stay at two
// lines until clicked.
function NoteRow({ name, at, text }: { name: string; at: number; text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const long = text.length > 160 || text.split("\n").length > 2;
  return (
    <li className="group relative pb-3 pl-5 last:pb-0">
      <span aria-hidden className="absolute bottom-0 left-[3px] top-[14px] w-px bg-edge group-last:hidden" />
      <span aria-hidden className="absolute left-0 top-[6px] h-[7px] w-[7px] rounded-full border border-dim/60 bg-panel" />
      <div className="flex items-baseline gap-2 text-[11.5px]">
        <span className="font-medium text-fg/85">{name}</span>
        <span className="tabular-nums text-dim">{time(at)}</span>
      </div>
      <p className={`mt-0.5 whitespace-pre-wrap text-[12.5px] leading-snug text-fg/90 ${long && !open ? "line-clamp-2" : ""}`}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-0.5 text-[11.5px] text-dim hover:text-fg">
          {open ? t("Show less") : t("Show more")}
        </button>
      )}
    </li>
  );
}
