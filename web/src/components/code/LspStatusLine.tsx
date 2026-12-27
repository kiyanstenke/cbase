"use client";

// The status line of the language service in the editor: language · state of the active file ("Python · ready", "TypeScript · starting
// …"); for Python the interpreter as well. A click opens the sheet: version, formatter, last error, "Restart" and "Stop"
// (`restart`/`stop`; stopping holds until the next use; sent with `file` so the server at workspace level finds the file's project).
// If the instance is stopped it says "Instance stopped — language features off" with the existing start path of the instances
// (lib/api/instances.ts `startInstance`; only the human starts); if the save gate is closed, "Low on memory — not started". A file
// without a server shows nothing; so long as the state has not been read, nothing either (empty is not unknown).
// In a folder on a connected machine (`machine` in the state): without the packages "not set up", and the sheet offers "Set up on {name} ({size})";
// while they are loaded it says so and offers to cancel, and a set-up that failed says why. Nothing is set up without that click. A machine that is
// away or has no permission is no error of the server: the line says "not available", the sheet the sentence of the machine.
// A folder there that no person has called trusted: "not trusted", and the sheet takes the answer (the line that asks: FolderTrust.tsx); with it the
// sheet can take it back. No Python on the machine: the button says so.
// For Python the interpreter is a separate button beside it: a click opens the choice (components/code/interpreter-choice.ts, the
// same as "Python: Select Interpreter" in the command palette); at workspace level only if the file belongs to a project.
import { useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import { LANGUAGE_NAMES, lspCalls, type LspState } from "@/lib/api";
import { answerFolderTrust, cancelSetup, lspOnMachine, setupOnMachine, startInstance } from "@/lib/api";
import { fmtBytes } from "@/lib/services-status";
import { refreshLspStatus, useLspStatus } from "@/lib/lsp-status";
import { Menu, MenuEntry, MenuSeparator } from "@/components/CbKit";
import { interpreterPossible, selectInterpreter } from "@/components/code/interpreter-choice";
import { STATUS_ENTRY } from "@/components/code/StatusBar";

const STATE_WORD: Record<LspState, string> = {
  off: "off", starting: "starting …", ready: "ready", memory: "Low memory — not started",
  stopped: "Instance stopped — language features off", error: "Error", missing: "not installed",
};
// Same shape as every entry of the status bar (components/code/StatusBar.tsx).
const BUTTON = STATUS_ENTRY;

export function LspStatusLine({ apiBase, instance, path }: { apiBase: string; instance: string | null; path: string | null }) {
  const t = useT();
  const target = useMemo(() => ({ apiBase, instance }), [apiBase, instance]);
  const s = useLspStatus(target, path);
  const [notice, setNotice] = useState("");
  if (!s || !s.language || !s.loaded || !path) return null;
  const st = s.status;
  const state: LspState | null = st?.state ?? (s.not?.state ?? null);
  const name = LANGUAGE_NAMES[s.language];
  const projectId = /^\/api\/projects\/([^/]+)$/.exec(apiBase)?.[1] ?? null;
  const instanceName = instance ? instance.slice(instance.indexOf("/") + 1) : "main";
  const machine = st?.machine ?? s.not?.machine ?? null;
  const missingThere = state === "missing" ? machine : null;
  const setup = missingThere?.setup?.what === "lsp" ? missingThere.setup : null;
  const busy = missingThere?.setup?.state === "running";
  const word = s.not?.reason === "no_project" ? t("no project — syntax colors only")
    : s.trust ? t("not trusted") : s.refused ? t("not available") : missingThere ? (setup?.state === "running" ? t("being set up …") : setup?.state === "failed" ? t("not set up: it failed") : t("not set up"))
    : state ? t(STATE_WORD[state]) : s.error ? t("Error") : t("off");
  const interpreter = s.language === "python" && !missingThere && !s.refused && interpreterPossible(target, path) ? (st?.interpreter ? st.interpreter.split("/").slice(-3).join("/") : st?.interpreter === null ? t("no Python found") : t("Select interpreter")) : null;
  const handle = async (f: () => Promise<unknown>) => {
    setNotice("");
    try { await f(); } catch (e) { setNotice(String((e as Error)?.message ?? e)); }
    await refreshLspStatus(target, path);
  };
  const color = state === "error" || (state === "missing" && !machine) || setup?.state === "failed" ? "text-danger" : state === "memory" || state === "stopped" || missingThere || (s.refused && s.trust?.answer !== "no") ? "text-warn" : "";
  return (<>
    <Menu
      label={t("Language service: {name}", { name })}
      alignment="right"
      width={300}
      button={{ className: `${BUTTON} ${color}`, content: <span className="truncate" data-lsp-status={state ?? ""}>{`${name} · ${word}`}</span>, data: { "data-lsp-status-line": "" } }}
    >
      <div className="px-2.5 pb-1 pt-1 text-[11.5px] leading-snug text-dim" onClick={(e) => e.stopPropagation()}>
        <div className="font-medium text-fg">{name} · {word}</div>
        {st?.version && <div>{t("Version {v}", { v: st.version })}</div>}
        {st?.formatter && <div>{t("Formatter: {f}", { f: st.formatter })}</div>}
        {st?.interpreter && <div className="break-all">{t("Interpreter: {p}", { p: st.interpreter })}</div>}
        {missingThere && <div data-lsp-missing-there>{setup?.state === "running" ? t("The language servers are being loaded on {name}.", { name: missingThere.name }) : t("The language servers are not set up on {name}.", { name: missingThere.name })}{!missingThere.offered && setup?.state !== "running" ? ` ${t("Its service brings no list to load them from.")}` : ""}</div>}
        {setup?.state === "failed" && <div className="mt-1 break-words text-danger" data-lsp-setup-failed>{setup.error}</div>}
        {s.refused ? <div className="mt-1 break-words" data-lsp-refused>{notice || s.error}</div> : (st?.error || s.error || notice) && <div className="mt-1 break-words text-danger">{t("Last error: {msg}", { msg: notice || st?.error || s.error || "" })}</div>}
      </div>
      <MenuSeparator />
      {state === "stopped" && projectId ? (
        <MenuEntry label={t("Start instance")} onClick={() => void handle(() => startInstance(decodeURIComponent(projectId), instanceName))} />
      ) : setup?.state === "running" && missingThere ? (
        <MenuEntry label={t("Cancel")} onClick={() => void handle(() => cancelSetup(missingThere.id))} data={{ "data-lsp-setup-cancel": "" }} />
      ) : missingThere ? (
        <MenuEntry label={missingThere.download ? t("Set up on {name} ({size})", { name: missingThere.name, size: fmtBytes(missingThere.download) }) : t("Set up on {name}", { name: missingThere.name })} disabled={busy || !missingThere.offered}
          onClick={() => void handle(() => setupOnMachine(missingThere.id, { what: "lsp" }))} data={{ "data-lsp-setup": "" }} />
      ) : (
        <>
          {st?.trusted && <MenuEntry label={t("Stop trusting this folder")} onClick={() => void handle(() => answerFolderTrust(apiBase, { folder: st.trusted!, answer: null }))} data={{ "data-lsp-distrust": "" }} />}
          {s.trust && <MenuEntry label={t("Trust folder")} onClick={() => void handle(() => answerFolderTrust(apiBase, { folder: s.trust!.folder, answer: "yes" }))} data={{ "data-lsp-trust": "" }} />}
          <MenuEntry label={t("Restart")} disabled={state === "stopped" || state === "missing" || Boolean(s.refused)} onClick={() => void handle(() => lspCalls(target, "restart", { language: s.language, file: path }))} />
          <MenuEntry label={t("Stop##end")} disabled={state !== "ready" && state !== "starting" && state !== "error"} onClick={() => void handle(() => lspCalls(target, "stop", { language: s.language, file: path }))} />
        </>
      )}
    </Menu>
    {interpreter !== null && (
      <button type="button" onClick={() => selectInterpreter(target, path)} title={t("Python: Select Interpreter")} className={BUTTON} data-lsp-interpreter>
        <span className="truncate">{interpreter}</span>
      </button>
    )}
  </>);
}
