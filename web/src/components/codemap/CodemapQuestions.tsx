"use client";

// Questions about the code map (spec "Fragen zur Codekarte", FK1–FK16), the two faces of the mini chat:
//   - `QuestionField`: collapsed, a slim field at the bottom centre over the map ("Ask about the code…", ⌘L); typing shows matching
//     old threads (FK5), Enter opens the column and asks;
//   - `QuestionsColumn`: open, the right column that shares the flow sheet's place as the tab "Questions" (CodemapView). At the top
//     the model and effort (FK8) and the instance (FK9), the collapsible thread list (FK4: search, pin, rename, archive, delete only
//     from the archive, a function filter from the box mark FK13), below it the open thread (answers with references FK12, the grey
//     mark "Code changed since" FK3, "Take into the chat" FK2) and the field with its context chips (FK7).
// Quiet on purpose: hierarchy by weight, brightness and spacing; the accent only on the send button and the references.
import { useEffect, useMemo, useRef, useState } from "react";
import { Unread, menuRow, popSurface } from "@/components/CbKit";
import { ModelChoice } from "@/components/ModelChoice";
import { Markdown, MarkdownReferenceContext, type MarkdownReferences } from "@/components/Markdown";
import type { QuestionChip, QuestionThread } from "@/lib/api";
import { chipKey, handoverDraft, instanceName, recentThreads, suggestThreads } from "@/lib/codemap-questions";
import { effortEntries, effortPicker, type EffortCatalog } from "@/lib/effort";
import { relativeTime } from "@/lib/git-card";
import { useLang } from "@/lib/i18n";
import type { QuestionsState } from "@/components/codemap/questionsData";

type T = (key: string, params?: Record<string, string | number>) => string;
const ago = (iso: string, lang: string): string => { const ms = Date.parse(iso); return Number.isFinite(ms) ? relativeTime(ms, Date.now(), lang) : ""; };
const chipText = (c: QuestionChip): string => (c.kind === "function" ? c.label : c.kind === "file" ? c.label : c.label);
const chipTitle = (c: QuestionChip): string => (c.kind === "function" ? `${c.file}:${c.line}${c.detail ? `\n${c.detail}` : ""}` : c.kind === "file" ? c.file : c.ids.join(" › "));

/** The old threads that match what is typed (FK5): a list above the field; a pick opens the thread, Enter still asks anew. */
function Suggestions({ t, list, onPick, className }: { t: T; list: QuestionThread[]; onPick: (id: string) => void; className: string }) {
  if (!list.length) return null;
  return (
    <div className={`${popSurface} ${className} p-1.5`} role="listbox" aria-label={t("Asked before")} data-codemap-suggestions>
      <div className="px-2 pb-1 pt-0.5 text-[11px] text-dim">{t("Asked before")}</div>
      {list.map((s) => (
        <button key={s.id} type="button" role="option" aria-selected={false} className={`${menuRow} w-full`} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(s.id)} data-codemap-suggestion={s.id}>
          <span className="min-w-0 truncate text-fg">{s.title || s.preview}</span>
          {s.stale && <span className="ml-auto shrink-0 pl-2 text-[11px] text-dim">{t("Code changed since")}</span>}
        </button>
      ))}
    </div>
  );
}

