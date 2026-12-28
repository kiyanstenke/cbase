"use client";

// Loading a program on a connected machine and signing in to it there: one piece, for the machine's own page in the settings (MachineDetail.tsx) and for
// the sheet of a chat that is to go there and could not begin a turn yet (MissingThere). What is being loaded, that it failed and that it can be ended are
// the state of the machine, not of the place that asked: both say the same.
import { useEffect, useState } from "react";
import { AuthLoginConsole } from "@/components/AuthLoginConsole";
import { Spinner, ghostSm } from "@/components/CbKit";
import { cancelSetup, measureMachine, setupOnMachine, signInPath, type PlaceMachine, type SetupBody } from "@/lib/api/machines";
import { useT } from "@/lib/i18n";
import { cliMissing, missingText, missingWay } from "@/lib/machines";
import { readMachinesAgain } from "@/lib/machines-store";
import { fmtBytes } from "@/lib/services-status";
import { told } from "@/lib/told";

export const CLIS = [["claude", "Claude Code"], ["codex", "Codex"]] as const;
export type Cli = (typeof CLIS)[number][0];
type What = SetupBody["what"];
const programName = (what: What, t: (key: string) => string) => (what === "lsp" ? t("Language servers") : CLIS.find(([id]) => id === what)![1]);

/** `label`: what the button says in place of the word, before the size. */
export function SetupButton({ here, what, bytes, may, label, onError }: { here: PlaceMachine; what: What; bytes?: number | null; may: boolean; label?: string; onError: (text: string) => void }) {
  const t = useT();
  // Read again after a refusal, too: it may say that somebody else has begun it meanwhile.
  const go = (work: () => Promise<unknown>) => () => void told(async () => { onError(""); try { await work(); } finally { await readMachinesAgain(); } }, onError)();
  if (here.setup?.state === "running" && here.setup.what === what) {
    return <span className="flex items-center gap-2 text-[12px] text-dim" data-machine-setup-running={what}><Spinner />{t("Being loaded …")}<button type="button" className={ghostSm} onClick={go(() => cancelSetup(here.id))} data-machine-setup-cancel>{t("Cancel")}</button></span>;
  }
  return <button type="button" className={ghostSm} disabled={!may || here.setup?.state === "running"} onClick={go(() => setupOnMachine(here.id, { what }))} data-machine-setup={what}>{label ? (bytes ? `${label} (${fmtBytes(bytes)})` : label) : (bytes ? t("Load ({size})", { size: fmtBytes(bytes) }) : t("Load##setup"))}</button>;
}

/** Why the last one could not be loaded; null when nothing failed. `only`: only this one. */
export function SetupFailed({ here, only }: { here: PlaceMachine; only?: What }) {
  const t = useT();
  const failed = here.setup?.state === "failed" ? here.setup : null;
  if (!failed || (only && failed.what !== only)) return null;
  return <span className="text-danger" data-machine-setup-failed>{t("{what} could not be loaded: {error}", { what: programName(failed.what, t), error: failed.error })}</span>;
}

/** The console of a sign-in there. `isThis`: the browser of this very machine opens; elsewhere nobody sits at it. */
export function SignInThere({ machineId, provider, isThis, onExit, onCancel }: { machineId: string; provider: Cli; isThis: boolean; onExit: () => void; onCancel: () => void }) {
  const t = useT();
  return (
    <div data-machine-signin-open>
      <AuthLoginConsole key={provider} connectPath={signInPath(machineId)} connectBody={{ provider, ...(isThis ? {} : { remote: true }) }} title={provider === "claude" ? "Claude sign-in" : "Codex sign-in"} elsewhere onExit={onExit} />
      <div className="mt-2 flex justify-end"><button type="button" className={ghostSm} onClick={onCancel}>{t("Cancel")}</button></div>
    </div>
  );
}

/** What the machine says about itself after something changed there. */
export function useMeasure(machineId: string, onError: (text: string) => void) {
  const [measuring, setMeasuring] = useState(false);
  const measure = async () => {
    setMeasuring(true);
    await told(async () => { onError(""); await measureMachine(machineId); await readMachinesAgain(); }, onError)();
    setMeasuring(false);
  };
  return { measuring, measure };
}

/** What a turn of this provider still needs there, and the way to it on the spot; nothing once it is there. */
export function MissingThere({ here, isThis, provider }: { here: PlaceMachine; isThis: boolean; provider: string }) {
  const t = useT();
  const [error, setError] = useState("");
  const [signing, setSigning] = useState(false);
  const { measuring, measure } = useMeasure(here.id, setError);
  const missing = cliMissing(here.checks, provider), lack = missing?.what ?? "", loading = here.setup?.state === "running" ? here.setup.what : null;
  // What could not be done is over with the state it was said in: the program came, or the machine is back.
  useEffect(() => { if (here.connected) setError(""); }, [lack, here.connected]);
  // The console stays until its person or its program ends it, whatever is measured meanwhile.
  if (!missing && !signing && !error) return null;
  const may = here.connected && !here.stopped, cli = provider as Cli;
  return (
    <div className="mb-3 space-y-2 text-[12.5px] leading-relaxed" data-machine-signin-hint={lack}>
      {missing && !signing && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="min-w-0 flex-1 basis-48">{missingText(missing, t)}</span>
          {missing.what === "load" ? <SetupButton here={here} what={cli} bytes={here.checks?.cli?.[cli]?.bytes} may={may} label={missingWay(missing, here.name, t)} onError={setError} />
            : measuring ? <Spinner />
              : <button type="button" className={ghostSm} disabled={!may} onClick={() => { setError(""); setSigning(true); }} data-machine-signin={cli}>{missingWay(missing, here.name, t)}</button>}
        </div>
      )}
      {!here.connected ? <p className="text-dim" data-machine-program-away>{t("{name} is not connected", { name: here.name })}.</p>
        : missing?.what === "load" && loading && loading !== cli && <p className="text-dim" data-machine-program-busy>{t("{what} is being loaded there first.", { what: programName(loading, t) })}</p>}
      {missing?.what === "load" && <p className="empty:hidden"><SetupFailed here={here} only={cli} /></p>}
      {error && <p className="text-danger">{error}</p>}
      {signing && <SignInThere machineId={here.id} provider={cli} isThis={isThis} onCancel={() => setSigning(false)} onExit={() => { setSigning(false); void measure(); }} />}
    </div>
  );
}
