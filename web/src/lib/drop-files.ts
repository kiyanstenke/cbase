// Files from a drop or a picker, ready for upload — one place for every upload target that accepts a drop (chat attachments,
// chat artifacts, folder context, project upload, the Code tab's explorer).
//
// Why this exists: `DataTransfer.files` of a dropped FOLDER holds one pseudo-file for the folder itself (no type, a few hundred
// bytes, unreadable). Handing that to `fetch` as a body makes the browser fail while reading it, and the only thing the user sees is
// "Failed to fetch" — the request never leaves the machine. A drop must therefore be walked through its entries
// (`webkitGetAsEntry`), which turns a folder into its files with paths relative to the drop.
//
// The second trap is a file the browser lists but cannot read (a cloud-only placeholder of a sync client, a file removed after the
// drop, a folder in the fallback without entries). `readableFile` reads one byte first, so the user gets the file's name and a hint
// instead of the same opaque fetch error.
//
// Pure DOM APIs, no imports: `web/test/drop-files.test.mjs` compiles this file alone and runs it against fake entries.

/** A file with its path relative to the drop or the picked folder ("Folder/sub/name.pdf"; a loose file is just its name). */
export type DroppedFile = { rel: string; file: File };

/** A paste that carries text AND pictures: cells of a spreadsheet, a passage of an office program. The pictures are renderings of the text,
 *  and the text is what was copied. A copied picture FILE comes with its name as text, a picture of a web page with its address: those stay files. */
export function onlyPictureOfText(files: FileList | File[], text: string): boolean {
  const all = Array.from(files), lines = text.normalize().trim().split(/\r?\n/), names = new Set(all.map((f) => f.name.normalize()));
  if (!text.trim() || !all.every((f) => f.type.startsWith("image/"))) return false;
  return !lines.every((line) => names.has(line.trim())) && !/^(https?|file):\/\/\S+$/.test(text.trim());
}

/** The entries of a drop; to be fetched SYNCHRONOUSLY in the `drop` event (the items are empty afterwards). */
export function depositEntries(dt: DataTransfer): FileSystemEntry[] {
  const out: FileSystemEntry[] = [];
  for (const it of Array.from(dt.items ?? [])) {
    if (it.kind !== "file") continue;
    const e = it.webkitGetAsEntry?.();
    if (e) out.push(e);
  }
  return out;
}

/** All children of a folder entry (`readEntries` delivers them in batches until an empty one). */
export const readFolderEntries = (d: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => new Promise((ok, no) => {
  const reader = d.createReader();
  const all: FileSystemEntry[] = [];
  const further = () => reader.readEntries((part) => { if (!part.length) ok(all); else { all.push(...part); further(); } }, no);
  further();
});

/** The file of a dropped entry. */
export const fileOf = (f: FileSystemFileEntry): Promise<File> => new Promise((ok, no) => f.file(ok, no));

/** Walk entries (folders and files mixed) into files with relative paths; a folder becomes `<folder>/…`. */
export async function filesOfEntries(entries: FileSystemEntry[]): Promise<DroppedFile[]> {
  const out: DroppedFile[] = [];
  const go = async (e: FileSystemEntry, prefix: string) => {
    const rel = prefix + e.name;
    if (e.isDirectory) {
      for (const k of await readFolderEntries(e as FileSystemDirectoryEntry)) await go(k, `${rel}/`);
      return;
    }
    if (e.isFile) out.push({ rel, file: await fileOf(e as FileSystemFileEntry) });
  };
  for (const e of entries) await go(e, "");
  return out;
}

/** A picked list as relative files: a folder picker sets `webkitRelativePath`, otherwise the name. */
export function filesOfList(list: FileList | File[]): DroppedFile[] {
  return Array.from(list).map((file) => ({ rel: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, file }));
}

/**
 * The files of a drop, folders walked. Call it directly in the `drop` handler: the entries are taken synchronously before the
 * first await (an async function runs up to its first await in the caller's turn). Without the entries API the plain file list is
 * the fallback — a folder in it is caught by `readableFile`.
 */
export async function droppedFiles(dt: DataTransfer): Promise<DroppedFile[]> {
  const entries = depositEntries(dt);
  if (!entries.length) return filesOfList(dt.files);
  return filesOfEntries(entries);
}

/** Anything an upload target accepts: a drop (`DataTransfer`, folders walked) or a picked list. Synchronous up to the entries. */
/** What a person has chosen in a file field, and the field is empty again, so that the same file can be chosen a second time. The copy comes
 *  first: `files` is a live list, in Chromium emptying the field empties it, too. */
export function takePicked(input: HTMLInputElement): File[] {
  const picked = Array.from(input.files ?? []);
  input.value = "";
  return picked;
}

export type UploadSource = FileList | File[] | DataTransfer;

/**
 * The files of an upload source. Call it BEFORE the first await of the upload function, so a drop's entries are still there.
 * A `DataTransfer` is recognised by `getData` (a `FileList` and an array have none).
 */
export function filesOf(source: UploadSource): Promise<DroppedFile[]> {
  if (typeof (source as DataTransfer).getData === "function") return droppedFiles(source as DataTransfer);
  return Promise.resolve(filesOfList(source as FileList | File[]));
}

/** Raised by `readableFile`; the message names the file and says what to do. */
export class UnreadableFile extends Error {
  rel: string;
  constructor(rel: string, message: string) { super(message); this.name = "UnreadableFile"; this.rel = rel; }
}

/**
 * Read the first byte before the upload. A file the browser cannot read (cloud-only placeholder, removed, a folder) throws
 * `UnreadableFile` with `describe(rel)` as its message instead of letting `fetch` fail without a reason. An empty file passes.
 */
export async function readableFile(d: DroppedFile, describe: (rel: string) => string): Promise<File> {
  try {
    await d.file.slice(0, 1).arrayBuffer();
  } catch {
    throw new UnreadableFile(d.rel, describe(d.rel));
  }
  return d.file;
}

/** What concerns every file, not this one: no answer, signed out, the chat gone or archived, the server not there. */
const endsAll = (e: { noAnswer?: boolean; httpStatus?: number }) => !!e?.noAnswer || [401, 404, 409].includes(e?.httpStatus ?? 0) || (e?.httpStatus ?? 0) >= 502;

/**
 * Upload one file after the other, each for itself: one that fails does not keep back those after it. → which ones are missing now, and why, for
 * ONE message ("" = none); `more(n)`: the words for those that are not named any more.
 */
export async function eachFile(list: DroppedFile[], put: (d: DroppedFile) => Promise<void>, more: (n: number) => string): Promise<string> {
  const failed: string[] = [];
  for (let i = 0; i < list.length; i++) {
    try {
      await put(list[i]);
    } catch (e) {
      const why = String((e as Error)?.message ?? e);
      failed.push(e instanceof UnreadableFile ? why : `${list[i].rel} (${why})`);
      if (!endsAll(e as object)) continue;
      failed.push(...list.slice(i + 1).map((d) => d.rel));
      break;
    }
  }
  const named = failed.slice(0, 8).join(", ");
  return failed.length > 8 ? `${named} ${more(failed.length - 8)}` : named;
}
