"use client";
// "Allowed in": which agents may ask for a login, by where they work — everywhere, or in some workspaces and projects. A workspace stands for all its projects.
import { Loading, Segments, Toggle, Unread } from "@/components/CbKit";
import { api, type Workspace } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { renamedInWorkspaces, useProjectRenamed } from "@/lib/project-renamed";
import { useRead, type Read } from "@/lib/useRead";
import { LIMITS } from "@/lib/vault/contract";
import type { Scope } from "@/lib/vault/requests";

export type Places = Read<Workspace[]>;
export function usePlaces(): Places {
  const read = useRead<Workspace[]>("vault-places", () => api<Workspace[]>("/api/workspaces"));
  useProjectRenamed((r) => read.change((l) => renamedInWorkspaces(l, r)));
  return read;
}
export const EVERYWHERE: Scope[] = [{ kind: "all", id: "" }];
const isAll = (s: Scope[]) => s.some((x) => x.kind === "all");
const has = (s: Scope[], kind: Scope["kind"], id: string) => s.some((x) => x.kind === kind && x.id === id);
export const sameScopes = (a: Scope[], b: Scope[]): boolean => a.length === b.length && a.every((x) => has(b, x.kind, x.id));

/** The name of a workspace or a project; undefined while it is not known, and for one that is gone. */
export const placesName = (s: Scope, places: Workspace[] | null): string | undefined => (s.kind === "workspace" ? places?.find((x) => x.id === s.id) : places?.flatMap((x) => x.projects).find((x) => x.id === s.id && s.kind === "project"))?.name;
/** In words: "Everywhere", "Nowhere", the names, or how many there are. */
export function placesText(scopes: Scope[], places: Workspace[] | null, t: ReturnType<typeof useT>): string {
  if (isAll(scopes)) return t("Everywhere");
  if (!scopes.length) return t("Nowhere"); // its workspaces and projects were deleted
  const names = scopes.flatMap((s) => placesName(s, places) ?? []);
  return names.length === scopes.length && names.length <= 2 ? names.join(", ") : scopes.length === 1 ? t("One place") : t("{n} places", { n: scopes.length });
}

/** With a workspace switched on, its projects go out of the list: they are included, and would stay behind when it is switched off again. */
export function withPlace(scopes: Scope[], kind: "workspace" | "project", id: string, on: boolean, places: Workspace[]): Scope[] {
  const rest = scopes.filter((s) => s.kind !== "all" && !(s.kind === kind && s.id === id));
  if (!on) return rest;
  const inside = kind === "workspace" ? new Set(places.find((w) => w.id === id)?.projects.map((p) => p.id)) : new Set<string>();
  return [...rest.filter((s) => !(s.kind === "project" && inside.has(s.id))), { kind, id }];
}

export function AllowedIn({ value, onChange, places }: { value: Scope[]; onChange: (s: Scope[]) => void; places: Places }) {
  const t = useT();
  const all = isAll(value), list = places.value;
  const known = (s: Scope) => !!list?.some((w) => (s.kind === "workspace" ? w.id === s.id : w.projects.some((p) => p.id === s.id)));
  const lost = list ? value.filter((s) => s.kind !== "all" && !known(s)) : [];
  const row = (kind: "workspace" | "project", id: string, name: string, included: boolean) => (
    <div key={`${kind}:${id}`} className={`flex min-h-[34px] items-center justify-between gap-3 py-1 pr-3 text-[12.5px] ${kind === "project" ? "pl-7 text-dim" : "pl-3"}`}>
      <span className="min-w-0 truncate">{name}</span>
      <Toggle on={included || has(value, kind, id)} disabled={included || (!has(value, kind, id) && value.length >= LIMITS.scopes)} title={name} onClick={() => onChange(withPlace(value, kind, id, !has(value, kind, id), list ?? []))} />
    </div>
  );
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-dim">
        <span>{t("Allowed in")}<span className="mt-0.5 block text-[11.5px] leading-relaxed">{t("Which agents may ask for this login.")}</span></span>
        <Segments label={t("Allowed in")} value={all ? "all" : "some"} onChange={(k) => onChange(k === "all" ? EVERYWHERE : isAll(value) ? [] : value)}
                  items={[{ key: "all", label: t("Everywhere") }, { key: "some", label: t("Only in…") }]} />
      </div>
      {!all && (
        <div className="mt-2 max-h-56 divide-y divide-edge/60 overflow-y-auto rounded-xl bg-bg" data-vault-places>
          <Unread of={places} className="px-3 py-2" />
          {!list && !places.reason && <Loading />}
          {list?.map((w) => {
            const whole = has(value, "workspace", w.id);
            return [row("workspace", w.id, w.name, false), ...w.projects.map((p) => row("project", p.id, p.name, whole))];
          })}
          {lost.length > 0 && (
            <div className="flex items-center justify-between gap-3 px-3 py-1.5 text-[12.5px] text-dim">
              {t("No longer there: {n}", { n: lost.length })}
              <button type="button" className="underline hover:text-fg" onClick={() => onChange(value.filter((s) => !lost.includes(s)))}>{t("Remove")}</button>
            </div>
          )}
        </div>
      )}
      {!all && value.length === 0 && <p className="mt-1 text-[11.5px] text-dim">{t("Choose at least one.")}</p>}
    </div>
  );
}
