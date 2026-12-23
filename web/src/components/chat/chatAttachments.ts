// The waiting attachments of the coding chat as a hook, kept PER CHAT: what is uploaded for a chat, waits for its next message or came
// back from a failed send belongs to that chat, whichever one is open when the answer arrives. (One list for "the open chat" put the
// upload of chat A into the field of chat B, and from there into its message; a click on the chat's own row emptied it.) Memory only,
// like the list before: a reload clears it. Before a chat exists its place is the draft (`DRAFT`); `ensureChat` creates the chat first.
import { useCallback, useRef, useState } from "react";
import { api, type Attachment } from "@/lib/api";
import { filesOf, readableFile, type UploadSource } from "@/lib/drop-files";
import { useT } from "@/lib/i18n";
import { PASTE_PREVIEW_CHARS, pastedFileName, pastedPreviews } from "@/components/chat/ChatBubbleRow";

const DRAFT = "";
const NONE: Attachment[] = [];
type Box = { files: Attachment[]; uploads: number };

/** Where something was started: the chat open then (`null` = the draft; `ensureChat` enters the chat it creates), and whether it is
 *  still the open one. */
export type Place = { id: string | null; here: () => boolean };

export type AttachmentsDeps = {
  activeId: string | null;
  place: () => Place;
  ensureChat: (from: Place) => Promise<string>;
  addErrorTo: (id: string | null, text: string) => void;
};

export function useAttachments({ activeId, place, ensureChat, addErrorTo }: AttachmentsDeps) {
  const t = useT();
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const change = useCallback((id: string | null, f: (box: Box) => Box) => {
    const key = id ?? DRAFT;
    setBoxes((all) => {
      const next = f(all[key] ?? { files: NONE, uploads: 0 });
      const { [key]: _, ...others } = all;
      return next.files.length || next.uploads ? { ...others, [key]: next } : others;
    });
  }, []);
  const setFilesOf = useCallback((id: string | null, u: React.SetStateAction<Attachment[]>) => {
    change(id, (box) => ({ ...box, files: typeof u === "function" ? u(box.files) : u }));
  }, [change]);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const setFiles: React.Dispatch<React.SetStateAction<Attachment[]>> = useCallback((u) => setFilesOf(activeRef.current, u), [setFilesOf]);
  const box = boxes[activeId ?? DRAFT];

  // Upload into ONE chat: the one open at the start, or the one created for it. "Uploading" stands at the place it belongs to.
  async function upload(from: Place, work: (chatId: string) => Promise<void>) {
    let at = from.id;
    const count = (id: string | null, n: number) => change(id, (b) => ({ ...b, uploads: b.uploads + n }));
    count(at, 1);
    try {
      const chatId = await ensureChat(from);
      // Left while the chat was being created: a chat without a message stands in no list, the file would wait where nobody finds it.
      if (at === null && !from.here()) { from.id = null; throw new Error(t("The new chat was left before the file was uploaded. Attach it again.")); }
      if (at !== chatId) { count(at, -1); at = chatId; count(at, 1); }
      await work(chatId);
    } catch (e) {
      addErrorTo(from.id, t("Upload failed: {msg}", { msg: String((e as Error).message) }));
    } finally {
      count(at, -1);
    }
  }
  const post = (chatId: string, query: string, body: File) => api<Attachment>(`/api/chats/${chatId}/attachments?${query}`,
    { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body });

  // Upload files (raw body, name as query) and queue them as waiting attachments. A drop comes as its DataTransfer: `filesOf`
  // takes its entries before the first await and walks dropped folders into their files (drop-files.ts says why);
  // `readableFile` turns an unreadable file into a named error instead of "Failed to fetch".
  async function addFiles(source: UploadSource) {
    const from = place();
    const pending = filesOf(source);
    let list: Awaited<typeof pending>;
    try { list = await pending; }
    catch (e) { return addErrorTo(from.id, t("Upload failed: {msg}", { msg: String((e as Error).message) })); }
    if (!list.length) return;
    await upload(from, async (chatId) => {
      for (const d of list) {
        const f = await readableFile(d, (rel) => t("\"{name}\" could not be read on this computer. If it is a cloud-only file (OneDrive, iCloud Drive, Dropbox), make it available offline and try again.", { name: rel }));
        const att = await post(chatId, `name=${encodeURIComponent(f.name || "image.png")}`, f);
        setFilesOf(chatId, (prev) => [...prev, att]);
      }
    });
  }

  // Store a large paste as an attachment (instead of writing it into the composer). The text is already known here, so the
  // preview is stored at once, without reloading.
  async function addPastedText(text: string) {
    await upload(place(), async (chatId) => {
      const name = pastedFileName();
      // artifact=0: pasted text is an attachment but not an uploaded FILE; it does not belong permanently in the chat's artifacts
      // (see /attachments on the server).
      const att = await post(chatId, `artifact=0&name=${encodeURIComponent(name)}`, new File([text], name, { type: "text/plain" }));
      pastedPreviews.set(`${chatId}:${att.file}`, text.slice(0, PASTE_PREVIEW_CHARS));
      setFilesOf(chatId, (prev) => [...prev, att]);
    });
  }

  /** The chat is gone (deleted): nothing waits for it any more. */
  const dropFiles = (id: string) => setBoxes(({ [id]: _, ...others }) => others);

  return { files: box?.files ?? NONE, uploading: (box?.uploads ?? 0) > 0, setFiles, setFilesOf, dropFiles, addFiles, addPastedText };
}
