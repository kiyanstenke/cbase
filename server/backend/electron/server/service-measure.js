// The numbers of containers and folders for the resources of the projects (services.js projectResources): the reader of `docker stats`, the sum over several
// containers, the size of a folder. Who is asked, and when again, stays in services.js.
import { execFile } from "node:child_process";

const B = { k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 };
function parseBytes(s) {
  const m = String(s || "").trim().match(/^([\d.]+)\s*([kmgt]?i?)b?$/i);
  if (!m) return 0;
  const n = parseFloat(m[1]); const u = m[2].toLowerCase()[0] || "";
  return Math.round(n * (B[u] || 1));
}
// The template and its reader — shared by the local call and the project container's (instanceStatsAll).
export const STATS_TEMPLATE = "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}";
export function statsFrom(stdout) {
  const map = new Map();
  for (const line of String(stdout || "").split("\n")) {
    const [name, cpu, mem] = line.split("\t");
    if (!name) continue;
    const [used, limit] = String(mem || "").split("/");
    map.set(name.trim(), {
      cpu: parseFloat(String(cpu || "").replace("%", "")) || 0,
      memBytes: parseBytes(used), memLimitBytes: parseBytes(limit),
    });
  }
  return map;
}

// Folder size (disk) per project — `du` is costly, hence cached longer (60 s) per path.
const duCache = new Map(); // path -> { at, bytes }
export function dirSize(dir) {
  const c = duCache.get(dir);
  if (c && Date.now() - c.at < 60_000) return Promise.resolve(c.bytes);
  return new Promise((resolve) => {
    execFile("du", ["-sk", dir], { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      const kb = err ? 0 : parseInt(String(stdout || "").trim().split(/\s+/)[0], 10) || 0;
      const bytes = kb * 1024;
      duCache.set(dir, { at: Date.now(), bytes });
      resolve(bytes);
    });
  });
}

// Combine the resources of several containers. For unlimited containers `docker stats` reports the same shared Docker/host RAM
// capacity for EVERY container. The usages are added, but this capacity is counted only once (as the maximum) — 11 containers
// with "15.5 GiB limit" each do not mean 170.5 GiB of RAM available.
export function aggregateContainerStats(rows) {
  let cpu = 0, memBytes = 0, memLimitBytes = 0;
  for (const s of rows || []) {
    cpu += Number(s?.cpu) || 0;
    memBytes += Number(s?.memBytes) || 0;
    memLimitBytes = Math.max(memLimitBytes, Number(s?.memLimitBytes) || 0);
  }
  return {
    cpu: Math.round(cpu * 10) / 10,
    memBytes,
    memLimitBytes,
    containers: Array.isArray(rows) ? rows.length : 0,
  };
}
