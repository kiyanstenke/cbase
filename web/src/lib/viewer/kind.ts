// Which view a file gets in the viewer (spec "Datei-Viewer" E3). Decided by the file's extension first (a View tab and an output know
// only the path), the MIME type second. Pure.
//
//   markdown  the reading view (components/viewer/ReaderPane.tsx)
//   code      highlighted source with line numbers (also plain text and logs, which then stay uncoloured)
//   table     CSV / TSV, sortable
//   tree      JSON / YAML / TOML as a tree
//   html      rendered in a sandbox without scripts
//   image     raster images and SVG (as an image: an <img> never runs a script), with zoom
//   audio, video   the browser's player
//   pdf, office    as before (the browser's PDF viewer, the server's conversion)
//   none      no preview: download
//
// The extensions and types are a copy of the server's ONE table (server/backend/electron/server/runtime/file-kinds.js);
// web/test/file-kinds.test.mjs binds both, the gateway's copy and the app's. What a name does not say is decided by the content: the
// server types an artifact with an unknown name over its text as text/plain, and a loaded text with a NUL byte has no preview
// (components/viewer/viewer-file.ts `loadText`): the view then says that the file holds binary data.

export type ViewKind = "markdown" | "code" | "table" | "tree" | "html" | "image" | "audio" | "video" | "pdf" | "office" | "none";

const EXT: Record<string, ViewKind> = {};
const put = (kind: ViewKind, list: string) => { for (const e of list.split(" ")) EXT[e] = kind; };
put("markdown", "md markdown mdown mkd mdx");
put("table", "csv tsv tab");
put("tree", "json jsonc json5 geojson webmanifest yaml yml toml ipynb");
put("html", "html htm xhtml");
put("image", "png jpg jpeg gif webp avif bmp ico svg");
put("audio", "mp3 wav ogg oga m4a aac flac opus weba");
put("video", "mp4 m4v webm mov ogv");
put("pdf", "pdf");
put("office", "docx doc pptx ppt pps ppsx key xlsx xls odt odp ods rtf");
put("none", "zip gz tgz bz2 xz 7z rar tar jar war apk ipa dmg iso exe dll so dylib bin o a class wasm pyc sqlite sqlite3 db "
  + "woff woff2 ttf otf eot psd ai sketch fig heic heif apng tif tiff mkv avi wmv mpg mpeg epub numbers pages");
put("code", "txt log text output jsonl ndjson ts tsx js jsx mjs cjs py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 sql "
  + "css scss sass less xml xsd plist ini cfg conf env properties gradle make mk cmake dockerfile proto graphql gql lua r pl "
  + "dart scala clj ex exs erl hs ml vue svelte astro tf hcl nix zig diff patch lock gitignore editorconfig tex rst adoc");

/** The extension (lower case, without the dot); a dotfile like `.gitignore` counts as its name. */
export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (name === "dockerfile" || name === "makefile") return name === "makefile" ? "make" : "dockerfile";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1);
}

/** `.key` is a Keynote document or a private key: only the content says which (the server's `contentType`). Without a type it counts as the
 *  document; whoever has only the path reads the file as text first. */
export const contentDecides = (path: string): boolean => extensionOf(path) === "key";

export function viewKind(path: string, mime = ""): ViewKind {
  const ext = extensionOf(path);
  const m = mime.toLowerCase().split(";")[0].trim();
  if (EXT[ext] && !(contentDecides(path) && m && m !== TYPE[ext])) return EXT[ext];
  if (!m) return "code";
  if (m === "text/markdown") return "markdown";
  if (m === "text/csv" || m === "text/tab-separated-values") return "table";
  if (m === "application/json" || m.endsWith("+json") || /yaml|toml/.test(m)) return "tree";
  if (m === "text/html") return "html";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("video/")) return "video";
  if (m === "application/pdf") return "pdf";
  if (m.startsWith("text/") || /(?:javascript|typescript|xml|x-sh)/.test(m)) return "code";
  return "none";
}

