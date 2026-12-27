// The notification for a machine that was just connected, to every iPhone of the user: whoever did not do this himself hears of it.
// Sent by push.js, in the device's language.
import { DE } from "./i18n-de.js";

export function machineConnected({ id, name }, locale) {
  const t = (key) => (/^de\b/i.test(String(locale || "")) ? DE[key] ?? key : key);
  return {
    title: t("New machine connected"), subtitle: name,
    body: t("{name} belongs to your account now. Nothing may run on it yet. If this was not you, remove it under Settings → Machines.").replace("{name}", () => name),
    collapseId: `machine-${id}`,
    data: { kind: "machine", category: "machine", chatId: "", agentChatId: "", workspaceId: "", projectId: "" },
  };
}
