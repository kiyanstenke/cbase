"use client";

// Notes on the code map's functions (spec "Notizen an Funktionen der Codekarte", NO1/NO2): the small window beside a box (the
// function's notes newest first, each editable and deletable, a field for a new one) and the list of orphans (notes whose function
// left the graph). Quiet on purpose: grey marks, hierarchy by weight and brightness; the accent only on the save button.
import { useEffect, useRef, useState } from "react";
import { ghostSm, menuRow, popSurface } from "@/components/CbKit";
import { Markdown } from "@/components/Markdown";
import type { CodeNote } from "@/lib/api";
import { noteTextOk } from "@/lib/codemap-notes";
import { relativeTime } from "@/lib/git-card";
import { useLang } from "@/lib/i18n";

type T = (key: string, params?: Record<string, string | number>) => string;
const ago = (iso: string, lang: string): string => { const ms = Date.parse(iso); return Number.isFinite(ms) ? relativeTime(ms, Date.now(), lang) : ""; };
const AREA = "w-full resize-none rounded-lg bg-bg px-2.5 py-1.5 text-[12.5px] leading-relaxed text-fg outline-none placeholder:text-dim focus:ring-1 focus:ring-accent/40";
const SMALL = "rounded-md px-1.5 py-0.5 text-[11px] text-dim hover:bg-hover hover:text-fg";

/** ⌘Enter (Ctrl+Enter off the Mac) saves a note. */
const saveKey = (e: React.KeyboardEvent) => e.key === "Enter" && (e.metaKey || e.ctrlKey);

/** A textarea that grows with its text up to a cap. */
function NoteArea({ value, onChange, onSave, onEscape, placeholder, autoFocus, data }: { value: string; onChange: (v: string) => void; onSave: () => void; onEscape: () => void; placeholder: string; autoFocus?: boolean; data: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = ref.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; } }, [value]);
  useEffect(() => { if (autoFocus) ref.current?.focus({ preventScroll: true }); }, [autoFocus]);
  return (
    <textarea ref={ref} rows={2} className={AREA} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (saveKey(e)) { e.preventDefault(); onSave(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onEscape(); }
      }} data-codemap-note-area={data} />
  );
}

