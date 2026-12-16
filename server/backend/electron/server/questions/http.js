// The HTTP tool of a question thread (FK11, MCP cbase_instance_http → `POST /api/questions/:id/http`): a read-only request to a
// running service of the thread's project, in the thread's instance.
//
// The fence, each with its reason:
//   · only a RUNNING question thread — the tool belongs to its run (mcp/visibility.js lockedForToolset is the describing side)
//   · only GET, HEAD, OPTIONS — reading; nothing the agent sends may change the service's state by contract
//   · only a port a service of the project registers — not the internet, not another project's port (the target is the instance's
//     address, preview/links.js targetFor: `127.0.0.1` without a container, the instance's IP in its project network)
//   · the path stays on that origin (an absolute URL or `//host` in `path` is a 400) and redirects are NOT followed
//   · 10 s, the body cut after 64 KB — and the answer says that it was cut

import * as store from "../store.js";
import { T } from "../i18n.js";
import { running } from "../runs/state.js";
import { targetFor } from "../preview/links.js";
import { BASE_URL } from "../app-state.js";
import { INSTANCE_BACKEND_PORT } from "../ports.js";
import { HTTP_BODY_MAX, HTTP_HEADERS_MAX, HTTP_METHODS, HTTP_TIMEOUT_MS } from "./contract.js";
import { isQuestionChat } from "./run-kind.js";

let fetchSeam = (url, init) => fetch(url, init);
/** Test seam: the fetch of the tool (null restores the real one). */
export function setHttpFetch(fn) { fetchSeam = typeof fn === "function" ? fn : (url, init) => fetch(url, init); }

const refused = (status, error, code) => ({ status, body: { error, code } });

/** Ports that are cbase itself, never a project service — even if one was registered by mistake: the backend in the user
 *  container (its own port) and the port an instance redirects to it. A GET there would reach the backend's API. */
export function cbasePorts(baseUrl = BASE_URL) {
  const own = Number(new URL(baseUrl).port);
  return new Set([INSTANCE_BACKEND_PORT, ...(Number.isInteger(own) && own > 0 ? [own] : [])]);
}

/** The instance name the preview target needs: the thread's copy, "main" in a converted project, else null (B). */
function instanceName(chat) {
  if (chat.instance) return String(chat.instance);
  return store.converted(String(chat.projectId)) ? "main" : null;
}

/** → `{ status, body }`; body `{ status, headers, body, truncated, bytes }` on success. */
export async function instanceHttp(chatId, b) {
  const chat = store.getChat(String(chatId || ""));
  if (!chat) return refused(404, T("chat not found"), "unknown");
  if (!isQuestionChat(chat) || !chat.projectId) return refused(403, T("rejected: only a question thread of the code map sends requests to an instance"), "NOT_QUESTION");
  if (!running.has(chat.id)) return refused(403, T("rejected: the question thread has no running turn"), "NOT_RUNNING");
  const method = String(b?.method || "").toUpperCase();
  if (!HTTP_METHODS.includes(method)) return refused(400, T`method must be one of ${HTTP_METHODS.join(", ")}`, "METHOD");
  const port = Number(b?.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return refused(400, T("port must be an integer 1–65535"), "PORT");
  const ports = new Set(store.listProjectServices(chat.projectId).map((s) => Number(s.port)).filter((p) => Number.isInteger(p) && p > 0));
  if (cbasePorts().has(port)) return refused(403, T`rejected: port ${port} is cbase's own backend, not a project service`, "PORT_CBASE");
  if (!ports.has(port)) {
    return refused(403, T`rejected: port ${port} is not registered for this project (registered: ${[...ports].sort((x, y) => x - y).join(", ") || "none"})`, "PORT_FOREIGN");
  }
  const rawPath = typeof b?.path === "string" ? b.path : "";
  if (!rawPath.startsWith("/") || rawPath.startsWith("//") || /[\r\n]/.test(rawPath)) return refused(400, T("path must start with a single / (no host, no line breaks)"), "PATH");
  const headerIn = b?.headers && typeof b.headers === "object" && !Array.isArray(b.headers) ? b.headers : {};
  const entries = Object.entries(headerIn);
  if (entries.length > HTTP_HEADERS_MAX) return refused(400, T`at most ${HTTP_HEADERS_MAX} headers`, "HEADERS");
  const headers = {};
  for (const [k, v] of entries) {
    if (typeof v !== "string" || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) || /[\r\n]/.test(v)) return refused(400, T`header ${k.slice(0, 60)} is not a valid header`, "HEADERS");
    headers[k] = v;
  }
  let base;
  try { base = targetFor({ projectId: chat.projectId, instance: instanceName(chat), port }); }
  catch (e) { return refused(Number(e?.status) || 409, String(e?.message || e), e?.code || "TARGET"); }
  const url = new URL(rawPath, base);
  if (url.origin !== new URL(base).origin) return refused(400, T("path must stay on the service's origin"), "PATH");

  const signal = AbortSignal.timeout(HTTP_TIMEOUT_MS);
  let res;
  try { res = await fetchSeam(url.href, { method, headers, redirect: "manual", signal }); }
  catch (e) {
    const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
    return { status: 200, body: { error: timeout ? T`no answer within ${HTTP_TIMEOUT_MS / 1000} s` : T`request failed: ${String(e?.cause?.code || e?.message || e).slice(0, 200)}`, url: url.pathname + url.search } };
  }
  const { text, bytes, truncated } = await readCapped(res, signal);
  const outHeaders = {};
  res.headers.forEach((v, k) => { outHeaders[k] = v; });
  return {
    status: 200,
    body: {
      status: res.status, headers: outHeaders, body: text, bytes, truncated,
      ...(truncated ? { note: T`The body was cut after ${HTTP_BODY_MAX / 1024} KB.` } : {}),
    },
  };
}

/** The body up to HTTP_BODY_MAX bytes (the stream is cancelled behind it). */
async function readCapped(res, signal) {
  if (!res.body) return { text: "", bytes: 0, truncated: false };
  const reader = res.body.getReader();
  const parts = [];
  let bytes = 0, truncated = false;
  try {
    for (;;) {
      if (signal.aborted) { truncated = true; break; }
      const { done, value } = await reader.read();
      if (done) break;
      const room = HTTP_BODY_MAX - bytes;
      if (value.byteLength > room) { parts.push(value.subarray(0, room)); bytes += room; truncated = true; break; }
      parts.push(value);
      bytes += value.byteLength;
    }
  } catch { truncated = true; }
  finally { try { await reader.cancel(); } catch { /* already closed */ } }
  return { text: Buffer.concat(parts.map((p) => Buffer.from(p))).toString("utf8"), bytes, truncated };
}
