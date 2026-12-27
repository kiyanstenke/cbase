"use client";

// Settings → "Logins" (gateway mode only): the password vault. The list — website, user name, where it is allowed, standing permission — is
// there without opening it; every value needs the open vault. It opens with a passkey of the password manager; the password opens it only
// while it is set up and on the way to a passkey. In the Mac app all that happens in the app's own window, and this page shows the list alone.
//
// The parts live in components/vault, the vault itself in lib/vault/vault.ts. It closes when this page goes.
import { useRef, useState } from "react";
import { EmptyRow, Hint, Loading, Search, ghostSm, primary, quietDangerSm } from "@/components/CbKit";
import { Group, Row } from "@/components/settings/SettingsKit";
import { ChangePasswordSheet } from "@/components/vault/ChangePassword";
import { EntrySheet } from "@/components/vault/EntrySheet";
import { ImportSheet } from "@/components/vault/ImportSheet";
import { DeleteVaultSheet, ExportSheet, LogSheet, RewrapSheet, RotateSheet } from "@/components/vault/Manage";
import { NeverSheet } from "@/components/vault/NeverSheet";
import { SuggestedSheet } from "@/components/vault/SetAside";
import { placesText, usePlaces, type Places } from "@/components/vault/places";
import { ListUnread } from "@/components/vault/ListUnread";
import { day, useWork } from "@/components/vault/parts";
import { SetUpSheet } from "@/components/vault/SetUp";
import { EnrolSheet, OpenButton, WaysIn, supportText, useSupport } from "@/components/vault/WaysIn";
import { useGateway } from "@/lib/gateway";
import { useT } from "@/lib/i18n";
import { hasShellVault, openShellVault } from "@/lib/shell-bridge";
import type { Entry, OldClient } from "@/lib/vault/requests";
import { siteFrom, siteKey, siteText } from "@/lib/vault/sites";
import { codeOf } from "@/lib/vault/fault";
import { useVault, useVaultPage } from "@/lib/vault/use-vault";
import { vault, type There } from "@/lib/vault/vault";

type Open = "setup" | "enrol" | "add" | "import" | "export" | "log" | "never" | "suggested" | "rotate" | "rewrap" | "delete" | "password" | { entry: string } | null;

export function VaultSettings() {
  const { state, failure } = useVaultPage();
  const username = useGateway()?.user.username ?? "";
  const places = usePlaces();
  const [sheet, setSheet] = useState<Open>(null);
  const close = () => setSheet(null);
  // The sheets stand beside the page, not in it: when the vault turns out to be gone, set up anew or unreadable while something is being
  // typed, the page changes and the sheet stays. One of a login that was deleted elsewhere keeps what it had and asks what to do.
  const id = typeof sheet === "object" && sheet ? sheet.entry : null;
  const last = useRef<Entry | undefined>(undefined), known = useRef<There | null>(null);
  if (state?.is === "there") known.current = state;
  last.current = (state?.is === "there" ? state.entries.find((e) => e.id === id) : undefined) ?? (last.current?.id === id ? last.current : undefined);
  const chosen = last.current;
  // Somebody else signed in here: nothing of the former account stays on the screen, whatever is open.
  if (codeOf(failure) === "OTHER_ACCOUNT") return <Group><ListUnread failure={failure} /></Group>;
  return (
    <>
      <Page places={places} onSheet={setSheet} />
      {sheet === "setup" && state && state.is !== "old" && <SetUpSheet username={username} needsNewPassword={state.needsNewPassword} onClose={close} />}
      {chosen && <EntrySheet key={chosen.id} entry={chosen} places={places} onClose={close} />}
      {sheet === "add" && <EntrySheet entry={null} places={places} onClose={close} />}
      {sheet === "import" && <ImportSheet places={places} onClose={close} />}
      {sheet === "enrol" && known.current && <EnrolSheet username={username} there={known.current} onClose={close} />}
      {sheet === "log" && <LogSheet onClose={close} />}
      {sheet === "never" && known.current && <NeverSheet never={known.current.never ?? []} onClose={close} />}
      {sheet === "suggested" && <SuggestedSheet aside={(state?.is === "there" ? state : known.current)?.aside ?? []} onClose={close} />}
      {sheet === "export" && known.current && <ExportSheet there={known.current} onClose={close} />}
      {sheet === "rotate" && <RotateSheet username={username} onClose={close} />}
      {sheet === "rewrap" && <RewrapSheet username={username} none={known.current?.password.state === "none"} onClose={close} />}
      {sheet === "delete" && <DeleteVaultSheet username={username} onClose={close} />}
      {sheet === "password" && <ChangePasswordSheet username={username} onClose={close} />}
    </>
  );
}