/** One note: date in small grey, the text as Markdown; edit and delete appear on hover. */
function NoteItem({ t, note, lang, onEdit, onRemove }: { t: T; note: CodeNote; lang: string; onEdit: (id: string, text: string) => Promise<boolean>; onRemove: (id: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => { if (draft !== null && noteTextOk(draft) && (await onEdit(note.id, draft))) setDraft(null); };
  return (
    <div className="group border-b border-edge/50 px-3 py-2 last:border-b-0" data-codemap-note={note.id}>
      <div className="flex items-center gap-1">
        <span className="text-[10.5px] tabular-nums text-dim" title={note.updatedAt !== note.createdAt ? t("Edited {when}", { when: ago(note.updatedAt, lang) }) : undefined} data-codemap-note-date>
          {ago(note.createdAt, lang)}{note.updatedAt !== note.createdAt ? ` · ${t("edited")}` : ""}
        </span>
        {draft === null && (
          <span className="ml-auto flex items-center opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <button type="button" className={SMALL} onClick={() => setDraft(note.text)} data-codemap-note-edit>{t("Edit")}</button>
            <button type="button" className={SMALL} onClick={() => { if (window.confirm(t("Delete this note? This cannot be undone."))) void onRemove(note.id); }} data-codemap-note-delete>{t("Delete")}</button>
          </span>
        )}
      </div>
      {draft === null
        ? <div className="mt-0.5 break-words text-[12.5px] leading-relaxed text-fg/90 [&_p]:my-1" data-codemap-note-text><Markdown src={note.text} /></div>
        : (
          <div className="mt-1 flex flex-col gap-1">
            <NoteArea value={draft} onChange={setDraft} onSave={() => void save()} onEscape={() => setDraft(null)} placeholder="" autoFocus data="edit" />
            <div className="flex justify-end gap-1">
              <button type="button" className={SMALL} onClick={() => setDraft(null)}>{t("Cancel")}</button>
              <button type="button" className={`${SMALL} text-fg`} disabled={!noteTextOk(draft)} onClick={() => void save()}>{t("Save")}</button>
            </div>
          </div>
        )}
    </div>
  );
}

/** The note window of one function: its name and file in the head, its notes newest first, a field for a new note at the foot
 *  (⌘Enter saves, Escape closes). `place` is computed by lib/codemap-notes.ts `notePlace`. */
export function NoteWindow({ t, name, file, notes, place, error, focusNew, onAdd, onEdit, onRemove, onClose }: {
  t: T; name: string; file: string; notes: readonly CodeNote[];
  place: { left: number; top?: number; bottom?: number; maxHeight: number };
  error: string | null;
  /** Opened to write (the context menu's "Add note", the selection's "Notes" without notes): the field takes the keyboard. */
  focusNew: boolean;
  onAdd: (text: string) => Promise<boolean>;
  onEdit: (id: string, text: string) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const lang = useLang();
  const [draft, setDraft] = useState("");
  const add = async () => { if (noteTextOk(draft) && (await onAdd(draft))) setDraft(""); };
  const cut = file.lastIndexOf("/") + 1;
  return (
    <div className={`${popSurface} absolute z-40 flex flex-col p-0`} style={{ left: place.left, top: place.top, bottom: place.bottom, maxHeight: place.maxHeight, width: 340 }}
      role="dialog" aria-label={t("Notes on {name}", { name })} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} data-codemap-notes-window>
      <div className="flex shrink-0 items-start gap-2 border-b border-edge/60 px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-mono text-[12.5px] font-semibold text-fg" data-codemap-notes-name>{name}</div>
          <div className="truncate font-mono text-[11px]" title={file}><span className="text-dim">{file.slice(0, cut)}</span><span className="text-fg/70">{file.slice(cut)}</span></div>
        </div>
        <button type="button" className={`${ghostSm} px-1.5!`} onClick={onClose} aria-label={t("Close")} data-codemap-notes-close>×</button>
      </div>
      {notes.length > 0 && (
        <div className="min-h-0 flex-1 overflow-y-auto" data-codemap-notes-list>
          {notes.map((n) => <NoteItem key={n.id} t={t} note={n} lang={lang} onEdit={onEdit} onRemove={onRemove} />)}
        </div>
      )}
      <div className="shrink-0 border-t border-edge/60 p-2">
        <NoteArea value={draft} onChange={setDraft} onSave={() => void add()} onEscape={onClose} placeholder={t("Add a note… (Markdown)")} autoFocus={focusNew || notes.length === 0} data="new" />
        <div className="mt-1 flex items-center gap-2">
          {error ? <span className="min-w-0 flex-1 truncate text-[11px] text-danger" title={error}>{error}</span> : <span className="min-w-0 flex-1 text-[10.5px] text-dim">{t("⌘Enter saves")}</span>}
          <button type="button" className="rounded-md bg-accent px-2 py-0.5 text-[11.5px] font-medium text-white transition-opacity disabled:opacity-40" disabled={!noteTextOk(draft)} onClick={() => void add()} data-codemap-note-save>
            {t("Add note")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** NO1: the notes whose function is no longer in the graph — file, name and text, each deletable. */
export function OrphanNotes({ t, notes, onRemove }: { t: T; notes: readonly CodeNote[]; onRemove: (id: string) => Promise<boolean> }) {
  const lang = useLang();
  return (
    <>
      {notes.map((n) => (
        <div key={n.id} className="group mb-1 rounded-lg px-2 py-1.5 hover:bg-hover/60" data-codemap-orphan={n.id}>
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 truncate font-mono text-[12px] text-fg">{n.name}</span>
            <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-dim">{ago(n.createdAt, lang)}</span>
            <button type="button" className={`${menuRow} shrink-0 px-1! py-0! text-[11px] text-dim opacity-0 group-hover:opacity-100`}
              onClick={() => { if (window.confirm(t("Delete this note? This cannot be undone."))) void onRemove(n.id); }} data-codemap-orphan-delete>{t("Delete")}</button>
          </div>
          <div className="truncate font-mono text-[11px] text-dim">{n.file}</div>
          <div className="mt-0.5 break-words text-[12px] leading-relaxed text-fg/85 [&_p]:my-0.5"><Markdown src={n.text} /></div>
        </div>
      ))}
    </>
  );
}

export const NoteGlyph = ({ size = 10 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 3h10l4 4v14H5z" /><path d="M9 11h6M9 15h4" /></svg>
);
