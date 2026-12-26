"use client";

// The board of the open chat's tree as one line in the right bar, over the agenda and over the child chats: how many tasks are unfinished, what
// waits for the person. From the first entry on; before that nothing here speaks of a board. One that should be there and could not be read
// says so: a question may wait on it (the tab has the reason and "Try again"). A click opens the tab. What it counts:
// lib/board.ts `boardSummary`, the same numbers as the badge of the rail (chat/ChatRightSidebar.tsx).
import { BoardIcon } from "@/components/chat/ChatIcons";
import type { ChatBoard } from "@/components/chat/chatBoard";
import { boardSummary } from "@/lib/board";
import { openBoardTab } from "@/lib/chat-tabs";
import { useT } from "@/lib/i18n";

/** `has`: the row of the chat says that its tree has a board. */
export function BoardSummary({ chatId, board: { value, reason }, has }: { chatId: string; board: Pick<ChatBoard, "value" | "reason">; has: boolean }) {
  const t = useT();
  const unread = has && !value && reason !== "";
  if (!unread && !value?.entries.length) return null;
  const { entries, unfinished, forYou } = value ? boardSummary(value) : { entries: 0, unfinished: 0, forYou: 0 };
  return (
    <button type="button" data-board-summary onClick={() => openBoardTab(chatId, null)} title={t("Open the board")}
      className="mx-1.5 mb-1 flex h-9 shrink-0 items-center gap-2 rounded-lg px-2 text-left text-[12.5px] transition-colors hover:bg-hover">
      <span className="shrink-0 text-dim"><BoardIcon /></span>
      <span className="shrink-0 text-fg">{t("Board")}</span>
      {unread ? <span className="min-w-0 flex-1 truncate text-right text-danger">{t("could not be loaded")}</span> : (
        <span className="min-w-0 flex-1 truncate text-right tabular-nums text-dim">
          {unfinished > 0 ? t("{n} unfinished", { n: unfinished }) : forYou === 0 && (entries === 1 ? t("1 entry") : t("{n} entries", { n: entries }))}
          {forYou > 0 && <>{unfinished > 0 && " · "}<span className="text-accent">{t("{n} for you", { n: forYou })}</span></>}
        </span>
      )}
    </button>
  );
}
