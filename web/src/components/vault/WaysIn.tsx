"use client";
// Opening the vault in a browser, and the ways into it: the passkey of this address, its enrolment, the list of devices and passkeys.
import { useContext, useEffect, useState } from "react";
import { Hint, field, ghostSm, primary, quietDangerSm } from "@/components/CbKit";
import { Group, Row } from "@/components/settings/SettingsKit";
import { Labelled, Say, Sheet, day, useWork } from "@/components/vault/parts";
import { SecretField } from "@/components/vault/SecretField";
import { useGateway } from "@/lib/gateway-user";
import { useT } from "@/lib/i18n";
import { RoomContext, type Room } from "@/lib/modal-room";
import { LIMITS } from "@/lib/vault/contract";
import { codeOf } from "@/lib/vault/fault";
import { hostHere, passkeySupport } from "@/lib/vault/passkey";
import type { WayIn } from "@/lib/vault/requests";
import { useVault } from "@/lib/vault/use-vault";
import { vault, type There } from "@/lib/vault/vault";

export type Support = "no-page" | "no" | "maybe" | null;
/** Whether this browser may have a passkey here; null = not known yet. */
export function useSupport(): Support {
  const [s, setS] = useState<Support>(null);
  useEffect(() => { let on = true; void passkeySupport().then((x) => { if (on) setS(x); }); return () => { on = false; }; }, []);
  return s;
}
export function supportText(s: Support, t: ReturnType<typeof useT>): string {
  return s === "no-page" ? t("This address cannot open a vault: that needs https and a host name. Use the app, or the https address of this server.")
    : s === "no" ? t("This browser cannot open a vault with a passkey. The logins stay closed here; use the app or another browser.") : "";
}

/** The list of the vault says which passkeys belong to this address, not which browser holds them: one that lacks it shows as "not confirmed".
 *  `missed`: that has just happened, so the way to a passkey of its own is offered as well. */
export function useMissed() {
  const [missed, setMissed] = useState(false);
  const open = async () => { setMissed(false); try { await vault.openWithPasskey(); } catch (e) { setMissed(codeOf(e) === "PASSKEY_CANCELLED"); throw e; } };
  return { missed, open, forget: () => setMissed(false) };
}
export function Missed({ disabled, onEnrol }: { disabled: boolean; onEnrol: () => void }) {
  const t = useT();
  return <div className="flex flex-wrap items-center justify-between gap-3" data-vault-missed><Say>{t("Is the passkey not in this browser? Then set one up here.")}</Say><button type="button" className={`${ghostSm} disabled:opacity-40`} disabled={disabled} onClick={onEnrol} data-vault-enrol>{t("Set up a passkey…")}</button></div>;
}

/** Opens with the passkey of this address, or leads to making one. Where neither can be, the page says so instead (supportText).
 *  `onEnrol` is told the sheet the button stands in, if it does. `small`: in a sheet; there another passkey is offered only once the one there is was missed. */
export function OpenButton({ onEnrol, small = false }: { onEnrol: (from: Room | null) => void; small?: boolean }) {
  const from = useContext(RoomContext);
  const t = useT();
  const work = useWork();
  useVault();
  const support = useSupport();
  const { missed, open } = useMissed();
  const known = vault.passkeysHere().length > 0;
  const look = small ? ghostSm : primary;
  return (
    <span className="flex min-w-0 flex-col items-end gap-1.5">
      <span className="flex flex-col items-end gap-2 sm:flex-row">
        {known && <button type="button" className={`${look} disabled:opacity-40`} disabled={work.running} onClick={() => void work.run(open)} data-vault-open>{work.running ? t("Waiting for the passkey…") : t("Open with passkey")}</button>}
        {(!known || !small) && <button type="button" className={`${known ? ghostSm : look} disabled:opacity-40`} disabled={support === null} onClick={() => onEnrol(from)} data-vault-enrol>{known ? t("Another passkey…") : t("Set up a passkey…")}</button>}
      </span>
      {work.error && <span className="text-[12px] text-danger" role="alert">{work.error}</span>}
      {known && small && missed && <Missed disabled={work.running || support === null} onEnrol={() => onEnrol(from)} />}
    </span>
  );
}

/** For a sheet that needs the vault while it is closed: `start` leads to a passkey, over that sheet; `then` runs when the vault is open at the end of it. `sheet` has to
 *  stand where it is drawn whether the vault is open or not; wherever that is, it belongs to the sheet with the button in all its steps. */
export function useEnrol(): { start: (from: Room | null, then?: () => void) => void; sheet: React.ReactNode } {
  const username = useGateway()?.user.username ?? "", { state } = useVault();
  const [on, setOn] = useState<{ from: Room | null; then?: () => void } | null>(null);
  const close = () => { setOn(null); if (vault.snapshot().open) on?.then?.(); };
  const own = (e: React.SyntheticEvent) => e.stopPropagation(); // its form is none of the sheet below: React passes events on along the components
  return { start: (from, then) => setOn({ from, then }),
    sheet: on && state?.is === "there" && <RoomContext value={on.from}><div onSubmit={own} onInput={own} onChange={own}><EnrolSheet username={username} there={state} onClose={close} /></div></RoomContext> };
}

