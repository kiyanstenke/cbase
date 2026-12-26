"use client";

// What a question says about the board before a chat is deleted, archived or moved out of its tree (lib/board-fate.ts). Read at the moment of
// the click, and only for a chat whose tree has a board (`board` of the chat object): every other one costs no request and no sentence.
import { SaveBoardFirst } from "@/components/chat/BoardSave";
import { useConfirm } from "@/components/Prompts";
import { loadBoard, loadChatTree, type Chat } from "@/lib/api";
import { archiveSentence, boardFate, deleteSentence, moveSentence, type BoardFate } from "@/lib/board-fate";
import { useT } from "@/lib/i18n";

export type FateChat = Pick<Chat, "id" | "title" | "workspaceId" | "projectId"> & Partial<Pick<Chat, "folderId" | "instance" | "parentChatId" | "board">>;

const unread = () => undefined;
async function fateOf(chat: Pick<FateChat, "id" | "parentChatId" | "board">): Promise<BoardFate | null> {
  if (!chat.board) return null;
  const [board, tree] = await Promise.all([loadBoard(chat.id).catch(unread), loadChatTree(chat.id).catch(unread)]);
  return boardFate(chat, board, tree);
}

/** What the menu entry "Archive" says of the board; "" = nothing. */
export const useArchiveFate = () => {
  const t = useT();
  return async (chat: Pick<FateChat, "id" | "parentChatId" | "board">): Promise<string> => { const f = await fateOf(chat); return f ? archiveSentence(f, t) : ""; };
};

export function useBoardFate() {
  const t = useT();
  const question = useConfirm();
  return {
    /** For the question before deleting: the sentence, and for the board that goes the way to keep it. */
    onDelete: async (chat: FateChat): Promise<{ text: string; extra?: (hold: (busy: boolean) => void) => React.ReactNode }> => {
      const f = await fateOf(chat);
      if (!f) return { text: "" };
      return { text: deleteSentence(f, t), ...(f.root ? { extra: (hold) => <div className="mt-3"><SaveBoardFirst chat={chat} hold={hold} /></div> } : {}) };
    },
    /** A chat below another one that goes to another folder or project leaves its tree, and the server asks nobody. → may it go? */
    mayMove: async (chat: FateChat, to: { folderId?: string | null; projectId?: string | null }): Promise<boolean> => {
      const stays = (["folderId", "projectId"] as const).every((k) => to[k] === undefined || (to[k] ?? null) === (chat[k] ?? null));
      if (stays || !chat.parentChatId) return true;
      const f = await fateOf(chat);
      return !f || question(`${t("Move “{title}”?", { title: chat.title || t("Untitled") })} ${moveSentence(f, t)}`, { ok: t("Move") });
    },
  };
}
