"use client";
// Choosing a new sign-in password: typed twice, or five suggested words. `strict`: it opens a vault as well, so the rule of the vault counts
// (lib/vault/password-rule.ts); otherwise the server's eight characters.
import { useEffect, useState } from "react";
import { Hint, ghostSm } from "@/components/CbKit";
import { Labelled } from "@/components/vault/parts";
import { SecretField } from "@/components/vault/SecretField";
import { useT } from "@/lib/i18n";
import { SIGN_IN_PASSWORD_MIN } from "@/lib/vault/contract";
import { hostHere } from "@/lib/vault/passkey";
import { hostParts, loadLists, passwordFault, suggestion, type Lists } from "@/lib/vault/password-rule";
import { faultText, passwordFaultText } from "@/lib/vault/texts";

export type Fresh = { text: string; again: string };
export const NO_FRESH: Fresh = { text: "", again: "" };
export type Rule = { names: string[]; lists: Lists | null; reason: string };

/** The word lists, read when they are needed; the names that must not be in the password. */
export function useRule(username: string): Rule {
  const t = useT();
  const [held, setHeld] = useState<{ lists: Lists | null; reason: string }>({ lists: null, reason: "" });
  useEffect(() => { let on = true; loadLists().then((lists) => { if (on) setHeld({ lists, reason: "" }); }, (e: unknown) => { if (on) setHeld({ lists: null, reason: faultText(e, t) }); }); return () => { on = false; }; }, [t]);
  return { names: [username, ...hostParts(hostHere())], ...held };
}
/** Why this password cannot be taken; "" = it can, null = nobody can say yet. */
export function whyNot(password: string, strict: boolean, rule: Rule, t: ReturnType<typeof useT>): string | null {
  if (!strict) return password.length < SIGN_IN_PASSWORD_MIN ? t("At least {n} characters.", { n: SIGN_IN_PASSWORD_MIN }) : "";
  if (!rule.lists) return null;
  const fault = passwordFault(password, rule.names, rule.lists);
  return fault ? passwordFaultText(fault, t) : "";
}
export const freshReady = (f: Fresh, strict: boolean, rule: Rule, t: ReturnType<typeof useT>): boolean => whyNot(f.text, strict, rule, t) === "" && f.text === f.again;

export function NewPassword({ value, onChange, strict, rule, disabled }: { value: Fresh; onChange: (f: Fresh) => void; strict: boolean; rule: Rule; disabled?: boolean }) {
  const t = useT();
  const [suggested, setSuggested] = useState(false);
  const why = value.text ? whyNot(value.text, strict, rule, t) : "";
  const suggest = () => { if (rule.lists) { const text = suggestion(rule.names, rule.lists); setSuggested(true); onChange({ text, again: "" }); } };
  return (
    <>
      <Labelled label={t("New password")} hint={why || (suggested && value.text ? <><span className="block text-[13px] text-fg">{value.text}</span>{t("Write it down or save it in your password manager, then type it once more.")}</> : undefined)}>
        <SecretField text={value.text} onText={(text) => { setSuggested(false); onChange({ ...value, text }); }} autoComplete="new-password" reveal shown={suggested} disabled={disabled} data={{ "data-vault-field": "fresh" }} />
      </Labelled>
      <button type="button" className={`${ghostSm} disabled:opacity-40`} onClick={suggest} disabled={disabled || !rule.lists} data-vault-suggest>{t("Suggest five words")}</button>
      <Labelled label={t("New password once more")} hint={value.again && value.again !== value.text ? t("Not the same yet.") : undefined}>
        <SecretField text={value.again} onText={(again) => onChange({ ...value, again })} autoComplete="new-password" disabled={disabled} data={{ "data-vault-field": "again" }} />
      </Labelled>
      {strict && rule.reason && <Hint tone="danger">{rule.reason}</Hint>}
    </>
  );
}
