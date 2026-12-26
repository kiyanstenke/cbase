"use client";

// Replacement for window.prompt() and window.confirm().
//
// prompt(): Electron does not support it; usePrompt() returns
// ask(label, initial?) => Promise<string | null>.
//
// confirm(): the native window is a foreign body of the operating system in front of a page
// of flat surfaces, and it can be neither labelled nor coloured ("Delete" and "Restore" looked
// the same in it). useConfirm() returns
// question(text, { ok, danger, title }) => Promise<boolean>; the sheet is the same as in every
// other modal of the app (`cb-sheet`), and a destructive path carries its colour.
// A question can carry a checkbox ("Don't ask again" as in VS Code `explorer.confirmDragAndDrop`):
// `checkMark.onConfirm(checked)` runs only after "yes"; whoever cancels has changed nothing.
// `extra(hold)` draws what can be done before the answer (save something that would be lost); while it says `hold(true)`, "yes" is off.
//
// The sheets are rooms like every other (lib/modal-room.ts): a question from a press opens at once over the sheet it was asked in; one that
// comes from an answer of the server waits until the sheet in use is closed. Several stand in line, none takes the place of another.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n";
import { FlatContext } from "@/components/CbKit";
import { sheetTakesEscape } from "@/lib/escape-level";
import { RoomContext, isTopRoom, useModalRoom, type Room } from "@/lib/modal-room";

type Ask = (label: string, initial?: string) => Promise<string | null>;
type QuestionOpts = { ok?: string; danger?: boolean; title?: string; checkMark?: { text: string; onConfirm: (checked: boolean) => void }; extra?: (hold: (busy: boolean) => void) => React.ReactNode };
type Question = (text: string, opts?: QuestionOpts) => Promise<boolean>;
// The sheets stand here at the root of the app, not where the question is asked; whether they carry the flat form
// of the Coding chat (CbKit `FlatContext`) only the caller knows. The hook reads the context at the
// call site and passes it through as the third value, and the sheet it was asked in as the fourth.
type AskIntern = (label: string, initial?: string, flat?: boolean, from?: Room | null) => Promise<string | null>;
type QuestionIntern = (text: string, opts?: QuestionOpts, flat?: boolean, from?: Room | null) => Promise<boolean>;

const PromptCtx = createContext<AskIntern>(() => Promise.resolve(null));
// Without a provider (tests, isolated embedding) the question falls back to the native window;
// a question that silently says "yes" would be the costlier error.
const ConfirmCtx = createContext<QuestionIntern>((text) => Promise.resolve(typeof window !== "undefined" ? window.confirm(text) : false));

export const usePrompt = (): Ask => {
  const ask = useContext(PromptCtx);
  const flat = useContext(FlatContext), from = useContext(RoomContext);
  return useCallback<Ask>((label, initial) => ask(label, initial, flat, from), [ask, flat, from]);
};
/** `own`: the sheet the asking component draws itself (`Modal own`). It stands in no sheet of its own making, and its question would wait
 *  behind the very sheet it is about. */
export const useConfirm = (own?: RefObject<Room | null>): Question => {
  const questions = useContext(ConfirmCtx);
  const flat = useContext(FlatContext), from = useContext(RoomContext);
  return useCallback<Question>((text, opts) => questions(text, opts, flat, own?.current ?? from), [questions, flat, from, own]);
};

type Req = { id: number; label: string; initial: string; flat?: boolean; from?: Room | null; resolve: (v: string | null) => void };
type QuestionReq = QuestionOpts & { id: number; text: string; flat?: boolean; from?: Room | null; resolve: (v: boolean) => void };

const buttonEl = "rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors";
let count = 0;

