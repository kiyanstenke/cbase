// The warnings the gateway prints at start when its configuration is weaker than production expects. Pure: env in, lines out —
// index.js logs them next to the listen line. Guard: startup-warnings.test.js.
//   GW_RUNTIME empty          user containers run as plain Docker containers: no Sysbox, so weaker isolation and no project
//                             containers (those need the inner dockerd that only sysbox-runc gives without --privileged).
//   GW_SECURE != "1"          the session cookie goes out without the Secure flag, http is neither redirected nor refused, and https
//                             carries no HSTS. On a non-loopback GW_HOST the gateway is reachable from outside: a warning. On
//                             loopback it is a warning too, worded for the case it cannot see: a TLS proxy or tunnel on the same host
//                             (the usual production form) — without one, on the own machine, unset is right.

/** True for addresses only this machine can reach (127.0.0.0/8, ::1, localhost, IPv4-mapped loopback). */
export function isLoopbackHost(host) {
  const h = String(host ?? "").trim().toLowerCase().replace(/^\[(.*)\]$/, "$1");
  if (h === "localhost" || h === "::1" || h === "0:0:0:0:0:0:0:1") return true;
  const v4 = h.startsWith("::ffff:") ? h.slice(7) : h;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4);
}

/** The warning lines for this environment (empty when the configuration is the production one). Defaults as in index.js. */
export function startupWarnings(env = process.env) {
  const out = [];
  const runtime = String(env.GW_RUNTIME || "").trim();
  const host = env.GW_HOST || "127.0.0.1";
  if (!runtime) {
    out.push("[gateway] WARNING: GW_RUNTIME is empty — user containers run as plain Docker containers without Sysbox "
      + "(weaker isolation, no project containers). Set GW_RUNTIME=sysbox-runc for production.");
  }
  if (env.GW_SECURE === "1") return out;
  if (isLoopbackHost(host)) {
    out.push('[gateway] WARNING: GW_SECURE is not "1" — if a TLS proxy or tunnel on this host makes the gateway public, set '
      + "GW_SECURE=1 (Secure session cookie, http redirected to https, HSTS). For use on this machine alone leave it unset.");
  } else {
    out.push(`[gateway] WARNING: GW_HOST=${host} is not a loopback address and GW_SECURE is not "1" — session cookies are sent `
      + "without the Secure flag. Set GW_SECURE=1 behind TLS.");
  }
  return out;
}
