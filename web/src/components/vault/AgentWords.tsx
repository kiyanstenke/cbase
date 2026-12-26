"use client";
// What an agent says about a sign-in, and what it is called, in the card and in its sheet: in a block of its own with a line at its side, under a heading of cbase. No
// quotation marks hold it together: a page can put a mark into its words that looks like a closing one, and go on in the voice of cbase
// (lib/login-card.ts takes the known ones out all the same).
import { useT } from "@/lib/i18n";
import type { LoginCardData } from "@/lib/login-card";

export function AgentWords({ card }: { card: Pick<LoginCardData, "reason" | "account" | "agentName"> }) {
  const t = useT();
  const said = [[t("Name, in the agent’s words"), card.agentName], [t("In the agent’s words"), card.reason], [t("Account, in the agent’s words"), card.account]].filter(([, text]) => text);
  if (!said.length) return null;
  return (
    <div className="space-y-2 text-[12.5px] leading-snug text-dim" data-login-reason>
      {said.map(([label, text]) => (
        <div key={label}>
          <div className="text-[11.5px]">{label}</div>
          <blockquote className="mt-1 border-l-2 border-edge pl-2.5 [overflow-wrap:anywhere]" data-login-words>{text}</blockquote>
        </div>
      ))}
    </div>
  );
}
