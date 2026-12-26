// The notification for every use of a standing permission: nobody was asked, so somebody is told. Names the website and the user name,
// never a value; the chat is the one the container named. Sent by push.js to every iPhone of the user, in the device's language.
import { DE } from "./i18n-de.js";

const oneLine = (text, max) => { const t = String(text).replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

export function standingUsed({ grantId, chatId, site, username, purpose }, locale) {
  const t = (key) => (/^de\b/i.test(String(locale || "")) ? DE[key] ?? key : key);
  const title = t(purpose === "code" ? "One-time code used without asking" : "Login used without asking");
  const host = new URL(site).host;
  return {
    title, subtitle: oneLine(host, 80),
    body: t("An agent used {name} on {site}.").replace(/\{(name|site)\}/g, (_, k) => (k === "name" ? oneLine(username || "—", 120) : oneLine(host, 120))),
    collapseId: `vault-${grantId}`, // every use is a line of its own
    data: { kind: "vault", category: "vault", chatId: chatId || "", agentChatId: "", workspaceId: "", projectId: "" },
  };
}
