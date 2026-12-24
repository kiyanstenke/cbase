// Where a result belongs, as a hook. An answer can come after the user has switched or deleted the chat; text, quotes and errors go to
// the chat they were started in, whichever one is open then.
//
// A chat WITHOUT A MESSAGE is still the draft: the server shows it in no list, so whatever only it held (the first message that failed,
// its error, a quote) would be found nowhere after a switch. `ensureChat` creates it on the first send or attachment and reports it here
// (`created`); until its first message has arrived (`arrived`, or the list carries it) its text, quotes and errors stand under the key of
// the draft it came from, and the next message from that draft goes into the same chat (`waitingFor`). Its attachments already lie at the
// server in ITS folder, so they stay with the chat (chatAttachments.ts), and the draft shows them.
import { useCallback, useEffect, useRef, useState } from "react";
import { type Chat } from "@/lib/api";
import { randomId } from "@/lib/buffer";
import { deleteDraft, draftKey, moveDraft, readDraft, writeDraft } from "@/lib/draft";

/** Where something was started: the chat open then (`null` = the draft; `ensureChat` enters the chat it creates), the key of its text,
 *  and whether it is still the open one. */
export type Place = { id: string | null; key: string; here: () => boolean };
type Unsent = { chat: Chat; key: string; sending: boolean };

export type PlacesDeps = {
  activeId: string | null;
  activeIdRef: { readonly current: string | null };
  chats: Chat[];
  /** The key of the draft of this workspace and project (lib/draft.ts `draftKeyNew`). */
  heroKey: string;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  addError: (text: string) => void; // into the open history
};

const NONE: string[] = [];

export function usePlaces({ activeId, activeIdRef, chats, heroKey, setInput, addError }: PlacesDeps) {
  const unsent = useRef(new Map<string, Unsent>());
  const gone = useRef(new Set<string>()); // keys of deleted chats: nothing is kept for them any more
  const [quotesOf, setAllQuotes] = useState<Record<string, string[]>>({});
  const keptErrors = useRef(new Map<string, string[]>());

  const keyOf = (id: string | null): string => (id ? unsent.current.get(id)?.key ?? draftKey(id) : heroKey);
  const at = (where: Place | string | null): string => (typeof where === "object" && where !== null ? (where.id ? keyOf(where.id) : where.key) : keyOf(where));

  function place(): Place {
    const p: Place = { id: activeIdRef.current, key: keyOf(activeIdRef.current), here: () => activeIdRef.current === p.id };
    return p;
  }
  function changeText(where: Place | string | null, change: (text: string) => string) {
    const key = at(where);
    if (gone.current.has(key)) return;
    if (keyOf(activeIdRef.current) === key) setInput(change);
    else writeDraft(key, change(readDraft(key)));
  }
  function addErrorTo(where: Place | string | null, text: string) {
    const key = at(where);
    if (gone.current.has(key)) return;
    if (keyOf(activeIdRef.current) === key) addError(text);
    else keptErrors.current.set(key, [...(keptErrors.current.get(key) ?? NONE), text]);
  }
  function showKeptErrors(id: string | null) { // they stay behind the rows that are still loading (`rowsAsHistory`)
    const texts = keptErrors.current.get(keyOf(id)) ?? NONE;
    keptErrors.current.delete(keyOf(id));
    texts.forEach(addError);
  }

  // Quotes from the history ("reply" on selected text): a list of their own next to the text, card above the field, mark inside it
  // (chat/ChatQuotes.tsx); `send` prepends them as "> …" to the message (lib/quotes.ts). Memory only, like the attachments.
  function setQuotesOf(where: Place | string | null, u: React.SetStateAction<string[]>) {
    const key = at(where);
    if (gone.current.has(key)) return;
    setAllQuotes(({ [key]: old = NONE, ...others }) => {
      const next = typeof u === "function" ? u(old) : u;
      return next.length ? { ...others, [key]: next } : others;
    });
  }
  const setQuotes: React.Dispatch<React.SetStateAction<string[]>> = (u) => setQuotesOf(activeIdRef.current, u);

  // A send that failed may have arrived (only the answer was lost). The same message sent again from the same place keeps its id, and the
  // server then answers without taking it a second time (runs/routes.js `accepted`).
  const failedSends = useRef(new Map<string, string>());
  function sendIdFor(where: Place, message: string) {
    const key = `${at(where)}\n${message}`, id = failedSends.current.get(key) ?? randomId();
    failedSends.current.delete(key);
    return { id, failed: () => { failedSends.current.set(key, id); } };
  }

  /** `ensureChat` has created a chat, or took the waiting one up again: until its first message it belongs to the draft `key`. */
  const created = (chat: Chat, key: string) => { unsent.current.set(chat.id, { chat, key, sending: false }); };
  /** The chat this draft has already created, unless a first message is on its way into it. */
  const waitingFor = (key: string): Chat | null => [...unsent.current.values()].find((u) => u.key === key && !u.sending)?.chat ?? null;
  const sending = (id: string, on: boolean) => { const u = unsent.current.get(id); if (u) u.sending = on; };
  /** The first message is there: from now on the chat keeps its own things. What stands in the field goes along if it is the open one
   *  (`flush`: the last keystroke may still wait); otherwise the draft is another one by now. */
  const arrived = useCallback((id: string, flush: () => void) => {
    const u = unsent.current.get(id);
    if (!u) return;
    unsent.current.delete(id);
    const own = draftKey(id);
    if (activeIdRef.current === id) { flush(); moveDraft(u.key, own); }
    setAllQuotes((all) => { // also the redraw that gives the field its new key
      if (activeIdRef.current !== id || !all[u.key]) return { ...all };
      const { [u.key]: mine, ...others } = all;
      return { ...others, [own]: mine };
    });
  }, [activeIdRef]);
  // The list carries only chats with a message: also one whose answer was lost on the way.
  const flushRef = useRef(() => {});
  useEffect(() => { for (const c of chats) arrived(c.id, () => flushRef.current()); }, [chats, arrived]);

  /** The chat is deleted. An empty one leaves the draft it came from alone. */
  function forget(id: string) {
    if (unsent.current.delete(id)) return;
    const key = draftKey(id);
    gone.current.add(key);
    keptErrors.current.delete(key);
    setAllQuotes(({ [key]: _, ...others }) => others);
    deleteDraft(key);
  }

  return {
    openKey: keyOf(activeId), quotes: quotesOf[keyOf(activeId)] ?? NONE, setQuotes, setQuotesOf,
    /** The chat whose attachments wait at the field: the open one, or the one the draft has created. */
    filesChat: activeId ?? waitingFor(heroKey)?.id ?? null,
    keyOf, place, changeText, addErrorTo, showKeptErrors, created, waitingFor, sending, arrived, forget, flushRef, sendIdFor,
  };
}