/** FK6, collapsed: the slim field at the bottom centre. */
export function QuestionField({ t, draft, setDraft, context, threads, onOpen, onAsk, onFocus, inputRef, selection = null, area, dock = null, onPickRecent }: {
  t: T; draft: string; setDraft: (v: string) => void; context: QuestionChip[]; threads: QuestionThread[];
  onOpen: (threadId: string | null) => void; onAsk: () => void; onFocus: () => void; inputRef: React.RefObject<HTMLInputElement | null>;
  /** The selected box: its place and actions ("Open in code", "What depends on this?") stand in the field — one bar, not two. */
  selection?: { place: string; actions: React.ReactNode } | null;
  /** The free strip of the map at the bottom (left and right insets): beside an open panel or the flow sheet. */
  area: { left: string; right: string };
  /** The chat over the field: a question asked here answers in it, follow-ups go on in it (CodemapView). Mounted while a thread is
   *  open, shown while `open` — so it slides out as smoothly as it slid in. */
  dock?: DockProps | null;
  /** A thread from the recent list (hover over the bubble): opens in the chat over the field. */
  onPickRecent: (threadId: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const docked = Boolean(dock?.open);
  const recent = useMemo(() => recentThreads(threads), [threads]);
  const showRecent = recentOpen && recent.length > 0;
  const hits = useMemo(() => (focused && !docked && !showRecent ? suggestThreads(threads, draft, context) : []), [focused, docked, showRecent, threads, draft, context]);
  const tall = Boolean(selection) || docked || showRecent;
  return (
    <div className="pointer-events-none absolute bottom-3 z-20 flex justify-center" style={{ left: area.left, right: area.right }} data-codemap-ask-strip>
    <div className={`pointer-events-auto relative ${tall ? "w-[min(600px,100%)]" : "w-[min(460px,100%)]"} min-w-60 transition-[width] duration-200 ease-out`} onPointerDown={(e) => e.stopPropagation()} onMouseLeave={() => setRecentOpen(false)} data-codemap-ask-field={selection ? "selection" : "plain"}>
      <Suggestions t={t} list={hits} onPick={(id) => onOpen(id)} className="absolute bottom-[calc(100%+6px)] left-0 right-0" />
      {/* One card, top to bottom: the recent threads (hover over the bubble), the chat, the selection's head, the field — each part
          slides in and out inside it, joined by hairlines, so nothing floats apart from the composer. */}
      {/* One radius in both shapes: about half the single row's height, so the field reads as a pill and the tall card keeps the
          same corners — a change of radius (9999px → 18px) only showed at the end of the slide, as a jump. */}
      <div className="cb-pop overflow-hidden rounded-[20px]" data-codemap-ask-card>
        <Slide open={showRecent} data="recent">
          <div className="border-b border-edge/60 p-1.5" role="listbox" aria-label={t("Recent questions")} data-codemap-recent>
            <div className="px-2 pb-1 pt-0.5 text-[11px] text-dim">{t("Recent questions")}</div>
            {recent.map((r) => (
              <button key={r.id} type="button" role="option" aria-selected={dock?.q.openId === r.id} className={`${menuRow} w-full`} onClick={() => { setRecentOpen(false); onPickRecent(r.id); }} data-codemap-recent-row={r.id}>
                <span className="min-w-0 truncate text-fg">{r.title || r.preview}</span>
                {r.running ? <span className="cb-cm-pulse ml-auto shrink-0 pl-2 text-[11px] text-dim">{t("Answering…")}</span>
                  : r.stale ? <span className="ml-auto shrink-0 pl-2 text-[11px] text-dim">{t("Code changed since")}</span> : null}
              </button>
            ))}
          </div>
        </Slide>
        {dock && <Slide open={docked} data="dock"><DockedChat t={t} {...dock} /></Slide>}
        {selection && (
          <div className="flex items-center gap-2 border-b border-edge/60 py-1 pl-3.5 pr-1.5" data-codemap-ask-head>
            <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={selection.place} data-codemap-ask-place>
              <span className="text-dim">{selection.place.slice(0, selection.place.lastIndexOf("/") + 1)}</span><span className="text-fg/85">{selection.place.slice(selection.place.lastIndexOf("/") + 1)}</span>
            </span>
            <div className="flex shrink-0 items-center gap-0.5">{selection.actions}</div>
          </div>
        )}
        <form className="flex items-center gap-2 py-1 pl-3.5 pr-1" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onAsk(); else onOpen(null); }}>
          <button type="button" className="-m-1 grid shrink-0 place-items-center rounded-md p-1 text-dim hover:text-fg" onMouseEnter={() => setRecentOpen(true)} onClick={() => setRecentOpen((v) => !v)}
            aria-label={t("Recent questions")} aria-expanded={showRecent} data-codemap-recent-toggle><BubbleIcon /></button>
          <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={docked ? t("Ask a follow-up…") : t("Ask about the code…")} aria-label={t("Ask about the code…")}
            onKeyDown={(e) => { if (e.key === "Escape" && (docked || showRecent)) { e.preventDefault(); e.stopPropagation(); if (showRecent) setRecentOpen(false); else dock?.onClose(); } }}
            onFocus={() => { setFocused(true); onFocus(); }} onBlur={() => setFocused(false)} spellCheck={false}
            className="min-w-0 flex-1 bg-transparent py-1 text-[12.5px] text-fg outline-none placeholder:text-dim" data-codemap-ask-input />
          {context.length > (selection ? 1 : 0) && <span className="shrink-0 text-[11px] tabular-nums text-dim" title={context.map(chipText).join(", ")} data-codemap-ask-count>{t("{n} in context", { n: context.length })}</span>}
          <kbd className="shrink-0 rounded-md px-1.5 font-sans text-[11px] text-dim">⌘L</kbd>
        </form>
      </div>
    </div>
    </div>
  );
}

