// A model an agent names for work it starts — "provider::model" or a bare name — resolved to `{ provider, model }`. ONE rule for a
// subagent (agent-runtime.js) and a child chat (../chats/child-chats.js), so the same word never means two models. Pure: the
// registry comes in as `resolveRef` (providers/index.js resolveModelRef), the default model per provider as `defaultModel`.

import { formatModelRef, parseModelRef } from "./contract.js";

/** The sentence behind a refused model: what can be named. `hosts` = agentHosts(). */
export function hostsHint(hosts, ownProvider) {
  const list = hosts || [];
  if (!list.length) return `Only this chat's provider ("${ownProvider}") is possible — leave model out.`;
  // A provider with a catalog (OpenRouter, `catalog: true`) names its short list and adds that every catalog model works.
  const catalog = list.filter((h) => h.catalog).map((h) => ` — at ${h.label} every catalog model with tools via ${h.id}::<id>`).join("");
  return `Possible: ${list.map((h) => (h.models || []).map((m) => `${h.id}::${m.id}`).join(", ")).filter(Boolean).join(", ")}`
    + `${catalog} — or a bare model id/tier for this chat's provider.`;
}

/**
 * `inherit` is the caller `{ provider, model }`. A reference without a prefix applies to ITS provider; if the reference names no model
 * (missing, or nothing behind "provider::"), the caller's model is inherited if it runs at the caller's provider, otherwise that
 * provider's default model. (Leaving the gap to the connector spawned models the chat never chose.) An unknown provider throws.
 */
export function chooseModel(ref, inherit, { resolveRef, defaultModel, hint = () => "" }) {
  const r = resolveRef(String(ref || ""), inherit.provider);
  if (!r || !r.connector) throw new Error(`Model "${ref}" cannot be resolved. ${hint()}`);
  if (r.unknownProvider) throw new Error(`Unknown provider in model "${ref}". ${hint()}`);
  if (parseModelRef(ref).model) return { provider: r.providerId, model: r.model || "" };
  const inherited = (r.providerId === inherit.provider && String(inherit.model || "")) || String(defaultModel(r.providerId) || "");
  if (!inherited) return { provider: r.providerId, model: r.model || "" };
  // Through the connector like every named model (tiers, aliases, modelMap) — idempotent for a finished id.
  return { provider: r.providerId, model: resolveRef(formatModelRef(r.providerId, inherited), inherit.provider)?.model || inherited };
}
