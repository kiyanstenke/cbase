// What the import of PROJECT_INFORMATION left out (POST /api/projects/:id/context/import-folders → `skipped`: "<path> (<reason>)" in
// the UI language, what was already there last): the first ones by name, the rest as a number. The iOS app shows the same
// (mobile/CbaseMobile/Code/ContextPanes.swift importFolders); web/test/context-import.test.mjs binds the cap.
export const SKIPPED_SHOWN = 5;

export function skippedLines(skipped: string[], more: (n: number) => string): string[] {
  const rest = skipped.length - SKIPPED_SHOWN;
  return rest > 0 ? [...skipped.slice(0, SKIPPED_SHOWN), more(rest)] : skipped;
}
