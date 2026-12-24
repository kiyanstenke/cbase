// The ONE table of the kinds of files: which kind a file name means, and which type it is served with. A leaf (node:path and
// text-bytes.js). Everything that types a file by its name reads it here: artifacts and folder context (artifacts.js), the output
// folder (runs/outputs-view.js), chat attachments (runtime/http.js), the project's images (files.js), the office preview.
//
// What cannot import this module holds a copy, and web/test/file-kinds.test.mjs binds each to this one: the web viewer
// (web/src/lib/viewer/kind.ts), the kinds the gateway never reads as text (server/gateway/public-links.js DRAWN_FROM_ADDRESS) and the
// iOS lists (Kit/FileViewer.swift, Chat/ChatOutputs.swift).
//
//   fileKind(name)            the kind, "" for a name the table does not know (its content decides)
//   fileType(name)            the type for the header, application/octet-stream when the name says nothing
//   contentType(name, bytes)  the same with the content at hand: an unknown name over a text is text/plain
//   textBytes(name, bytes)    the content as a reader sees it, in UTF-8 — or null: it goes out as bytes (base64). The CONTENT decides,
//                             never the name alone. UTF-16 is known by its byte order mark and comes converted; any other NUL byte is
//                             binary whatever the name says; without one a text is valid UTF-8 — or carries the name of a text and is
//                             only in an old encoding, which a reader still wants to see. What is not UTF-8 is read only (writing over
//                             it is refused by text-bytes.js).
//
// `.key` is a Keynote document or a private key: a document is a ZIP, anything else counts as a name that says nothing. By the name alone
// (`fileKind`, `fileType`) it is the document.
//
// Whether a type may run as a document is NOT decided here: serving.js locks every type outside its allowlist into the sandbox.
import path from "node:path";
import { isUtf8 } from "./text-bytes.js";

/** Kind → extensions; the same words as web/src/lib/viewer/kind.ts. */
const KINDS = Object.freeze({
  markdown: "md markdown mdown mkd mdx",
  table: "csv tsv tab",
  tree: "json jsonc json5 geojson webmanifest yaml yml toml ipynb",
  html: "html htm xhtml",
  image: "png jpg jpeg gif webp avif bmp ico svg",
  audio: "mp3 wav ogg oga m4a aac flac opus weba",
  video: "mp4 m4v webm mov ogv",
  pdf: "pdf",
  office: "docx doc pptx ppt pps ppsx key xlsx xls odt odp ods rtf",
  none: "zip gz tgz bz2 xz 7z rar tar jar war apk ipa dmg iso exe dll so dylib bin o a class wasm pyc sqlite sqlite3 db "
    + "woff woff2 ttf otf eot psd ai sketch fig heic heif apng tif tiff mkv avi wmv mpg mpeg epub numbers pages",
  code: "txt log text output jsonl ndjson ts tsx js jsx mjs cjs py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 sql "
    + "css scss sass less xml xsd plist ini cfg conf env properties gradle make mk cmake dockerfile proto graphql gql lua r pl "
    + "dart scala clj ex exs erl hs ml vue svelte astro tf hcl nix zig diff patch lock gitignore editorconfig tex rst adoc",
});
const KIND = new Map(Object.entries(KINDS).flatMap(([kind, list]) => list.split(" ").map((e) => [e, kind])));

const OCTET = "application/octet-stream";
const PLAIN = "text/plain";
/** What a kind is served as unless its extension has a type of its own. */
const KIND_TYPE = Object.freeze({ markdown: "text/markdown", table: "text/tab-separated-values", tree: "application/json", html: "text/html", code: PLAIN, pdf: "application/pdf" });
const TYPE = Object.freeze({
  csv: "text/csv", yaml: "application/yaml", yml: "application/yaml", toml: PLAIN, xhtml: "application/xhtml+xml",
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
});
const TEXT_KINDS = new Set(["markdown", "table", "tree", "html", "code"]);

/** Every extension of the table (for the test that binds the copies). */
export const FILE_EXTENSIONS = Object.freeze([...KIND.keys()]);

/** The extension (lower case, without the dot); a dotfile like `.gitignore` counts as its name. */
export function extensionOf(name) {
  const n = path.basename(String(name)).toLowerCase();
  if (n === "makefile") return "make";
  if (n === "dockerfile") return n;
  const dot = n.lastIndexOf(".");
  return dot < 0 ? "" : n.slice(dot + 1);
}

export const fileKind = (name) => KIND.get(extensionOf(name)) || "";

export function fileType(name) {
  const type = TYPE[extensionOf(name)] || KIND_TYPE[fileKind(name)] || OCTET;
  return TEXT_KINDS.has(fileKind(name)) || type === "image/svg+xml" ? `${type}; charset=utf-8` : type;
}

export function contentType(name, bytes) {
  const document = extensionOf(name) !== "key" || bytes.subarray(0, 4).equals(ZIP);
  if (document && fileKind(name) !== "") return fileType(name);
  return textBytes(name, bytes) ? `${PLAIN}; charset=utf-8` : OCTET;
}
const ZIP = Buffer.from("PK\x03\x04");

export function textBytes(name, bytes) {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "";
  if (utf16) {
    const text = new TextDecoder(utf16).decode(bytes);
    return text.includes("\0") ? null : Buffer.from(text);
  }
  return !bytes.includes(0) && (TEXT_KINDS.has(fileKind(name)) || isUtf8(bytes)) ? bytes : null;
}
