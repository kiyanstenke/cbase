"use client";
// Setting up the vault: the sign-in password opens it. If the server has seen that one in readable form, or an admin chose it, or it is too
// weak, a new one comes first — once. Then the passkey, without which a browser does not open the vault again.
import { useState } from "react";
import { Hint } from "@/components/CbKit";
import { NewPassword, NO_FRESH, freshReady, useRule, whyNot } from "@/components/vault/NewPassword";
import { InView, Labelled, Say, Sheet, useWork } from "@/components/vault/parts";
import { SecretField } from "@/components/vault/SecretField";
import { PasskeyStep } from "@/components/vault/WaysIn";
import { useT } from "@/lib/i18n";
import { vault } from "@/lib/vault/vault";
import { codeOf } from "@/lib/vault/fault";

export function SetUpSheet({ username, needsNewPassword, onClose }: { username: string; needsNewPassword: boolean; onClose: () => void }) {
  const t = useT();
  const work = useWork();
  const rule = useRule(username);
  const [step, setStep] = useState<"password" | "passkey">("password");
  const [needsNew, setNeedsNew] = useState(needsNewPassword);
  const [why, setWhy] = useState("");
  const [current, setCurrent] = useState("");
  const [fresh, setFresh] = useState(NO_FRESH);

  // The values as they stood there when it was pressed, for every step, also when it goes on after signing in again.
  const run = () => { let password = current, renew = needsNew; const next = fresh.text; return work.run(async () => {
    if (renew) {
      await vault.changePassword({ username, current: password, fresh: next });
      // From here on this is the sign-in password: a second try starts with it.
      [password, renew] = [next, false];
      setCurrent(password); setFresh(NO_FRESH); setNeedsNew(false);
    } else {
      const fault = whyNot(password, true, rule, t);
      if (fault) { setWhy(fault); setNeedsNew(true); return; }
    }
    try { await vault.setUp(username, password); } catch (e) { if (codeOf(e) === "NEW_PASSWORD") setNeedsNew(true); throw e; }
    setCurrent("");
    setStep("passkey");
  }); };

  if (step === "passkey") {
    return (
      <Sheet key="done" title={t("Vault set up")} onClose={onClose} closeLabel={t("Done")}>
        <Say>{t("Set up a passkey, so that this browser can open the vault again. In the app you use Face ID or Touch ID.")}</Say>
        <PasskeyStep username={username} onDone={onClose} />
      </Sheet>
    );
  }
  return (
    <Sheet
      title={t("Set up the vault")} work={work} onClose={onClose} width={500} ready={!!current && (needsNew ? freshReady(fresh, true, rule, t) : rule.lists !== null)}
      hint={t("Your sign-in password opens it. The server keeps only what is encrypted here.")}
      submit={{ label: t("Set up"), busy: t("Setting up…"), run }}
    >
      {why && <InView><Hint tone="warn">{t("Your present password is not strong enough for a vault. {why}", { why })}</Hint></InView>}
      <Labelled label={t("Present password")}>
        <SecretField text={current} onText={setCurrent} autoComplete="current-password" autoFocus data={{ "data-vault-field": "current" }} />
      </Labelled>
      {needsNew && (
        <>
          {!why && <Say>{t("The server or an admin has seen your present password. Choose a new one; you sign in with it from now on, too.")}</Say>}
          <NewPassword value={fresh} onChange={setFresh} strict rule={rule} disabled={work.running} />
          <Say>{t("Apps older than 0.16 can no longer sign in afterwards.")}</Say>
        </>
      )}
      {!needsNew && rule.reason && <Hint tone="danger">{rule.reason}</Hint>}
      <Hint tone="warn">{t("If you forget this password and have no device or passkey left, the vault is lost. Nobody can reset it.")}</Hint>
      <Say>{t("This page comes from your server. Whoever has taken it over could read what you type here.")}</Say>
    </Sheet>
  );
}
