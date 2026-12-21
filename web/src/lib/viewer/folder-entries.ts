// The entries directly in one folder of a flat list of file paths (a view tab's outputs or artifacts), shaped as the project's
// `files/tree` route gives them (lib/api `FileEntry`), for the path bar's sheet (components/viewer/ViewCrumbs.tsx). A leaf without
// imports (web/test/files-beside.test.mjs compiles it on its own).
export type FolderEntry = { name: string; path: string; type: "dir" | "file"; size: number; symlink: boolean; heavy: boolean };

/** The entries directly in `folder` ("" = the root): each subfolder once, then nothing below it; the files by their full path. */
export function folderEntries(paths: readonly string[], folder: string): FolderEntry[] {
  const front = folder ? `${folder}/` : "";
  const dirs = new Set<string>();
  const out: FolderEntry[] = [];
  for (const p of paths) {
    if (!p.startsWith(front)) continue;
    const rest = p.slice(front.length);
    const cut = rest.indexOf("/");
    if (cut < 0) { if (rest) out.push({ name: rest, path: p, type: "file", size: 0, symlink: false, heavy: false }); continue; }
    const name = rest.slice(0, cut);
    if (!name || dirs.has(name)) continue;
    dirs.add(name);
    out.push({ name, path: `${front}${name}`, type: "dir", size: 0, symlink: false, heavy: false });
  }
  return out;
}
