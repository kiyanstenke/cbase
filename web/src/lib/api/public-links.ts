// Public file links of the signed-in user (server/gateway/public-links.js; ops spec 2026-12-20). Only behind a gateway — locally there
// is no public address (lib/gateway.tsx `useGateway` is null, the share panel then offers the signed-in link alone).
import { api } from "@/lib/api/core";
import type { ViewSource } from "@/lib/viewer/source";

export type Expiry = "1d" | "7d" | "30d" | "never";
export const EXPIRIES: readonly Expiry[] = ["1d", "7d", "30d", "never"];
export type PublicLink = { id: string; url: string; source: ViewSource; name: string; createdAt: number; expiresAt: number | null; protected: boolean };
/** The gateway's rule for every password (server/gateway/users.js PASSWORD_MIN). */
export const PASSWORD_MIN = 8;

/** The live public links — all of them, or those of one file. */
export async function publicLinks(source?: ViewSource): Promise<PublicLink[]> {
  const q = source ? `?source=${encodeURIComponent(JSON.stringify(source))}` : "";
  return (await api<{ links: PublicLink[] }>(`/gw/links${q}`, { cache: "no-store" })).links;
}

export async function createPublicLink(source: ViewSource, expires: Expiry, password: string | null = null): Promise<PublicLink> {
  return (await api<{ link: PublicLink }>("/gw/links", { method: "POST", body: JSON.stringify({ source, expires, password }) })).link;
}

/** Sets or changes the password of a link, or takes it away (null); the address stays. */
export async function setPublicLinkPassword(id: string, password: string | null): Promise<PublicLink> {
  return (await api<{ link: PublicLink }>(`/gw/links/${encodeURIComponent(id)}/password`, { method: "PUT", body: JSON.stringify({ password }) })).link;
}

export async function revokePublicLink(id: string): Promise<void> {
  await api(`/gw/links/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** The full address of a link (the gateway answers with a path). */
export const publicAddress = (l: PublicLink, origin: string) => new URL(l.url, origin).href;
