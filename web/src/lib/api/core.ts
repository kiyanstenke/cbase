
// UI and API come from the same server (Electron, 127.0.0.1:7718) — relative paths suffice.
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "";

/** How this client names itself to the gateway (`X-Cbase-Client`), like the iOS app: a session opened by a page from before 0.16 is no
 *  longer listed as an app that sends the readable password once a client of today speaks through it. `api`: the level this client speaks. */
export const CLIENT_NAME = `web/${process.env.NEXT_PUBLIC_CBASE_VERSION || "0"}; api=3`;

async function answerOf(path: string, opts?: RequestInit): Promise<{ r: Response; data: unknown }> {
  try {
    const r = await fetch(`${API_BASE}${path}`, {
      ...opts,
      headers: {
        ...(opts?.body ? { "Content-Type": "application/json" } : {}),
        ...(path.startsWith("/gw/") ? { "X-Cbase-Client": CLIENT_NAME } : {}),
        ...(opts?.headers ?? {}),
      },
    });
    const ct = r.headers.get("content-type") ?? "";
    return { r, data: ct.includes("json") ? await r.json() : await r.text() };
  } catch (e) {
    // Marked where it happens: that no answer came cannot be told afterwards from the error, every browser throws its own.
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { noAnswer: true });
  }
}
/** The id of a git action the server is still working on (409 `GIT_RUNNING`, server devtools/git-long-action.js), otherwise null. */
const gitRunning = (r: Response, data: unknown): string | null => {
  const d = data as { code?: unknown; id?: unknown } | null;
  return r.status === 409 && d && typeof d === "object" && d.code === "GIT_RUNNING" && typeof d.id === "string" ? d.id : null;
};

export async function api<T = unknown>(path: string, opts?: RequestInit): Promise<T> {
  let { r, data } = await answerOf(path, opts);
  // A git action (hooks, a big checkout, a push) may outlive its request. "Still running" is no failure: ask for its answer until it is
  // there — the caller waits like for a short action and gets exactly what that would have answered.
  for (let id = gitRunning(r, data); id; id = gitRunning(r, data)) {
    ({ r, data } = await answerOf(`${path.replace(/\/git\/.*$/, "/git/action")}?id=${encodeURIComponent(id)}`, { signal: opts?.signal }));
  }
  if (!r.ok) {
    const msg =
      (typeof data === "object" && data && ((data as Record<string, unknown>).error || (data as Record<string, unknown>).detail)) ||
      r.statusText;
    // Behind the tunnel a long request ends with 524 and an HTML page, and over HTTP/2 `statusText` is
    // empty — the error then had NO text and the UI showed an empty red line. Without text the status
    // code stands there.
    const err = new Error(String(msg ?? "").trim() || `HTTP ${r.status}`);
    // Keep structured error fields (e.g. authRequired/host for git) for callers.
    if (typeof data === "object" && data) Object.assign(err, data);
    // The status code for callers that tell it apart (524 means "the tunnel gave up, the gateway keeps
    // working" — lib/administration-procedure.ts `runningStill`). AFTER the body: a field of the same name there does not overwrite it.
    Object.assign(err, { httpStatus: r.status });
    // Who was asked: a 401 of the container is something else than one of the gateway (lib/vault/fault.ts).
    Object.assign(err, { askedAt: path });
    throw err;
  }
  return data as T;
}

