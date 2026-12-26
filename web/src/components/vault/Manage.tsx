"use client";
// The rarer steps of the vault: a new key, the file of an export, deleting everything, the sign-in password for a vault that opens with
// another one, and the log.
import { useCallback, useEffect, useState } from "react";
import { Hint, Loading, field, ghost } from "@/components/CbKit";
import { Labelled, Say, Sheet, useWork, when } from "@/components/vault/parts";
import { SecretField } from "@/components/vault/SecretField";
import { PasskeyStep } from "@/components/vault/WaysIn";
import { useT } from "@/lib/i18n";
import { csvOf } from "@/lib/vault/csv";
import { signInName } from "@/lib/vault/memory";
import { readLog, type LogRow } from "@/lib/vault/requests";
import { siteText } from "@/lib/vault/sites";
import { logKindText, outcomeText } from "@/lib/vault/texts";
import { vault, type There } from "@/lib/vault/vault";

const LOG_PAGE = 50;

function PasswordField({ text, onText, label, autoFocus = true }: { text: string; onText: (s: string) => void; label?: string; autoFocus?: boolean }) {
  const t = useT();
  return <Labelled label={label ?? t("Password")}><SecretField text={text} onText={onText} autoComplete="current-password" autoFocus={autoFocus} data={{ "data-vault-field": "password" }} /></Labelled>;
}

export function RotateSheet({ username, onClose }: { username: string; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const [password, setPassword] = useState("");
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <Sheet title={t("The vault has a new key")} onClose={onClose} closeLabel={t("Done")}>
        <Say>{t("All devices and passkeys have to be set up again, this browser as well.")}</Say>
        <PasskeyStep username={username} onDone={onClose} />
      </Sheet>
    );
  }
  return (
    <Sheet title={t("New key for the vault")} work={work} onClose={onClose} ready={!!password}
           hint={t("Every login is encrypted anew here. No device or passkey opens the vault any more until you set it up again. For the case that a device was lost or somebody else had it.")}
           submit={{ label: t("Make a new key"), busy: t("Encrypting…"), run: () => void work.run(async () => { await vault.rotate(username, password); setPassword(""); }).then((ok) => { if (ok) setDone(true); }) }}>
      <PasswordField text={password} onText={setPassword} />
    </Sheet>
  );
}

export function RewrapSheet({ username, none, onClose }: { username: string; /** No password opens the vault. */ none: boolean; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const [password, setPassword] = useState("");
  return (
    <Sheet title={t("Open the vault with your sign-in password")} work={work} onClose={onClose} ready={!!password} hint={none ? t("Until now no password opens it.") : t("Until now it opens with a former password.")}
           submit={{ label: t("Continue"), busy: t("Checking…"), run: () => void work.run(() => vault.rewrap(username, password)).then((ok) => { if (ok) onClose(); }) }}>
      <PasswordField text={password} onText={setPassword} />
    </Sheet>
  );
}

export function DeleteVaultSheet({ username, onClose }: { username: string; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  return (
    <Sheet title={t("Delete the vault?")} work={work} onClose={onClose} danger ready={!!password && signInName(name) === signInName(username)}
           hint={t("All logins, standing permissions, passkeys and the log are deleted. This cannot be undone. Your account and its password stay.")}
           submit={{ label: t("Delete the vault"), busy: t("Deleting…"), run: () => void work.run(() => vault.deleteAll(username, password)).then((ok) => { if (ok) onClose(); }) }}>
      <Labelled label={t("Type “{name}” to confirm", { name: username })}><input className={`${field} w-full`} value={name} onChange={(e) => setName(e.target.value)} autoFocus autoCapitalize="off" spellCheck={false} autoComplete="off" /></Labelled>
      <PasswordField text={password} onText={setPassword} autoFocus={false} />
    </Sheet>
  );
}

export function ExportSheet({ there, onClose }: { there: There; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const [done, setDone] = useState(false);
  const [password, setPassword] = useState("");
  const byPasskey = vault.passkeysHere().length > 0, former = there.password.state === "former";
  const run = () => work.run(async () => {
    // Asked again, although the vault is open: whoever finds this page open does not get everything at once.
    if (byPasskey) await vault.openWithPasskey(); else await vault.openWithPassword(password);
    setPassword("");
    const all = await vault.readAll();
    const url = URL.createObjectURL(new Blob([csvOf(all.map(({ entry, secret }) => ({ sites: entry.sites, username: entry.username, secret })))], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "cbase-logins.csv";
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000); // the download has begun by then
    setDone(true);
  });
  if (done) return <Sheet title={t("Logins exported")} onClose={onClose} closeLabel={t("Done")}><Hint tone="warn">{t("The file holds all passwords in readable form. Delete it as soon as you no longer need it.")}</Hint><Say>{t("Do not open it in a spreadsheet: that changes values, and what looks like a formula is run.")}</Say></Sheet>;
  return (
    <Sheet title={t("Export logins")} work={work} onClose={onClose} hint={t("A CSV file with every website, user name, password, note and code secret in readable form. Other password managers can read it.")} ready={byPasskey || !!password}
           submit={{ label: t("Export"), busy: t("Exporting…"), run: () => void run() }}>
      {!byPasskey && <PasswordField text={password} onText={setPassword} label={former ? t("Password from before the reset") : undefined} />}
      <Say>{t("Do not open it in a spreadsheet: that changes values, and what looks like a formula is run.")}</Say>
    </Sheet>
  );
}

export function LogSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const { run } = work;
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [more, setMore] = useState(false);
  const read = useCallback((before: LogRow[]) => run(async () => { const next = await readLog(before.at(-1)?.id ?? null, LOG_PAGE); setRows([...before, ...next]); setMore(next.length === LOG_PAGE); }, { reads: true }), [run]);
  useEffect(() => { void read([]); }, [read]);
  return (
    <Sheet title={t("Log")} work={work} onClose={onClose} width={600}
           left={(more || (!rows && work.error)) && <button type="button" className={`${ghost} disabled:opacity-40`} disabled={work.running} onClick={() => void read(rows ?? [])}>{rows ? t("Older ones") : t("Try again")}</button>}>
      {!rows && !work.error && <Loading />}
      {rows?.length === 0 && <Say>{t("Nothing has happened yet.")}</Say>}
      {!!rows?.length && (
        <div className="max-h-[56vh] divide-y divide-edge/60 overflow-y-auto rounded-xl bg-bg" data-vault-log>
          {rows.map((r) => (
              <div key={r.id} className="flex items-start justify-between gap-3 px-3 py-2 text-[12.5px]">
                <span className="min-w-0">
                  <span className="block">{logKindText(r.kind, t)}{r.count !== null && r.count > 0 && ` (${r.count})`}</span>
                  <span className="block text-[11.5px] text-dim [overflow-wrap:anywhere]">
                    {[r.site && siteText(r.site), r.username, r.outcome && outcomeText(r.outcome, t, r.purpose), r.standing && t("by standing permission"), r.device].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-[11.5px] tabular-nums text-dim">{when(r.at)}</span>
              </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