function Page({ places, onSheet: setSheet }: { places: Places; onSheet: (s: Open) => void }) {
  const t = useT();
  const { state, failure, open } = useVault();
  const support = useSupport();
  const inApp = hasShellVault(typeof window === "undefined" ? null : window);
  const appWindow = (page: "setup" | "logins") => void openShellVault(window, page).then(vault.load);

  const unread = !!failure && <Group><ListUnread failure={failure} /></Group>;
  if (!state) return <>{unread || <Loading />}</>;
  if (state.is === "old") return <Group><Row title={t("This server is too old for this. It needs cbase 0.16 or newer.")}>{null}</Row></Group>;
  if (state.is === "none") {
    return (
      <div>
        {unread}
        {state.gone && (
          <Group>
            <Row title={t("There was a vault here")} hint={t("This browser has seen one. It was deleted, or the server went back to an older state.")}>
              <button type="button" className={ghostSm} onClick={() => void vault.forgetVault()} data-vault-gone>{t("Understood")}</button>
            </Row>
          </Group>
        )}
        <Group title={t("Vault")} hint={t("Agents sign in to websites with your logins and never see the passwords.")}>
          <Row title={t("No vault yet")} hint={!inApp && support !== "maybe" ? supportText(support, t) : t("Passwords are encrypted on your devices. The server sees websites and user names only.")}>
            <button type="button" className={`${primary} disabled:opacity-40`} disabled={!inApp && (support === null || support === "no-page")} onClick={() => (inApp ? appWindow("setup") : setSheet("setup"))} data-vault-setup>{t("Set up…")}</button>
          </Row>
          <OldClients all={state.oldClients} />
        </Group>
      </div>
    );
  }

  return (
    <div>
      {unread}
      <Notices there={state} open={open} inApp={inApp} onSheet={setSheet} />
      <Logins there={state} open={open} inApp={inApp} onSheet={setSheet} onApp={() => appWindow("logins")} places={places} />
      {!inApp && <WaysIn there={state} open={open} onRotate={() => setSheet("rotate")} />}
      <Group title={t("Manage")}>
        <Row title={t("Log")}><button type="button" className={ghostSm} onClick={() => setSheet("log")} data-vault-log-open>{t("Show…")}</button></Row>
        {!inApp && !!state.aside?.some((a) => a.kind === "new") && <Row title={t("Suggested, not confirmed")} hint={t("Passwords cbase made for a website, which has not been seen to take them.")}><button type="button" className={ghostSm} onClick={() => setSheet("suggested")} data-vault-suggested-open>{t("Show…")}</button></Row>}
        {!!state.never?.length && <Row title={t("Never ask to save")} hint={t("Logins you type at these websites are not offered for saving.")}><button type="button" className={ghostSm} onClick={() => setSheet("never")} data-vault-never-open>{t("Show…")}</button></Row>}
        {!inApp && (
          <>
            {open && <Row title={t("Export")}><button type="button" className={ghostSm} onClick={() => setSheet("export")}>{t("Export…")}</button></Row>}
            {open && <Row title={t("New key")} hint={t("After a lost device.")}><button type="button" className={ghostSm} onClick={() => setSheet("rotate")}>{t("New key…")}</button></Row>}
            {state.judgement !== "other" && state.judgement !== "oldKey" && <Row title={t("Password")} hint={t("Signs you in and opens the vault.")}><button type="button" className={ghostSm} onClick={() => setSheet("password")}>{t("Change password…")}</button></Row>}
            <Row title={t("Delete the vault")}><button type="button" className={quietDangerSm} onClick={() => setSheet("delete")}>{t("Delete…")}</button></Row>
          </>
        )}
      </Group>
    </div>
  );
}

/** What a person has to know before they trust the list. */
function Notices({ there, open, inApp, onSheet }: { there: There; open: boolean; inApp: boolean; onSheet: (s: Open) => void }) {
  const t = useT();
  const work = useWork();
  const { judgement, password, needsNewPassword } = there;
  const former = !inApp && password.state === "former", none = !inApp && password.state === "none";
  if (judgement === "ok" && !former && !none && password.state !== "locked" && !there.oldClients.length) return null;
  const forget = <button type="button" className={ghostSm} onClick={() => void work.run(vault.forgetServer)} data-vault-forget>{t("Forget this server")}</button>;
  return (
    <Group>
      {judgement === "older" && (
        <Row title={t("The server went back to an older state")} hint={t("Changes from the time after it are missing. Somebody restored a backup, or the server is not telling the truth.")}>
          <button type="button" className={ghostSm} onClick={vault.acceptState} data-vault-accept>{t("Understood")}</button>
        </Row>
      )}
      {judgement === "other" && (
        <Row title={t("The vault was set up again")} hint={t("It is not the one this browser knows. If that was not you, do not type a password here.")}>
          <button type="button" className={ghostSm} onClick={vault.acceptState} data-vault-accept>{t("It was me")}</button>
        </Row>
      )}
      {judgement === "oldKey" && <Row title={t("The vault stays closed here")} hint={t("The server shows one with an older key than this browser has seen. If you restored a backup on purpose, this browser can forget what it knows.")}>{forget}</Row>}
      {password.state === "locked" && <Row title={t("The server's key file is missing")} hint={t("The vault opens with passkeys and apps only, and standing permissions rest. Tell the person who runs the server.")}>{null}</Row>}
      {former && (
        <Row title={t("The vault opens with a former password")} hint={needsNewPassword ? t("An admin reset your password. Choose a new one, and the vault opens with that.") : t("Bring both together, so that you need only one.")}>
          {needsNewPassword || !open
            ? <button type="button" className={ghostSm} onClick={() => onSheet("password")}>{t("Change password…")}</button>
            : <button type="button" className={ghostSm} onClick={() => onSheet("rewrap")}>{t("Bring together…")}</button>}
        </Row>
      )}
      {none && (
        <Row title={t("No password opens the vault")} hint={open ? t("If you lose your passkeys and apps, it is lost. Let your sign-in password open it as well.") : t("Open it with a passkey or an app. Then your sign-in password can open it as well.")}>
          {open && <button type="button" className={ghostSm} onClick={() => onSheet(needsNewPassword ? "password" : "rewrap")} data-vault-repair>{needsNewPassword ? t("Change password…") : t("Use the password…")}</button>}
        </Row>
      )}
      <OldClients all={there.oldClients} />
    </Group>
  );
}