/** Two steps, because a browser shows the passkey dialog only right after a click. `stays`: the vault was open before and stays open. */
export function EnrolSheet({ username, there, onClose }: { username: string; there: There; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const { open } = useVault();
  const [stays] = useState(open);
  const [password, setPassword] = useState("");
  const former = there.password.state === "former";
  // Opened with the password for the passkey alone: without one, the vault closes again.
  const close = () => { if (!stays) vault.lock(); onClose(); };
  if (!open && there.password.state === "none") return <Sheet title={t("Set up a passkey")} onClose={close}><Say>{t("No password opens your vault, only a passkey or an app. Open it with one of them, then it can open with your password again.")}</Say></Sheet>;
  if (!open) {
    return (
      <Sheet title={t("Set up a passkey")} work={work} onClose={close} ready={!!password}
             hint={t("Your password manager keeps the passkey. From then on it opens the vault at this address, and the password is not asked for again.")}
             submit={{ label: t("Continue"), busy: t("Checking…"), run: () => void work.run(async () => { await vault.openWithPassword(password); setPassword(""); }) }}>
        <Labelled label={former ? t("Password from before the reset") : t("Password")} hint={former ? t("Your vault still opens with it.") : undefined}>
          <SecretField text={password} onText={setPassword} autoComplete="current-password" autoFocus data={{ "data-vault-field": "password" }} />
        </Labelled>
        <Say>{t("This page comes from your server. Whoever has taken it over could read what you type here.")}</Say>
      </Sheet>
    );
  }
  return <Sheet key="passkey" title={t("Set up a passkey")} onClose={close} closeLabel={t("Cancel")}><PasskeyStep username={username} onDone={onClose} /></Sheet>;
}

/** Makes the passkey: in the sheet above, and at the end of set-up and of a new key. */
export function PasskeyStep({ username, onDone }: { username: string; onDone: () => void }) {
  const t = useT();
  const work = useWork();
  const support = useSupport();
  const [label, setLabel] = useState(() => (/Mac/.test(navigator.userAgent) ? "Mac" : /Windows/.test(navigator.userAgent) ? "Windows" : /Android/.test(navigator.userAgent) ? "Android" : "Browser"));
  if (support === "no" || support === "no-page") return <Say>{supportText(support, t)}</Say>;
  return (
    <div className="space-y-3">
      <Say>{t("The passkey belongs to {host}. Your password manager asks up to three times: once to make it, twice to try it.", { host: hostHere() })}</Say>
      <Labelled label={t("Name in the list")}>
        <input className={`${field} w-full`} value={label} maxLength={LIMITS.label} onChange={(e) => setLabel(e.target.value)} />
      </Labelled>
      {work.error && <Hint tone="danger">{work.error}</Hint>}
      <button type="button" className={`${primary} disabled:opacity-40`} disabled={work.running || !label.trim() || support === null} data-vault-passkey
              onClick={() => void work.run(() => vault.addPasskey(label.trim(), username)).then((ok) => { if (ok) onDone(); })}>
        {work.running ? t("Waiting for the passkey…") : t("Make a passkey")}
      </button>
    </div>
  );
}

export function WaysIn({ there, open, onRotate }: { there: There; open: boolean; onRotate: () => void }) {
  const t = useT();
  const [leaving, setLeaving] = useState<WayIn | null>(null);
  const [gone, setGone] = useState(false);
  return (
    <>
      <Group title={t("Devices and passkeys")}>
        {there.waysIn.length === 0 && <Row title={<span className="text-dim">{t("None yet.")}</span>}>{null}</Row>}
        {there.waysIn.map((w) => (
          <Row key={w.id} title={w.label || t("Without a name")} hint={`${w.kind === "passkey" ? t("Passkey for {host}", { host: w.rpId }) : t("App on this device")} · ${w.lastUsedAt === null ? t("never used") : t("last used {date}", { date: day(w.lastUsedAt) })}`}>
            {open && <button type="button" className={quietDangerSm} onClick={() => setLeaving(w)} data-vault-way={w.id}>{t("Remove…")}</button>}
          </Row>
        ))}
        {gone && (
          <Row title={t("Did somebody else have it?")} hint={t("What it saw while the vault was open, it keeps. A new key locks it out for good.")}>
            {open && <button type="button" className={ghostSm} onClick={onRotate}>{t("New key…")}</button>}
          </Row>
        )}
      </Group>
      {leaving && <RemoveWay way={leaving} onClose={() => setLeaving(null)} onGone={() => { setLeaving(null); setGone(true); }} />}
    </>
  );
}
function RemoveWay({ way, onClose, onGone }: { way: WayIn; onClose: () => void; onGone: () => void }) {
  const t = useT();
  const work = useWork();
  return (
    <Sheet title={t("Remove “{name}”?", { name: way.label || t("Without a name") })} work={work} onClose={onClose} danger
           hint={way.kind === "device" ? t("It can no longer open the vault and is signed out.") : t("It no longer opens the vault. Delete the passkey in your password manager as well.")}
           submit={{ label: t("Remove"), busy: t("Removing…"), run: () => void work.run(async () => { try { await vault.removeWay(way.id); } catch (e) { if (codeOf(e) !== "NOT_FOUND") throw e; } }).then((ok) => { if (ok) onGone(); }) }} />
  );
}
