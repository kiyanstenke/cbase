// Changes to a chat's row, ONE way for all of them. `patchChat` throws what the server says; whoever offers the change says it:
// a slash command keeps its line in the field (`send`), a picker or a menu goes through `told`. An `await api(…)` in a click handler
// that nobody catches is a click without an answer.
import { api, type Chat } from "@/lib/api";

export const patchChat = (id: string, fields: Record<string, unknown>) =>
  api<Chat>(`/api/chats/${id}`, { method: "PATCH", body: JSON.stringify(fields) });

/** The handler for a click: what `work` throws goes to `say`. */
export const told = <A extends unknown[]>(work: (...args: A) => Promise<unknown>, say: (text: string) => void) => async (...args: A): Promise<void> => {
  try { await work(...args); } catch (e) { say(String((e as Error).message || e)); }
};

/** What `POST /api/chats` gets from a draft. */
export type DraftSettings = { projectId: string | null; folderId?: string; model: string; permissionMode: string; effort: string; ultracode?: true; instance?: string; provider?: string };
/** The same for the chat a draft has already created: a PATCH leaves what it does not name, so what the draft leaves out is named. */
export const draftAgain = ({ effort, instance = undefined, ...s }: DraftSettings, chat: Chat): Record<string, unknown> => ({
  ...s, folderId: s.folderId ?? null, ultracode: s.ultracode ?? false, goal: "", ...(effort ? { effort } : {}),
  ...((instance ?? null) === (chat.instance ?? null) ? {} : { instance: instance ?? null }),
});
