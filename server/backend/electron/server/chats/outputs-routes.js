// Routes: the output folder of a chat, READ-ONLY. Sub-slice of `chats/routes.js:chatRoutes` — 404, archive lock (every GET
// is allowed in the archive, `archiveAllowed`) and manager lock come before it there. The computation (boundary, fallback,
// cap) lives in runs/outputs-view.js.
//
//   GET /outputs                          → the list of the output folder (shape: runs/outputs-view.js outputsList)
//   GET /outputs/file?path=<rel>[&inline=1]   → the file as a stream over the checked descriptor
//   GET /outputs/preview?path=<rel>       → an office document (slides, text, spreadsheet) as PDF, converted once and cached
//                                           (chats/office-preview.js); 415 not an office document, 501 no converter, 422 failed
//   GET /outputs/folder?path=<rel>        → the folder as a streamed ZIP (zip.js inside the area, links skipped and named in
//                                           `_CBASE-SKIPPED.txt`); `path=` EMPTY is the whole location — a MISSING `path` is 400
//
// Consumers: web (lib/api/outputs.ts — artifacts → outputs, clickable paths in the chat), iOS (Chat/ChatOutputs.swift).
// Guards: server/backend/test/outputs-view.test.js, outputs-folder-zip.test.js (GET /outputs/folder).
import { T } from "../i18n.js";
import { NEXT, dispositionHeader, supplyFile, send } from "../runtime/http.js";
import { fileType } from "../runtime/file-kinds.js";
import { servingHeader } from "../runtime/serving.js";
import { outputsList, openOutput, openOutputFolder } from "../runs/outputs-view.js";
import { zipDirectory } from "../zip.js";
import { officePdf } from "./office-preview.js";
import fs from "node:fs";

const errorText = (status, e) => (status === 400 ? T("Invalid path in the output folder")
  : status === 403 ? T("The path leads outside the output folder")
  : status === 404 ? T("File not in the output folder")
  : String(e?.message || e));

export async function outputsChatRoutes(ctx) {
  const { res, url, m, sub, chat } = ctx;
  if (m !== "GET") return NEXT;
  if (sub === "/outputs") {
    try { return send(res, 200, outputsList(chat)); } catch (e) { return send(res, 500, { error: String(e?.message || e) }); }
  }
  if (sub === "/outputs/file") {
    const rel = url.searchParams.get("path") || "";
    let file;
    try { file = openOutput(chat, rel); } catch (e) {
      const status = e?.status || 500;
      return send(res, status, { error: errorText(status, e) });
    }
    const type = fileType(file.name);
    const inline = url.searchParams.get("inline") === "1";
    // `private, no-cache`: the folder is LIVE — an agent rewrites a report and the view should show the new state; `private`
    // because Cloudflare otherwise caches image extensions publicly at the edge (see the attachment GET in chats/routes.js).
    return supplyFile(res, { fd: file.fd }, {
      "Content-Type": type,
      "Content-Disposition": dispositionHeader(file.name, inline),
      "Cache-Control": "private, no-cache",
      ...servingHeader(type),
    });
  }
  if (sub === "/outputs/preview") {
    const rel = url.searchParams.get("path") || "";
    let file;
    try { file = openOutput(chat, rel); } catch (e) {
      const status = e?.status || 500;
      return send(res, status, { error: errorText(status, e) });
    }
    let pdf;
    try { pdf = await officePdf(file.fd, file.name); } catch (e) {
      return send(res, e?.status || 500, { error: String(e?.message || e) });
    } finally {
      try { fs.closeSync(file.fd); } catch {}
    }
    const name = `${file.name.replace(/\.[^.]+$/, "")}.pdf`;
    // The PDF follows the file's content (cache key = checksum), so `no-cache` like the file itself: a rewritten deck shows anew.
    return supplyFile(res, { path: pdf.path }, {
      "Content-Type": "application/pdf",
      "Content-Disposition": dispositionHeader(name, true),
      "Cache-Control": "private, no-cache",
      ...servingHeader("application/pdf"),
    });
  }
  if (sub === "/outputs/folder") {
    const rel = url.searchParams.get("path");
    let folder;
    try { folder = openOutputFolder(chat, rel); } catch (e) {
      const status = e?.status || 500;
      return send(res, status, { error: status === 404 ? T("Folder not in the output folder") : errorText(status, e) });
    }
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": dispositionHeader(`${folder.name}.zip`, false),
      "Cache-Control": "private, no-store",
    });
    try {
      await zipDirectory(folder.abs, folder.name, res, { note: { header: T("Skipped while packing:") }, area: folder.area });
      res.end();
    } catch (e) {
      // The headers are gone — half an archive must not end as "done" (like runtime/http.js serveDownload).
      console.error("[outputs] ZIP aborted:", e?.message || e);
      try { res.destroy(); } catch {}
    }
    return;
  }
  return NEXT;
}
