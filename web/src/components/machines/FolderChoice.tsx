"use client";

// A folder on a machine: its folders one level at a time, read there, or the dialog of the system where the page runs on that very machine.
// What stands in the path field is what is chosen; a folder that is no good is refused by the server, with its reason.
import { useEffect, useRef, useState } from "react";
import { Hint, Spinner, field, ghostSm } from "@/components/CbKit";
import { FolderIcon } from "@/components/machines/parts";
import { errorFields } from "@/lib/api";
import { machineFolders, type MachineChecks, type MachineFolders, type MachineScope } from "@/lib/api/machines";
import { useT } from "@/lib/i18n";
import { mayBeAsked, serverText } from "@/lib/machines";
import { shellMachineCan, shellPickFolder } from "@/lib/shell-bridge";

export function FolderChoice({ machineId, name, checks, busy, isThis, scope, path, onPath }: { machineId: string; name: string; /** What the machine says about itself. */ checks: MachineChecks | null; /** Something works with the chosen folder right now. */ busy: boolean; isThis: boolean; scope: MachineScope; path: string; onPath: (path: string) => void }) {
  const t = useT();
  const [at, setAt] = useState<MachineFolders | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const asked = useRef(0);
  const { chatId, projectId, workspaceId } = scope;
  // The newest question counts: two quick clicks into folders answer in any order.
  const read = async (to: string) => {
    const mine = ++asked.current;
    setReading(to);
    setError("");
    try {
      const list = await machineFolders(machineId, to, { chatId, projectId, workspaceId });
      if (mine !== asked.current) return;
      setAt(list);
      if (to) onPath(list.path);
    } catch (e) { if (mine === asked.current) setError(serverText(e, t, "The folders cannot be listed here. Type the path.")); } finally { if (mine === asked.current) setReading(null); }
  };
  useEffect(() => { void read(path); return () => { asked.current++; }; }, [machineId, chatId, projectId, workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const row = "flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-[12.5px] transition-colors hover:bg-hover";
  return (
    <div className="space-y-2" data-machine-folders>
      <div className="flex items-center gap-2">
        <input value={path} onChange={(e) => onPath(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void read(path); } }} aria-label={t("Folder")} placeholder={at?.path || t("Folder")}
          spellCheck={false} autoComplete="off" className={`${field} min-w-0 flex-1 font-mono text-[12px]`} data-machine-folder-path />
        {isThis && shellMachineCan(window, "pickFolder") && (
          <button type="button" className={`${ghostSm} shrink-0`} data-machine-folder-system onClick={() => { void shellPickFolder(window).then((p) => { if (p) void read(p); }, (e) => setError(errorFields(e).text)); }}>{t("Choose …")}</button>
        )}
      </div>
      {error && <Hint tone="danger">{error}</Hint>}
      <div className="cb-kit-pane h-44 overflow-y-auto rounded-2xl py-1">
        {!at && reading !== null && <div className="grid h-full place-items-center text-dim"><Spinner /></div>}
        {at?.parent && <button type="button" className={`${row} text-dim`} onClick={() => void read(at.parent!)} data-machine-folder-up>{t("Up one folder")}</button>}
        {at?.folders.map((f) => (
          <button key={f.path} type="button" className={row} onClick={() => void read(f.path)} data-machine-folder={f.name}>
            <span className="shrink-0 text-dim"><FolderIcon size={13} /></span><span className="min-w-0 truncate">{f.name}</span>
          </button>
        ))}
        {at && !at.folders.length && <div className="px-3 py-1.5 text-[12px] text-dim">{t("No folders in here.")}</div>}
        {at?.more && <div className="px-3 py-1.5 text-[12px] text-dim">{t("There are more. Type the path.")}</div>}
      </div>
      {/* One that was read has its answer; what waits for it otherwise only looks slow. */}
      {mayBeAsked(checks, reading || path) && (reading || busy || at?.path !== path) && <p className="text-[12.5px] leading-relaxed text-dim" data-machine-folder-asks>{t("{name} may ask now whether cbase may read this folder. The question has to be answered there.", { name })}</p>}
    </div>
  );
}
