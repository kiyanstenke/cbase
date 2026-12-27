"use client";

// Connecting a machine. In the desktop app one click: its main process does it in a window of its own, the page can neither name a pairing nor
// see its secret. Everywhere else the machine shows a code, and here it is confirmed: with the name and the system the machine gave, and only then.
// Connecting allows nothing yet.
import { useEffect, useState } from "react";
import { Hint, Modal, ModalTitle, field, ghost, ghostSm, primary } from "@/components/CbKit";
import { Command } from "@/components/machines/parts";
import { Row } from "@/components/settings/SettingsKit";
import { errorFields } from "@/lib/api";
import { approvePairing, readPairing, type OpenPairing } from "@/lib/api/machines";
import { useT } from "@/lib/i18n";
import { installLine, platformText, refusalText, typedCode } from "@/lib/machines";
import { readMachinesAgain } from "@/lib/machines-store";
import { shellMachine, shellMachineCan, shellMachineId } from "@/lib/shell-bridge";

/** Which machine this page runs on, asked of the desktop app: its id, null: not connected, undefined: a browser, or not known yet. */
export function useThisMachine(tick: unknown = null): string | null | undefined {
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void shellMachineId(window, window.location.origin).then((x) => { if (alive) setId(x); });
    return () => { alive = false; };
  }, [tick]);
  return id;
}

export function ConnectThisMachine({ label, onDone, className = primary }: { label?: string; onDone?: () => void; className?: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connect = async () => {
    setBusy(true);
    setError("");
    try { await shellMachine(window, "connect"); await readMachinesAgain(); onDone?.(); } catch (e) { setError(errorFields(e).text); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={() => void connect()} data-machine-connect-here>{label ?? t("Connect this machine")}</button>
      {error && <Hint tone="danger">{error}</Hint>}
    </>
  );
}

/** The rows of the settings page: this machine by click, another one with its code. */
export function ConnectRows({ thisMachine, packages }: { thisMachine: string | null | undefined; packages: string[] | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      {thisMachine === null && shellMachineCan(window, "connect") && (
        <Row title={t("This machine##here")} folds><ConnectThisMachine label={t("Connect")} /></Row>
      )}
      <Row title={t("Another machine")} hint={packages?.length === 0 ? t("This server has no package for machines yet.") : t("Run this on it, then enter the code it shows.")} folds>
        <button type="button" className={ghostSm} onClick={() => setOpen(true)} data-machine-connect-code>{t("Connect with a code")}</button>
      </Row>
      {packages !== null && packages.length > 0 && <div className="px-3.5 py-2.5"><Command text={installLine(window.location.origin)} /></div>}
      {open && <ConnectWithCode onClose={() => setOpen(false)} />}
    </>
  );
}

export function ConnectWithCode({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ code: string; pairing: OpenPairing } | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const code = typedCode(text);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await work(); } catch (e) {
      setError(refusalText(e, t));
      if (errorFields(e).code === "CODE_UNKNOWN") setFound(null);
    } finally { setBusy(false); }
  };
  const look = () => run(async () => { if (code) setFound({ code, pairing: await readPairing(code) }); });
  const confirm = () => run(async () => { if (found) { await approvePairing(found.code); setDone(true); void readMachinesAgain(); } });
  const name = found?.pairing.name ?? "";
  return (
    <Modal onClose={onClose} width={420} label={t("Connect with a code")} z="z-[70]">
      {done ? (
        <>
          <ModalTitle hint={t("It asks there once more, then it stands here. Nothing is allowed on it yet.")}>{t("Now go on at {name}", { name })}</ModalTitle>
          <div className="flex justify-end"><button type="button" className={primary} onClick={onClose} data-machine-code-done>{t("OK")}</button></div>
        </>
      ) : found ? (
        <>
          <ModalTitle hint={t("Only confirm a code you see on your own machine right now.")}>{t("Connect {name}?", { name })}</ModalTitle>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12.5px]" data-machine-pairing>
            <dt className="text-dim">{t("System")}</dt><dd className="min-w-0 [overflow-wrap:anywhere]">{platformText(found.pairing.platform)}</dd>
            <dt className="text-dim">{t("Code##pairing")}</dt><dd className="font-mono tracking-wider">{found.code.slice(0, 4)} {found.code.slice(4)}</dd>
          </dl>
          {error && <div className="mt-3"><Hint tone="danger">{error}</Hint></div>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className={ghost} onClick={onClose}>{t("Cancel")}</button>
            <button type="button" className={primary} disabled={busy} onClick={() => void confirm()} data-machine-code-yes>{t("Connect")}</button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void look(); }}>
          <ModalTitle>{t("Which code does the machine show?")}</ModalTitle>
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label={t("Code##pairing")} placeholder="ABCD EFGH" maxLength={16} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            className={`${field} w-full py-2.5 text-center font-mono text-[18px] uppercase tracking-[0.2em]`} data-machine-code />
          {error && <div className="mt-3"><Hint tone="danger">{error}</Hint></div>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className={ghost} onClick={onClose}>{t("Cancel")}</button>
            <button type="submit" className={primary} disabled={busy || !code} data-machine-code-look>{t("Continue")}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
