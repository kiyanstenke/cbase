// The data of the code map's notes (spec "Notizen an Funktionen der Codekarte", NO1/NO2): all notes of the project, read once per
// project and again after every change; per function newest first, the counts for the marks. Paths and shapes: lib/api/notes.ts;
// the pure rules: lib/codemap-notes.ts.
import { useCallback, useEffect, useMemo, useState } from "react";
import { notesCreate, notesDelete, notesList, notesPatch, type CodeNote } from "@/lib/api";
import { noteCounts, notesByFn } from "@/lib/codemap-notes";

export function useNotes(projectId: string | null) {
  const [notes, setNotes] = useState<CodeNote[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    if (!projectId) { setNotes([]); return; }
    let off = false;
    notesList(projectId).then((l) => { if (!off) { setNotes(l); setError(null); } }).catch((e) => { if (!off) fail(e); });
    return () => { off = true; };
  }, [projectId, tick]);

  const byFn = useMemo(() => notesByFn(notes), [notes]);
  const counts = useMemo(() => noteCounts(byFn), [byFn]);

  const add = useCallback(async (target: { fn: string; file: string; name: string }, text: string): Promise<boolean> => {
    if (!projectId) return false;
    try { await notesCreate(projectId, { ...target, text }); setError(null); refresh(); return true; } catch (e) { fail(e); return false; }
  }, [projectId, refresh]);
  const edit = useCallback(async (id: string, text: string): Promise<boolean> => {
    try { await notesPatch(id, text); setError(null); refresh(); return true; } catch (e) { fail(e); return false; }
  }, [refresh]);
  const remove = useCallback(async (id: string): Promise<boolean> => {
    try { await notesDelete(id); setError(null); refresh(); return true; } catch (e) { fail(e); return false; }
  }, [refresh]);

  return { notes, byFn, counts, error, setError, add, edit, remove };
}
export type NotesState = ReturnType<typeof useNotes>;