/** A part of the bottom card that slides open and shut: the row height runs from 0 to its content (grid 0fr → 1fr), so it eases
 *  in and out at any height; shut, it is inert — no focus, no clicks. */
function Slide({ open, data, children }: { open: boolean; data: string; children: React.ReactNode }) {
  return (
    <div className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`} inert={!open} data-codemap-slide={data} data-open={open || undefined}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

type DockProps = { q: QuestionsState; refs: MarkdownReferences | null; onHandover: ((text: string) => void) | null; onClose: () => void; onExpand: () => void; open: boolean };

/** The chat over the bottom field: it grows with the answer while it streams, up to DOCK_MAX, then scrolls; a button (or ⌘L)
 *  moves the thread into the side column, × or Escape puts it away (the thread stays saved). */
const DOCK_MAX = "min(60vh, 520px)";
function DockedChat({ t, q, refs, onHandover, onClose, onExpand }: { t: T } & Omit<DockProps, "open">) {
  const body = useRef<HTMLDivElement>(null);
  const running = q.turns[q.turns.length - 1]?.status === "running";
  const lastAnswer = q.turns[q.turns.length - 1]?.answer ?? "";
  // Follow the answer while it streams: the newest line stays in view once the chat stops growing.
  useEffect(() => { const el = body.current; if (el) el.scrollTop = el.scrollHeight; }, [q.turns.length, lastAnswer.length]);
  return (
    <div className="flex flex-col border-b border-edge/60" style={{ maxHeight: DOCK_MAX }} role="dialog" aria-label={t("Questions")} data-codemap-dock>
      <div className="flex shrink-0 items-center gap-1 border-b border-edge/60 py-1 pl-3.5 pr-1.5" data-codemap-dock-head>
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-fg">{q.opened?.title || q.opened?.preview || t("Question")}</span>
        {q.opened?.stale && <span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-[10.5px] text-dim" title={t("A function this answer rests on changed since.")}>{t("Code changed since")}</span>}
        {running && <button type="button" className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] text-dim hover:bg-hover hover:text-fg" onClick={() => void q.stop()} data-codemap-dock-stop>{t("Stop")}</button>}
        <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-dim hover:bg-hover hover:text-fg" onClick={onExpand} title={t("Open in the side panel (⌘L)")} data-codemap-dock-expand>
          {t("Side panel")}<kbd className="font-sans text-[10.5px] opacity-70">⌘L</kbd>
        </button>
        <button type="button" className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-dim hover:bg-hover hover:text-fg" onClick={onClose} aria-label={t("Close")} title={t("Close")} data-codemap-dock-close>×</button>
      </div>
      <div ref={body} className="min-h-0 overflow-y-auto px-3.5 pb-1 pt-3" data-codemap-dock-body>
        <Turns t={t} q={q} refs={refs} onHandover={onHandover} />
      </div>
    </div>
  );
}

/** The chips of the next question (FK7): removable; "Add the flow" when a flow is open. */
function Chips({ t, chips, onRemove, onAddFlow }: { t: T; chips: QuestionChip[]; onRemove: (key: string) => void; onAddFlow: (() => void) | null }) {
  if (!chips.length && !onAddFlow) return <div className="px-1 pb-1.5 text-[11px] text-dim">{t("Select a box, or ⌥-click boxes to add them as context.")}</div>;
  return (
    <div className="flex flex-wrap items-center gap-1 pb-1.5" data-codemap-chips>
      {chips.map((c) => (
        <span key={chipKey(c)} className="inline-flex max-w-full items-center gap-1 rounded-md bg-hover py-0.5 pl-1.5 pr-0.5 text-[11.5px] text-fg" title={chipTitle(c)} data-codemap-chip={chipKey(c)}>
          <span className="shrink-0 font-mono text-[10px] text-dim">{c.kind === "function" ? "ƒ" : c.kind === "file" ? "▤" : "›"}</span>
          <span className="min-w-0 truncate font-mono">{chipText(c)}</span>
          <button type="button" className="grid h-4 w-4 shrink-0 place-items-center rounded text-dim hover:bg-edge hover:text-fg" onClick={() => onRemove(chipKey(c))} aria-label={t("Remove from the question")} title={t("Remove from the question")}>×</button>
        </span>
      ))}
      {onAddFlow && <button type="button" className="rounded-md px-1.5 py-0.5 text-[11.5px] text-dim hover:bg-hover hover:text-fg" onClick={onAddFlow} data-codemap-chip-flow>{t("+ The open flow")}</button>}
    </div>
  );
}

/** FK8 and FK9: model and effort for the thread (or for new threads), the instance in small print. */
function Head({ t, q, instance }: { t: T; q: QuestionsState; instance: string | null }) {
  const cur = q.opened ? { provider: q.opened.provider, model: q.opened.model, effort: q.opened.effort } : q.prefs;
  const catalog = q.providers as unknown as EffortCatalog;
  const groups = q.providers.filter((p) => p.connected).map((p) => ({ key: p.id, label: p.label, options: p.models.map((m) => ({ value: m.id, label: m.label })) }));
  const levels = q.providers.length && effortPicker(cur.provider, cur.model, catalog, q.globalProvider || "claude") ? effortEntries(cur.provider, cur.model, catalog, cur.effort, null, t, q.globalProvider || "claude") : [];
  const name = instanceName(q.opened ? q.opened.instance : instance);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-edge/60 px-2.5 py-1.5" data-codemap-questions-head>
      <ModelChoice label={t("Model")} value={cur.model} groups={groups} top={[{ value: "", label: t("Provider's default") }]} onChoice={(m, g) => void q.choose({ provider: g?.key ?? cur.provider, model: m, effort: cur.effort })}
        base="inline-flex min-w-0 max-w-44 items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-dim outline-none hover:bg-hover hover:text-fg" data={{ "data-codemap-questions-model": cur.model }} />
      {levels.length > 0 && (
        <select value={cur.effort} onChange={(e) => void q.choose({ ...cur, effort: e.target.value })} aria-label={t("Effort")} title={t("Effort")}
          className="min-w-0 rounded-md bg-transparent px-1 py-0.5 text-[12px] text-dim outline-none hover:bg-hover hover:text-fg" data-codemap-questions-effort>
          {levels.map((w) => <option key={w.id} value={w.id} title={w.marker}>{w.label}</option>)}
        </select>
      )}
      <span className="ml-auto min-w-0 truncate text-[11px] text-dim" title={t("The thread reads this instance")} data-codemap-questions-instance>{name ?? t("Main")}</span>
      <Unread of={q.reads.choice} name="question-choice" className="w-full px-0" />
    </div>
  );
}

/** FK4: the threads of the project. */
function ThreadList({ t, q, lang }: { t: T; q: QuestionsState; lang: string }) {
  const [open, setOpen] = useState(true);
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const lq = q.listQuery;
  return (
    <div className="flex max-h-[42%] shrink-0 flex-col border-b border-edge/60" data-codemap-threads={open ? "open" : "closed"}>
      <div className="flex shrink-0 items-center gap-1 px-2.5 py-1">
        <button type="button" className="flex items-center gap-1 rounded px-1 text-[11.5px] font-medium text-dim hover:text-fg" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <span className={`inline-block transition-transform ${open ? "rotate-90" : ""}`} aria-hidden>›</span>
          {lq.archived ? t("Archive") : t("Threads")}<span className="tabular-nums">{q.reads.threads.value && q.threads.length}</span>
        </button>
        {lq.fn && (
          <span className="inline-flex min-w-0 items-center gap-0.5 rounded-md bg-hover pl-1.5 text-[11px] text-fg" data-codemap-threads-filter>
            <span className="min-w-0 truncate font-mono">{lq.fn.slice(lq.fn.indexOf("#") + 1)}</span>
            <button type="button" className="grid h-4 w-4 place-items-center rounded text-dim hover:text-fg" onClick={() => q.setListQuery({ ...lq, fn: null })} aria-label={t("Show all threads")} title={t("Show all threads")}>×</button>
          </span>
        )}
        <input value={lq.q} onChange={(e) => q.setListQuery({ ...lq, q: e.target.value })} placeholder={t("Search questions and answers")} aria-label={t("Search questions and answers")}
          className="ml-auto w-36 min-w-0 rounded-md bg-transparent px-1.5 py-0.5 text-[11.5px] text-fg outline-none placeholder:text-dim focus:bg-bg" data-codemap-threads-search />
        <button type="button" className={`rounded px-1.5 py-0.5 text-[11px] ${lq.archived ? "bg-hover text-fg" : "text-dim hover:text-fg"}`} aria-pressed={lq.archived} onClick={() => q.setListQuery({ ...lq, archived: !lq.archived })} data-codemap-threads-archive>{t("Archive")}</button>
      </div>
      {open && (
        <div className="min-h-0 overflow-y-auto px-1.5 pb-1.5">
          <Unread of={q.reads.threads} name="questions" className="px-2" />
          {q.reads.threads.value?.length === 0 && <div className="px-2 py-1.5 text-[11.5px] text-dim">{lq.archived ? t("Nothing archived.") : lq.q || lq.fn ? t("No matches") : t("No questions yet.")}</div>}
          {q.threads.map((th) => (
            <div key={th.id} className={`group flex items-center gap-1 rounded-md px-1.5 py-1 ${q.openId === th.id ? "bg-hover" : "hover:bg-hover/60"}`} data-codemap-thread={th.id}>
              {renaming?.id === th.id ? (
                <form className="min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); void q.patch(th.id, { title: renaming.text.trim() || th.title }); setRenaming(null); }}>
                  <input autoFocus value={renaming.text} onChange={(e) => setRenaming({ id: th.id, text: e.target.value })} onBlur={() => setRenaming(null)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setRenaming(null); } }}
                    className="w-full rounded bg-bg px-1 text-[12px] text-fg outline-none" aria-label={t("Rename")} />
                </form>
              ) : (
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left" onClick={() => q.open(th.id)} onDoubleClick={() => setRenaming({ id: th.id, text: th.title })} title={th.preview}>
                  {th.pinned && <PinIcon />}
                  <span className={`min-w-0 truncate text-[12px] ${q.openId === th.id ? "font-medium text-fg" : "text-fg/85"}`}>{th.title || th.preview}</span>
                  {th.running && <span className="cb-cm-pulse h-1.5 w-1.5 shrink-0 rounded-full bg-dim" aria-label={t("Answering…")} />}
                  {th.stale && <span className="shrink-0 text-[10.5px] text-dim" title={t("A function this answer rests on changed since.")} data-codemap-thread-stale>{t("changed")}</span>}
                </button>
              )}
              <span className="shrink-0 text-[10.5px] tabular-nums text-dim group-hover:hidden">{ago(th.updatedAt, lang)}</span>
              <span className="hidden shrink-0 items-center group-hover:flex">
                {!th.archived && <RowBtn label={th.pinned ? t("Unpin") : t("Pin")} onClick={() => void q.patch(th.id, { pinned: !th.pinned })}><PinIcon /></RowBtn>}
                {!th.archived && <RowBtn label={t("Rename")} onClick={() => setRenaming({ id: th.id, text: th.title })}>✎</RowBtn>}
                <RowBtn label={th.archived ? t("Restore") : t("Archive")} onClick={() => void q.patch(th.id, { archived: !th.archived })}>{th.archived ? "↺" : "⌄"}</RowBtn>
                {th.archived && <RowBtn label={t("Delete for good")} onClick={() => { if (window.confirm(t("Delete this thread for good? This cannot be undone."))) void q.remove(th.id); }} data="delete">×</RowBtn>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The open column (FK6): list, thread, field. */
/** The turns of the open thread — the question as the chat's bubble on the right, the answer as text — in the column and in the
 *  chat over the bottom field alike. */
function Turns({ t, q, refs, onHandover }: { t: T; q: QuestionsState; refs: MarkdownReferences | null; onHandover: ((text: string) => void) | null }) {
  return (
    <>
      {q.turns.map((turn, i) => (
        <div key={i} className="mb-4" data-codemap-turn={turn.status}>
          {/* The question as the chat's own bubble (right, `cb-bubble`), smaller; the answer stays plain text on the left. */}
          <div className="mb-2 flex justify-end">
            <div className="cb-bubble min-w-0 max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] px-3 py-1.5 text-[12.5px] leading-snug" data-codemap-turn-question>
              {turn.question}
              {turn.context.length > 0 && <div className="mt-0.5 truncate font-mono text-[10.5px] opacity-60">{turn.context.map(chipText).join(" · ")}</div>}
            </div>
          </div>
          {turn.answer
            ? <div className="text-[12.5px] leading-relaxed text-fg/90 [&_p]:my-1"><MarkdownReferenceContext.Provider value={refs}><Markdown src={turn.answer} /></MarkdownReferenceContext.Provider></div>
            : turn.status === "running" && !turn.note ? <div className="cb-cm-pulse text-[12px] text-dim" role="status">{t("Answering…")}</div> : null}
          {turn.status === "running" && turn.note && <div className="text-[12px] text-dim" role="status" data-codemap-turn-note>{turn.note}</div>}
          {turn.status === "failed" && <div className="break-words text-[11.5px] text-danger">{t("The answer failed.")}{turn.note && ` ${turn.note}`}</div>}
          {turn.status === "stopped" && <div className="text-[11.5px] text-dim">{t("Stopped.")}</div>}
          {turn.status === "done" && turn.answer && onHandover && (
            <button type="button" className="mt-1 rounded px-1.5 py-0.5 text-[11px] text-dim hover:bg-hover hover:text-fg"
              onClick={() => onHandover(handoverDraft(turn.question, turn.answer, turn.context, { answer: t("From the code map:"), context: t("Context:") }))}
              title={t("Put the question, the answer's key point and the context into this chat's field as a draft")} data-codemap-handover>
              {t("Take into the chat")}
            </button>
          )}
        </div>
      ))}
      {q.error && <div className="text-[11.5px] text-danger" role="alert">{q.error}</div>}
    </>
  );
}

export function QuestionsColumn({ t, q, instance, chips, onRemoveChip, onAddFlow, draft, setDraft, refs, onHandover, inputRef }: {
  t: T; q: QuestionsState; instance: string | null; chips: QuestionChip[]; onRemoveChip: (key: string) => void; onAddFlow: (() => void) | null;
  draft: string; setDraft: (v: string) => void; refs: MarkdownReferences | null; onHandover: ((text: string) => void) | null;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const lang = useLang();
  const [focused, setFocused] = useState(false);
  const running = q.turns[q.turns.length - 1]?.status === "running";
  const hits = useMemo(() => (focused && !q.openId ? suggestThreads(q.threads, draft, chips) : []), [focused, q.openId, q.threads, draft, chips]);
  const end = useRef<HTMLDivElement>(null);
  const lastAnswer = q.turns[q.turns.length - 1]?.answer ?? "";
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [q.turns.length, lastAnswer.length]);
  const send = async () => {
    const text = draft.trim();
    if (!text || running) return;
    if (await q.ask(text, chips)) setDraft("");
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-codemap-questions>
      <Head t={t} q={q} instance={instance} />
      <ThreadList t={t} q={q} lang={lang} />
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2" data-codemap-thread-view>
        {q.opened && (
          <div className="mb-2 flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-fg">{q.opened.title || q.opened.preview}</span>
            {q.opened.stale && <span className="shrink-0 rounded-md bg-hover px-1.5 py-0.5 text-[10.5px] text-dim" title={t("A function this answer rests on changed since.")} data-codemap-stale>{t("Code changed since")}</span>}
            <button type="button" className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-dim hover:bg-hover hover:text-fg" onClick={() => q.open(null)} data-codemap-question-new>{t("New question")}</button>
          </div>
        )}
        {!q.opened && q.turns.length === 0 && (
          <div className="pt-6 text-center text-[12px] leading-relaxed text-dim">
            {t("Ask anything about this code. The selected box comes along as context; ⌥-click adds more.")}
          </div>
        )}
        <Turns t={t} q={q} refs={refs} onHandover={onHandover} />
        <div ref={end} />
      </div>
      <div className="relative shrink-0 border-t border-edge/60 px-2.5 pb-2.5 pt-2" data-codemap-question-composer>
        <Suggestions t={t} list={hits} onPick={(id) => q.open(id)} className="absolute bottom-[calc(100%+4px)] left-2.5 right-2.5" />
        <Chips t={t} chips={chips} onRemove={onRemoveChip} onAddFlow={onAddFlow} />
        <form className="flex items-end gap-1.5 rounded-xl bg-bg px-2.5 py-1.5 focus-within:ring-1 focus-within:ring-accent/40" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <textarea ref={inputRef} value={draft} rows={1} onChange={(e) => setDraft(e.target.value)} spellCheck={false}
            onFocus={() => { setFocused(true); q.warm(); }} onBlur={() => setFocused(false)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }}
            placeholder={q.opened ? t("Ask a follow-up…") : t("Ask about the code…")} aria-label={t("Ask about the code…")}
            className="max-h-32 min-h-[22px] min-w-0 flex-1 resize-none bg-transparent text-[12.5px] leading-snug text-fg outline-none [field-sizing:content] placeholder:text-dim" data-codemap-question-input />
          {running
            ? <button type="button" className="shrink-0 rounded-full px-2 py-0.5 text-[11.5px] text-dim ring-1 ring-edge hover:text-fg" onClick={() => void q.stop()} data-codemap-question-stop>{t("Stop")}</button>
            : <button type="submit" disabled={!draft.trim()} className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-white disabled:bg-edge disabled:text-dim" aria-label={t("Ask")} title={t("Ask")} data-codemap-question-send><SendIcon /></button>}
        </form>
      </div>
    </div>
  );
}

function RowBtn({ label, onClick, children, data }: { label: string; onClick: () => void; children: React.ReactNode; data?: string }) {
  return <button type="button" className="grid h-5 w-5 place-items-center rounded text-[11px] text-dim hover:bg-edge hover:text-fg" onClick={onClick} aria-label={label} title={label} data-codemap-thread-action={data ?? ""}>{children}</button>;
}
const BubbleIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-dim"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z" /></svg>
);
const PinIcon = () => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-dim"><path d="M12 17v5M9 3h6l-1 7 4 3H6l4-3z" /></svg>
);
const SendIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 19V5M5 12l7-7 7 7" /></svg>
);