export function PromptProvider({ children }: { children: React.ReactNode }) {
  const [asks, setAsks] = useState<Req[]>([]);
  const [open, setOpen] = useState<QuestionReq[]>([]);
  const ask = useCallback<AskIntern>((label, initial = "", flat, from) => new Promise((resolve) => {
    const id = ++count;
    setAsks((l) => [...l, { id, label, initial, flat, from, resolve: (v) => { setAsks((m) => m.filter((x) => x.id !== id)); resolve(v); } }]);
  }), []);
  const questions = useCallback<QuestionIntern>((text, opts = {}, flat, from) => new Promise((resolve) => {
    const id = ++count;
    setOpen((l) => [...l, { ...opts, id, text, flat, from, resolve: (v) => { setOpen((m) => m.filter((x) => x.id !== id)); resolve(v); } }]);
  }), []);
  return (
    <PromptCtx.Provider value={ask}>
    <ConfirmCtx.Provider value={questions}>
      {children}
      {asks.map((r) => <AskSheet key={r.id} req={r} />)}
      {open.map((r) => <QuestionSheet key={r.id} req={r} />)}
    </ConfirmCtx.Provider>
    </PromptCtx.Provider>
  );
}

/** The sheet both share. Escape and a click beside it mean "no" or "cancel". */
function Over({ role, label, flat, from, width, onCancel, children }: { role: "dialog" | "alertdialog"; label: string; flat?: boolean; from?: Room | null; width: string; onCancel: () => void; children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null);
  const { shown, room, onKeyDown } = useModalRoom(root, panel, { from });
  const cancel = useRef(onCancel);
  cancel.current = onCancel;
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (isTopRoom(room) && sheetTakesEscape(e)) { e.preventDefault(); cancel.current(); } };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [room]);
  if (!shown) return null;
  return createPortal(
    <div
      ref={root}
      role={role}
      aria-modal="true"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`cb-overlay cb-overlay-in fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6${flat ? " cb-flat" : ""}`}
      onClick={(e) => { e.stopPropagation(); onCancel(); }}
    >
      <div ref={panel} tabIndex={-1} className={`cb-sheet cb-pop-in ${width} rounded-3xl p-6`} onClick={(e) => e.stopPropagation()}>
        <RoomContext.Provider value={room}>{children}</RoomContext.Provider>
      </div>
    </div>,
    document.body,
  );
}

function AskSheet({ req }: { req: Req }) {
  const t = useT();
  const [value, setValue] = useState(req.initial);
  return (
    <Over role="dialog" label={req.label} flat={req.flat} from={req.from} width="w-[min(480px,92vw)]" onCancel={() => req.resolve(null)}>
      <div className="mb-3 text-[15px] font-semibold tracking-tight">{req.label}</div>
      <form onSubmit={(e) => { e.preventDefault(); req.resolve(value); }}>
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-full rounded-xl bg-bg px-3.5 py-2 text-[13px] text-fg outline-none transition-colors focus:bg-panel focus:ring-1 focus:ring-accent/50"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => req.resolve(null)} className={`${buttonEl} border border-edge text-dim hover:bg-hover hover:text-fg`}>{t("Cancel")}</button>
          <button type="submit" className={`${buttonEl} bg-dark text-white hover:opacity-90`}>OK</button>
        </div>
      </form>
    </Over>
  );
}

function QuestionSheet({ req }: { req: QuestionReq }) {
  const t = useT();
  const [checked, setChecked] = useState(false);
  const [held, hold] = useState(false);
  const respond = (yes: boolean) => { if (yes) req.checkMark?.onConfirm(checked); req.resolve(yes); };
  return (
    <Over role="alertdialog" label={req.title ?? req.text} flat={req.flat} from={req.from} width="w-[min(440px,92vw)]" onCancel={() => respond(false)}>
      {req.title && <div className="mb-1.5 text-[15px] font-semibold tracking-tight">{req.title}</div>}
      <p className="cb-scroll max-h-[50vh] overflow-y-auto whitespace-pre-line break-words text-[13px] leading-relaxed text-fg">{req.text}</p>
      {req.checkMark && (
        <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] text-dim" data-question-check-mark>
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          {req.checkMark.text}
        </label>
      )}
      {req.extra?.(hold)}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={() => respond(false)} className={`${buttonEl} border border-edge text-dim hover:bg-hover hover:text-fg`}>{t("Cancel")}</button>
        <button autoFocus type="button" disabled={held} onClick={() => respond(true)} className={`${buttonEl} disabled:opacity-40 ${req.danger ? "bg-danger text-white hover:opacity-90" : "bg-dark text-white hover:opacity-90"}`}>{req.ok || "OK"}</button>
      </div>
    </Over>
  );
}
