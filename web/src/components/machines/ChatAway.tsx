"use client";

// What a chat in a copy on a machine does when that machine is away: the choice at the menu of its place, and one quiet line while it works on the server for that
// reason. The choice belongs to the folder there, so every chat in it shows the same. The server decides and moves; this only asks and says.
import { useCallback, useEffect, useState } from "react";
import { MenuEntry, MenuSeparator } from "@/components/CbKit";
import { subscribeGlobalEvents } from "@/lib/api";
import { chatAway, setChatAway, type ChatAway, type WhenAway } from "@/lib/api/machines";
import { dateLocale, useT } from "@/lib/i18n";
import { awayText, momentText } from "@/lib/machines";

export type AwayChoice = { now: ChatAway; choose: (word: WhenAway) => void } | null;

export function useChatAway(chatId: string | null, failed: (e: unknown) => void): AwayChoice {
  const [held, setHeld] = useState<{ chatId: string; away: ChatAway | null } | null>(null);
  // A read that failed claims nothing; the next word of the server asks again.
  const read = useCallback(async () => { if (chatId) try { const away = await chatAway(chatId); setHeld({ chatId, away }); } catch { /* see above */ } }, [chatId]);
  useEffect(() => {
    void read();
    return subscribeGlobalEvents((evt) => {
      if (evt.type === "init" || evt.type === "machine" || evt.type === "machine_copy" || (evt.type === "machine_away" && Array.isArray(evt.chats) && evt.chats.includes(chatId)) || (evt.type === "chat_meta" && evt.chatId === chatId)) void read();
    });
  }, [chatId, read]);
  const now = held?.chatId === chatId ? held?.away ?? null : null;
  if (!now || !chatId) return null;
  return { now, choose: (word) => { if (word !== now.whenAway) void setChatAway(chatId, word).then((r) => setHeld({ chatId, away: r.away }), failed); } };
}

/** The entries at the menu of the place; nothing for a chat without a copy. */
export function AwayEntries({ away }: { away: AwayChoice }) {
  const t = useT();
  if (!away) return null;
  const { now, choose } = away;
  return (
    <>
      <MenuSeparator />
      <div className="px-2.5 pb-1 pt-1.5 text-[11px] text-dim">{t("When {name} is away", { name: now.machine.name })}</div>
      <MenuEntry label={t("Wait")} selected={now.whenAway === "wait"} onClick={() => choose("wait")} data={{ "data-machine-when-away": "wait" }} />
      <MenuEntry label={t("Go on on the server")} selected={now.whenAway === "server"} onClick={() => choose("server")} data={{ "data-machine-when-away": "server" }}
        hint={now.whenAway === "server" ? t("After {n} minutes, if there is something to do. It goes back by itself.", { n: now.awayMinutes }) : undefined} />
    </>
  );
}

/** "On the server since 14:20, MacBook is away": the day comes with it once it is another one, so the words are made anew every minute. */
export function AwayWords({ now }: { now: ChatAway }) {
  const t = useT();
  const [at, setAt] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setAt(Date.now()), 60_000); return () => clearInterval(id); }, []);
  return <>{awayText(now, momentText(now.onServerSince ?? 0, at, dateLocale()), t)}</>;
}
