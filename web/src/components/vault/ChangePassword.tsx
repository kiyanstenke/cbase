"use client";
// Changing the sign-in password: from Settings → Environment → Account, from the page of the logins, and once after an admin chose the
// password. In the desktop app the app's own window asks, and here stands only why (`InTheApp`). A vault changes along with it; where the vault still opens with a former password (an admin reset it), that one is asked for too.
import { useEffect, useState } from "react";
import { Hint, Loading, Toggle, ghost } from "@/components/CbKit";
import { NewPassword, NO_FRESH, freshReady, useRule } from "@/components/vault/NewPassword";
import { Labelled, Say, Sheet, useWork } from "@/components/vault/parts";
import { SecretField } from "@/components/vault/SecretField";
import { useT } from "@/lib/i18n";
import { hasShellVault, openShellVault } from "@/lib/shell-bridge";
import { api } from "@/lib/vault/ask";
import { faultText } from "@/lib/vault/texts";
import { useVault } from "@/lib/vault/use-vault";
import { vault } from "@/lib/vault/vault";

type Props = {
  username: string;
  /** An admin chose the present one. */
  given?: boolean; onClose: () => void;
};
export const ChangePasswordSheet = (p: Props) => (hasShellVault(window) ? <InTheApp {...p} /> : <InThePage {...p} />);

/** Whether an admin's password still stands is the server's word: closed without a new one, the sheet stays until "Later". */
const stillGiven = () => api<{ user?: { provisional?: boolean } }>("/gw/info").then((i) => i?.user?.provisional === true, () => true);
function InTheApp({ given = false, onClose }: Props) {
  const t = useT();
  const work = useWork();
  const run = () => work.run(async () => {
    await openShellVault(window, "password");
    void vault.load();
    if (!given || !await stillGiven()) onClose();
  });
  return (
    <Sheet title={given ? t("Choose your own password") : t("Change password")} work={work} onClose={onClose} closeLabel={given ? t("Later") : undefined}
           hint={given ? t("An admin chose the present one and knows it.") : t("All other devices are signed out.")}
           submit={{ label: t("Change password…"), busy: t("Waiting for the app…"), run: () => void run() }} />
  );
}

function InThePage({ username, given = false, onClose }: Props) {
  const t = useT();
  const work = useWork();
  const { state, failure, open } = useVault();
  const [current, setCurrent] = useState("");
  const [former, setFormer] = useState("");
  const [lost, setLost] = useState(false);
  const [fresh, setFresh] = useState(NO_FRESH);
  const [done, setDone] = useState<{ opensVault: boolean } | null>(null);
  const rule = useRule(username);
  useEffect(() => { void vault.load(); }, []);

  const there = state?.is === "there";
  // The rule of the vault also where the server says there is none and this browser has seen one: otherwise a server could have the password of a
  // vault made easy to guess.
  const strict = there || (state?.is === "none" && state.gone);
  const by = there ? state.password.state : null, asksFormer = !open && by === "former";
  const carries = there && (open || by === "current" || (asksFormer && !lost));
  const run = () => work.run(async () => {
    const r = await vault.changePassword({ username, current, fresh: fresh.text, former: asksFormer && !lost ? former : "" });
    // Nothing of what was typed is needed any more.
    setCurrent(""); setFormer(""); setFresh(NO_FRESH);
    if (r.opensVault) onClose(); else setDone(r);
  });
  if (done) return <Sheet title={t("Password changed")} onClose={onClose}><Say><span data-vault-stays>{by === "none" ? t("No password opens your vault, only a passkey or an app. Open it with one of them, then it can open with your password again.") : `${state?.is === "there" && state.waysIn.length ? t("The new password does not open your vault yet. Your former password, your passkeys and apps still do.") : t("The new password does not open your vault yet. Your former password still does.")} ${t("Open the vault in Settings → Logins, then choose “Bring together…” there.")}`}</span></Say></Sheet>;
  if (!state) {
    return (
      <Sheet title={t("Change password")} onClose={onClose} left={failure ? <button type="button" className={ghost} onClick={() => void vault.load()}>{t("Try again")}</button> : undefined}>
        {failure ? <Hint tone="danger">{faultText(failure, t)}</Hint> : <Loading />}
      </Sheet>
    );
  }
  if (state.is === "old") return <Sheet title={t("Change password")} onClose={onClose}><Say>{t("This server is too old for this. It needs cbase 0.16 or newer.")}</Say></Sheet>;
  return (
    <Sheet
      title={given ? t("Choose your own password") : t("Change password")} work={work} onClose={onClose} closeLabel={given ? t("Later") : undefined}
      hint={given ? t("An admin chose the present one and knows it.") : carries ? t("The vault opens with the new password, too. All other devices are signed out.") : t("All other devices are signed out.")}
      ready={!!current && freshReady(fresh, strict, rule, t) && (!asksFormer || lost || !!former)}
      submit={{ label: t("Change password"), busy: t("Changing…"), run }}
    >
      <input type="text" autoComplete="username" value={username} readOnly hidden />
      <Labelled label={t("Present password")}>
        <SecretField text={current} onText={setCurrent} autoComplete="current-password" autoFocus data={{ "data-vault-field": "current" }} />
      </Labelled>
      {asksFormer && (
        <>
          <Labelled label={t("Password from before the reset")} hint={t("Your vault still opens with it.")}>
            <SecretField text={former} onText={setFormer} autoComplete="new-password" disabled={lost} data={{ "data-vault-field": "former" }} />
          </Labelled>
          <div className="flex items-center justify-between gap-3 text-[12.5px] text-dim">
            {t("I no longer know it. The vault stays as it is.")}
            <Toggle on={lost} onClick={() => setLost(!lost)} title={t("I no longer know it. The vault stays as it is.")} />
          </div>
        </>
      )}
      <NewPassword value={fresh} onChange={setFresh} strict={strict} rule={rule} disabled={work.running} />
    </Sheet>
  );
}
