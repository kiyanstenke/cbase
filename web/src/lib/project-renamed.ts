// A project got another name — here, in another window or on another device. The server tells every window (`project_renamed`); the name is a label
// everywhere and the id the key, so whoever holds a list of projects puts the new name in, and nothing else changes.
import { useEffect, useRef } from "react";
import { subscribeGlobalEvents } from "@/lib/api";

export type ProjectRenamed = { projectId: string; name: string };
/** The event of the stream, or null. */
export const projectRenamedOf = (evt: { type?: unknown } & Record<string, unknown>): ProjectRenamed | null =>
  evt.type === "project_renamed" && typeof evt.projectId === "string" && typeof evt.name === "string" && evt.name ? { projectId: evt.projectId, name: evt.name } : null;

/** The same list with the new name in it. */
export const renamedIn = <P extends { id: string; name: string }>(projects: P[], { projectId, name }: ProjectRenamed): P[] =>
  projects.map((p) => (p.id === projectId && p.name !== name ? { ...p, name } : p));
export const renamedInWorkspaces = <W extends { projects: { id: string; name: string }[] }>(list: W[], r: ProjectRenamed): W[] =>
  list.map((w) => (w.projects?.some((p) => p.id === r.projectId) ? { ...w, projects: renamedIn(w.projects, r) } : w));

/** Called for every renamed project while the component stands. */
export function useProjectRenamed(told: (r: ProjectRenamed) => void): void {
  const now = useRef(told);
  now.current = told;
  useEffect(() => subscribeGlobalEvents((evt) => { const r = projectRenamedOf(evt); if (r) now.current(r); }), []);
}