/** Apps from before 0.16 that still send the readable password. */
function OldClients({ all }: { all: OldClient[] }) {
  const t = useT();
  if (!all.length) return null;
  return <Row title={t("An older app still sends your password in readable form")} hint={all.map((c) => `${c.client ?? t("Unknown app")}, ${day(c.lastSeen)}`).join(" · ") + ` — ${t("update it and sign in again.")}`}>{null}</Row>;
}

function Logins({ there, open, inApp, onSheet, onApp, places }: { there: There; open: boolean; inApp: boolean; onSheet: (s: Open) => void; onApp: () => void; places: Places }) {
  const t = useT();
  const [search, setSearch] = useState("");
  // A pasted address, and a name with an umlaut as a person writes it, are looked for the way they are stored.
  const wanted = search.trim().toLowerCase(), site = siteFrom(search);
  const rows = there.entries
    .filter((e) => !wanted || e.username.toLowerCase().includes(wanted) || e.sites.some((s) => siteText(s).includes(wanted) || (site !== null && siteText(s).includes(siteText(site)))))
    .sort((a, b) => siteKey(a.sites[0] ?? "").localeCompare(siteKey(b.sites[0] ?? ""), undefined, { numeric: true }) || a.username.localeCompare(b.username));
  const support = useSupport(), canOpen = support !== "no-page" && (support !== "no" || vault.passkeysHere().length > 0);
  const mayOpen = there.judgement !== "oldKey" && there.judgement !== "other";
  return (
    <>
      <Group title={t("Vault")}>
        {inApp ? (
          <Row title={t("Your logins open in a window of the app")}><button type="button" className={primary} onClick={onApp} data-vault-app>{t("Open…")}</button></Row>
        ) : (
          <Row folds={open} title={open ? t("The vault is open") : t("The vault is closed")} hint={open ? t("It closes when you leave this page, or after two minutes.") : mayOpen && !canOpen ? supportText(support, t) : undefined}>
            {open ? (
              <span className="flex flex-wrap gap-2 @xl/kit:justify-end">
                <button type="button" className={ghostSm} onClick={() => onSheet("add")} data-vault-add>{t("Add…")}</button>
                <button type="button" className={ghostSm} onClick={() => onSheet("import")} data-vault-import>{t("Import…")}</button>
                {vault.passkeysHere().length === 0 && <button type="button" className={ghostSm} onClick={() => onSheet("enrol")} data-vault-enrol>{t("Set up a passkey…")}</button>}
                <button type="button" className={ghostSm} onClick={vault.lock} data-vault-lock>{t("Close")}</button>
              </span>
            ) : mayOpen && canOpen && <OpenButton onEnrol={() => onSheet("enrol")} />}
          </Row>
        )}
      </Group>
      <Group title={t("Logins")}>
        {there.entries.length > 5 && <div className="px-3.5 py-2.5"><Search value={search} onChange={setSearch} placeholder={t("Search by website or user name")} className="w-full" /></div>}
        {there.entries.length === 0 && <EmptyRow>{t("None yet.")}</EmptyRow>}
        {there.entries.length > 0 && rows.length === 0 && <EmptyRow>{t("Nothing found.")}</EmptyRow>}
        {rows.map((e) => (
          <button key={e.id} type="button" onClick={() => onSheet({ entry: e.id })} className="flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-hover" data-vault-entry={e.id}>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium [overflow-wrap:anywhere]">{e.sites.map(siteText).join(", ")}</span>
              <span className="block truncate text-[12px] text-dim">{e.username || t("Without a user name")}</span>
            </span>
            <span className="flex min-w-0 max-w-[45%] shrink-0 flex-col items-end text-[11.5px] text-dim">
              <span className="max-w-full truncate">{placesText(e.scopes, places.value, t)}</span>
              {e.rejectedAt !== null ? <span className="text-warn">{e.rejectedPurpose === "code" ? t("Code refused") : t("Password refused")}</span> : e.standing && <span>{t("Standing permission")}</span>}
            </span>
          </button>
        ))}
      </Group>
    </>
  );
}
