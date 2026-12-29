"use client";

import { useRef, useState } from "react";
import { field, ghost, Loading, Modal, ModalTitle, primary, ROW_INSIDE, Search, Segments, SELECTED, Unread } from "@/components/CbKit";
import { CheckIcon } from "@/components/chat/ChatIcons";
import { useDiscard } from "@/components/useDiscard";
import { CHAT_ROLE_MAX, loadChatTeam, setChatTeam, type ChatWakeMode } from "@/lib/api";
import { useT } from "@/lib/i18n";
import type { Room } from "@/lib/modal-room";
import { told } from "@/lib/told";
import { useRead } from "@/lib/useRead";

// "Add to a team…" in the menu of a chat (ChatListRows.tsx): the person puts the chat under another one, with a role and with when its reports wake that chat. The server says
// which chats are possible and why none is (`GET /api/chats/:id/parent`); a chat that is in a team already can go to another one here, or only change the two settings.
const WAKE: Record<ChatWakeMode, string> = { each: "After each result", all: "When all are done", never: "Never" };

export function TeamSheet({ chatId, title, projects, onClose, onSaved }: {
  chatId: string;
  title: string;
  projects: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useT();
  const own = useRef<Room | null>(null);
  const read = useRead(`team:${chatId}`, async () => ({ team: await loadChatTeam(chatId) }));
  const team = read.value?.team ?? null;
  const [changed, setChanged] = useState<{ parentId?: string; role?: string; wake?: ChatWakeMode }>({});
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { close } = useDiscard(own, changed, onClose);

  const parentId = changed.parentId ?? team?.parentId ?? null, role = changed.role ?? team?.role ?? "", wake = changed.wake ?? team?.wake ?? "each";
  const wanted = query.trim().toLowerCase();
  const nameOf = (id: string | null) => projects.find((p) => p.id === id)?.name ?? "";
  const chats = (team?.chats ?? []).filter((c) => !wanted || `${c.title} ${nameOf(c.projectId)}`.toLowerCase().includes(wanted));
  const save = async () => {
    if (!parentId || busy) return;
    setBusy(true);
    setError("");
    if (await told(() => setChatTeam(chatId, { parentId, role: role.trim(), wake }), setError)()) { onSaved(); onClose(); }
    setBusy(false);
  };

  const heading = team?.parentId ? t("Change the team") : t("Add to a team");
  const stop = !read.value ? "" : !team ? t("This server is too old for this. It has to be updated first.") : team.refusal;
  return (
    <Modal own={own} onClose={close} width={520} label={heading}>
      <ModalTitle hint={t("The chat goes under another one and reports to it. It keeps its history, model, permissions and project, and brings its child chats.")}>
        {heading}: <span className="font-normal text-dim">{title}</span>
      </ModalTitle>
      {!read.value && (read.reason ? <Unread of={read} name="team" /> : <Loading />)}
      {stop && <p data-team-refusal className="text-[13px] leading-relaxed text-dim">{stop}</p>}
      {team && !team.refusal && (
        <div data-team className="flex min-h-0 flex-col gap-4">
          <div className="flex min-h-0 flex-col gap-2">
            <Search value={query} onChange={setQuery} placeholder={t("Search chats…")} />
            <div role="radiogroup" aria-label={t("Parent chat")} className="cb-scroll max-h-[240px] overflow-y-auto">
              {chats.map((c) => (
                <button key={c.id} type="button" role="radio" aria-checked={parentId === c.id} data-team-parent={c.id} disabled={busy}
                  onClick={() => setChanged((d) => ({ ...d, parentId: c.id }))} className={`${ROW_INSIDE} w-full text-left ${parentId === c.id ? SELECTED : ""}`}>
                  <span className="min-w-0 flex-1 truncate text-[13px]">{c.title || t("New chat")}</span>
                  {nameOf(c.projectId) && <span className="max-w-[40%] shrink-0 truncate text-[12px] text-dim">{nameOf(c.projectId)}</span>}
                  <span className="w-4 shrink-0 text-dim">{parentId === c.id && <CheckIcon />}</span>
                </button>
              ))}
              {chats.length === 0 && <p className="px-2 py-1.5 text-[12.5px] text-dim">{wanted ? t("No matches.") : t("There is no other chat it could go under.")}</p>}
            </div>
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[12px] font-medium text-dim">{t("Role (optional)")}</span>
            <textarea value={role} onChange={(e) => setChanged((d) => ({ ...d, role: e.target.value }))} maxLength={CHAT_ROLE_MAX} rows={3} readOnly={busy} data-team-role
              placeholder={t("For example: You only review, you change no code.")} className={`${field} block w-full resize-y leading-[1.5]`} />
          </label>
          <div className="flex flex-col items-start gap-1.5">
            <span className="text-[12px] font-medium text-dim">{t("Its reports wake the parent chat")}</span>
            <Segments label={t("Its reports wake the parent chat")} value={wake} onChange={(k) => setChanged((d) => ({ ...d, wake: k as ChatWakeMode }))}
              items={(Object.keys(WAKE) as ChatWakeMode[]).map((k) => ({ key: k, label: t(WAKE[k]), data: { "data-team-wake": k } }))} />
          </div>
          {team.ownBoard && <p data-team-board className="text-[12.5px] leading-relaxed text-dim">{t("Its own board rests while it is in a team and is there again afterwards.")}</p>}
        </div>
      )}
      {error && <p role="alert" data-team-error className="mt-3 text-[12.5px] text-danger [overflow-wrap:anywhere]">{error}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={ghost} onClick={close}>{stop ? t("Close") : t("Cancel")}</button>
        {team && !team.refusal && (
          <button type="button" data-team-save className={`${primary} disabled:opacity-40`} disabled={busy || !parentId || (parentId === team.parentId && role.trim() === team.role && wake === team.wake)} onClick={() => void save()}>
            {busy ? t("Saving…") : team.parentId ? t("Save") : t("Add")}
          </button>
        )}
      </div>
    </Modal>
  );
}
