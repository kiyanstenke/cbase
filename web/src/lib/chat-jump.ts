// Open a Coding chat by id from any page: if this tab shows Coding in the chat's workspace, the event `cbase-open-chat` opens it
// (ChatPane `openTarget`; the page switches to the “Chats” tab, the same way as bell and agent message card); otherwise the address
// `/workspaces/?ws=…&chat=…` leads there (ChatPane reads `?chat=`). “The same workspace” means the one THIS tab shows (live scope),
// not the remembered start value. With `board` the board of its tree opens at that entry (lib/chat-tabs.ts `openBoardTab`; in the address
// `&board=b3`, which ChatPane reads beside `?chat=`).
// Callers: the bell and its notices (NotificationBell.tsx, ServiceToasts.tsx), the dumpster (sorting files), “start service with agent”
// (project services and apps page), the waiting rows of usage (settings).

import { readActiveScope, rememberWorkspace } from "@/lib/active-scope";
import { openBoardTab } from "@/lib/chat-tabs";

export const codingChatAddress = (chatId: string, workspaceId: string, board?: string | null): string =>
  `/workspaces/?ws=${encodeURIComponent(workspaceId)}&chat=${encodeURIComponent(chatId)}${board ? `&board=${encodeURIComponent(board)}` : ""}`;
export function openCodingChat(chatId: string, workspaceId: string, { prior, board }: { prior?: () => void; board?: string | null } = {}): void {
  if (!chatId || !workspaceId) return;
  const here = window.location.pathname.startsWith("/workspaces");
  if (here && readActiveScope().workspaceId === workspaceId) {
    prior?.();
    window.dispatchEvent(new CustomEvent("cbase-open-chat", { detail: chatId }));
    if (board) openBoardTab(chatId, board);
    return;
  }
  rememberWorkspace(workspaceId);
  window.location.href = codingChatAddress(chatId, workspaceId, board);
}