const TYPE: Record<string, string> = {
  csv: "text/csv", yaml: "application/yaml", yml: "application/yaml", toml: "text/plain", xhtml: "application/xhtml+xml",
  jsonl: "application/x-ndjson", ndjson: "application/x-ndjson", css: "text/css", xml: "application/xml",
  js: "text/javascript", mjs: "text/javascript", ts: "text/typescript", tsx: "text/typescript",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp",
  ico: "image/x-icon", svg: "image/svg+xml", heic: "image/heic", heif: "image/heif", apng: "image/apng", tif: "image/tiff", tiff: "image/tiff",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", weba: "audio/webm",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", ogv: "video/ogg",
  zip: "application/zip", rtf: "application/rtf", doc: "application/msword", ppt: "application/vnd.ms-powerpoint", pps: "application/vnd.ms-powerpoint", xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppsx: "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  odt: "application/vnd.oasis.opendocument.text", odp: "application/vnd.oasis.opendocument.presentation", ods: "application/vnd.oasis.opendocument.spreadsheet",
  key: "application/vnd.apple.keynote",
};
const KIND_TYPE: Partial<Record<ViewKind, string>> = {
  markdown: "text/markdown", table: "text/tab-separated-values", tree: "application/json", html: "text/html", code: "text/plain", pdf: "application/pdf",
};
/** The type the server serves the name with (without charset) — for a file whose server entry carries none (an output). */
export function fileType(path: string): string {
  const ext = extensionOf(path);
  return TYPE[ext] ?? KIND_TYPE[EXT[ext]] ?? "application/octet-stream";
}

/** Office documents the server shows as PDF (`GET …/outputs/preview`). */
export const officeDocument = (path: string): boolean => viewKind(path) === "office";

/** A kind drawn from the file's TEXT (the others draw from its address). */
export const textKind = (k: ViewKind) => k === "markdown" || k === "code" || k === "table" || k === "tree" || k === "html";

/** A kind with a rendered view beside its source (the window's Preview | Source switch). Not Markdown: it is drawn and edited in ONE
 *  surface (ops spec 2026-12-21 "Live-Editor", components/viewer/live/). */
export const hasPreview = (k: ViewKind) => k === "table" || k === "tree" || k === "html";

const LANG: Record<string, string> = {
  ts: "typescript", tsx: "tsx", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript", py: "python", rb: "ruby", go: "go",
  rs: "rust", java: "java", kt: "kotlin", kts: "kotlin", swift: "swift", c: "c", h: "c", cc: "cpp", cpp: "cpp", hpp: "cpp", cs: "csharp",
  php: "php", sh: "shellscript", bash: "shellscript", zsh: "shellscript", fish: "fish", ps1: "powershell", sql: "sql", css: "css",
  scss: "scss", sass: "sass", less: "less", xml: "xml", xsd: "xml", plist: "xml", ini: "ini", cfg: "ini", conf: "ini", env: "dotenv",
  properties: "properties", gradle: "groovy", make: "make", mk: "make", cmake: "cmake", dockerfile: "docker", proto: "proto",
  graphql: "graphql", gql: "graphql", lua: "lua", r: "r", pl: "perl", dart: "dart", scala: "scala", clj: "clojure", ex: "elixir",
  exs: "elixir", erl: "erlang", hs: "haskell", ml: "ocaml", vue: "vue", svelte: "svelte", astro: "astro", tf: "hcl", hcl: "hcl",
  nix: "nix", zig: "zig", diff: "diff", patch: "diff", json: "json", jsonc: "jsonc", json5: "json5", geojson: "json",
  webmanifest: "json", ipynb: "json", jsonl: "json", ndjson: "json", yaml: "yaml", yml: "yaml", toml: "toml", html: "html", htm: "html", xhtml: "html",
  md: "markdown", markdown: "markdown", mdx: "mdx", csv: "csv", tsv: "tsv", svg: "xml",
};

/** The highlighter's language for a path, or "" (plain text, logs, unknown). */
export const languageOf = (path: string): string => LANG[extensionOf(path)] ?? "";
