// Sign-ins a person imported from a browser of their own, per workspace or project (server/backend/electron/server/logins/routes.js). The list and taking one out; the import itself is the Mac app's.
import { api } from "./core.js";

export type LoginScope = { kind: "workspace" | "project"; id: string };
/** `null` in a field: the server did not say it. `at`: ms. */
export type ImportedSite = { site: string; browser: string | null; profileLabel: string | null; device: string | null; at: number | null };
/** `over`: so many of the kept cookies fit in no browser of this place, `null` = not known. */
export type ImportedSites = { imports: ImportedSite[]; over: number | null };
export type RemoveImportBody = { scope: LoginScope; site: string };

const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
export function normImportedSites(v: unknown): ImportedSites | null {
  const o = v as { imports?: unknown; over?: unknown } | null;
  if (!o || !Array.isArray(o.imports)) return null;
  const imports = (o.imports as Record<string, unknown>[]).flatMap((r) => { const site = text(r?.site); return site ? [{ site, browser: text(r.browser), profileLabel: text(r.profileLabel), device: text(r.device), at: count(r.at) }] : []; });
  return { imports, over: count(o.over) };
}
/** `null`: this server is older and knows no imports. An answer without a list throws: it is not "none". */
export async function loadImportedSites(scope: LoginScope): Promise<ImportedSites | null> {
  let r: unknown;
  try { r = await api(`/api/logins/imports?scope=${scope.kind}&id=${encodeURIComponent(scope.id)}`); } catch (e) {
    const { httpStatus, code } = e as { httpStatus?: unknown; code?: unknown };
    if (httpStatus === 404 && typeof code !== "string") return null;
    throw e;
  }
  const list = normImportedSites(r);
  if (!list) throw new Error("The answer has no list");
  return list;
}
/** → in how many running browsers it stays until nobody works in them. */
export async function removeImportedSite(scope: LoginScope, site: string): Promise<{ waits: number }> {
  const body: RemoveImportBody = { scope: { kind: scope.kind, id: scope.id }, site };
  const r = await api<{ waits?: unknown }>("/api/logins/imports", { method: "DELETE", body: JSON.stringify(body) });
  return { waits: count(r.waits) ?? 0 };
}
