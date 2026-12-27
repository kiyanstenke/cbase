"use client";

// The question before a permission is asked for: what then may happen on the machine, said before the yes. The yes here is only a wish: it holds once
// somebody confirms it at the machine, or with a phone the machine knows. That is where the sheet ends, with what is left to do.
// At the machine itself the desktop app can ask there at once (`allow` of its bridge).
import { useState } from "react";
import { Hint, Modal, ModalTitle, ghost, primary } from "@/components/CbKit";
import { Way } from "@/components/machines/parts";
import { errorFields } from "@/lib/api";
import { setGrants, type GrantWish, type OwnMachine } from "@/lib/api/machines";
import { useT } from "@/lib/i18n";
import { confirmText, grantsWith, refusalText } from "@/lib/machines";
import { machineChanged, readMachinesAgain } from "@/lib/machines-store";
import { shellMachine, shellMachineCan, shellMachineId } from "@/lib/shell-bridge";

/** The PUT with the whole list. Somebody else changed the machine meanwhile (409 REV): once more on what holds now, the wish stays the same. */
export async function putGrant(machine: OwnMachine, wish: GrantWish, on: boolean): Promise<OwnMachine> {
  const put = (m: OwnMachine) => setGrants(m.id, { rev: m.rev, grants: grantsWith(m.grants, wish, on) });
  let after: OwnMachine;
  try { after = await put(machine); } catch (e) {
    const now = (e as { code?: string; machine?: OwnMachine }).machine;
    if (errorFields(e).code !== "REV" || !now) throw e;
    after = await put(now);
  }
  machineChanged(after);
  return after;
}

export function AllowMachine({ machine, wishes, onClose, onAllowed }: {
  machine: OwnMachine;
  /** What can be allowed here, the narrower first: a project, its workspace. */
  wishes: GrantWish[];
  onClose: () => void;
  /** It was asked for, and where that goes, it was also asked at this very machine. */
  onAllowed?: () => void;
}) {
  const t = useT();
  const [kind, setKind] = useState(wishes[0].kind);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState<OwnMachine | null>(null);
  const wish = wishes.find((w) => w.kind === kind) ?? wishes[0];
  const allow = async () => {
    setBusy(true);
    setError("");
    try {
      const after = await putGrant(machine, wish, true);
      // On this very machine nobody has to go anywhere: the app asks right here.
      if (shellMachineCan(window, "allow") && await shellMachineId(window, window.location.origin) === machine.id) {
        await shellMachine(window, "allow");
        await readMachinesAgain();
        onClose();
        onAllowed?.();
      } else setAsked(after);
    } catch (e) { setError(refusalText(e, t)); } finally { setBusy(false); }
  };
  const name = machine.name;
  if (asked) {
    const phone = asked.approvers.some((a) => a.known);
    return (
      <Modal onClose={onClose} width={440} label={t("Confirm on {name}", { name })} z="z-[70]">
        <ModalTitle hint={t("Until then nothing of {project} runs there.", { project: wish.name })}>{confirmText({ name, phone, approved: false }, t)}</ModalTitle>
        <div className="flex justify-end"><button type="button" className={primary} onClick={onClose} data-machine-allow-done>{t("OK")}</button></div>
      </Modal>
    );
  }
  return (
    <Modal onClose={onClose} width={460} label={t("Allow on {name}?", { name })} z="z-[70]">
      <ModalTitle>{wishes.length > 1 ? t("Allow on {name}?", { name }) : t("Allow {project} on {name}?", { project: wish.name, name })}</ModalTitle>
      {wishes.length > 1 && (
        <div className="cb-kit-pane mb-3 divide-y divide-edge/60 overflow-hidden rounded-2xl">
          {wishes.map((w) => (
            <Way key={w.kind} name="machine-allow" on={w.kind === kind} onPick={() => setKind(w.kind)} data={{ "data-machine-allow": w.kind }}
              title={w.kind === "project" ? t("Only {project}", { project: w.name }) : t("The workspace {name}, with all its projects", { name: w.name })} />
          ))}
        </div>
      )}
      <div className="space-y-2 text-[12.5px] leading-relaxed text-dim" data-machine-reach>
        <p>{t("Runs without asking, as you: it can read and change what you can.")}</p>
        <p>{t("Once a project is allowed, any agent outside a project container on this server can reach {name}, and so can anyone who takes over the server.", { name })}</p>
      </div>
      {error && <div className="mt-3"><Hint tone="danger">{error}</Hint></div>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={ghost} onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className={primary} onClick={() => void allow()} disabled={busy} data-machine-allow-yes>{t("Allow")}</button>
      </div>
    </Modal>
  );
}
