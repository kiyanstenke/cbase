// The server's upgrade paths — ONE classification for the two listeners on the `upgrade` event (tunnel.js attachTunnel,
// browsers.js attachBrowserUpgrades). A leaf with no imports.
//
//   "tunnel"    only for the NORMALISED pathname "/api/tunnel" (exact) — tunnel.js reads port and instance from the query;
//   "stream"    the WebSocket of the streamed browser (browser-display.js), only for the pattern on the RAW path — that is how
//               browsers.js reads the browser id, and the fence requires in its scope that raw and normalised are the same path
//               (projectbox/fence.js fenceUpgrade); a query is allowed;
//   "cdp"       an agent's Playwright MCP with its ticket (browser-tickets.js), exactly this path;
//   null        unknown: the listener that sees it first sends it through the fence (401/403 from a project network) and ends
//               the socket; the second one sees `socket.destroyed` and does nothing.
// Every other path must get an answer: `/api/tunnelx` and `/api/tunnel/../a` would otherwise leave the socket hanging open,
// with no response and no fence.
export const STREAM_UPGRADE = /^\/api\/browsers\/([0-9a-f-]+)\/stream(?:\?|$)/;
export const CDP_UPGRADE = /^\/api\/browsers\/cdp\/([A-Za-z0-9_-]{16,64})$/;

export function upgradeWay(rawUrl) {
  let path;
  try { path = new URL(String(rawUrl || "/"), "http://x").pathname; } catch { return null; }
  if (path === "/api/tunnel") return "tunnel";
  if (CDP_UPGRADE.test(String(rawUrl || ""))) return "cdp";
  return STREAM_UPGRADE.test(String(rawUrl || "")) ? "stream" : null;
}
