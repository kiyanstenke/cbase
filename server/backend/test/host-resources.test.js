import "./no-real-cli.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import nodeFs from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import test from "node:test";
import * as hostRes from "../electron/server/host-resources.js";
import { cpuTicks, sharesBetween, ticksFromStat, CPU_WINDOW_MAX_MS, CPU_WINDOW_MIN_MS } from "../electron/server/host-cpu.js";

const { hostResources, vmStatStorage } = hostRes;

// ── macOS: "available" from vm_stat ──
//
// hostResources used to take `os.freemem()` on macOS - only the free pages. macOS fills free memory with file cache; the
// services pill thus stood at 86-88 % "occupied" while `memory_pressure` reported 71 % free (head comment of host-resources.js).
//
// Recorded on a Mac (Apple Silicon, hw.memsize 38654705664 = 36 GiB) with `vm_stat`, verbatim. At the same moment
// `memory_pressure` reported 71 % free.
//
// Counter-tests (which sabotage turns which test red): page size fixed 16384 instead of from the header line => "Intel"
// red; drop `- values["Pages purgeable"]` => "recorded" red; a missing counter as 0 instead of null => "without Anonymous
// pages" red; drop the darwin branch in hostResources (fallback os.freemem) => "hostResources on this Mac" red. Set
// `includeDisk` in `projects/routes.js` fixed to `true` (the server no longer reads `disk=0`) => "`disk=0` omits the folder size" red.
const VM_STAT_MAC = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                   285613.
Pages active:                                 671477.
Pages inactive:                               671497.
Pages speculative:                             12899.
Pages throttled:                                   0.
Pages wired down:                             321170.
Pages purgeable:                               31096.
"Translation faults":                     2931595544.
Pages copy-on-write:                       168648432.
Pages zero filled:                        3922842116.
Pages reactivated:                          45321078.
Pages purged:                               21054179.
File-backed pages:                            496274.
Anonymous pages:                              859599.
Pages stored in compressor:                   766722.
Pages occupied by compressor:                 341312.
Decompressions:                             30256029.
Compressions:                               47002404.
Pageins:                                    53958484.
Pageouts:                                      11460.
Swapins:                                       65717.
Swapouts:                                     201140.
`;
const MEMSIZE = 38654705664;

test("vmStatStorage: recorded Mac output - occupied is app memory + wired + compressed, not everything except the free pages", () => {
  const m = vmStatStorage(VM_STAT_MAC, MEMSIZE);
  assert.ok(m, "the recorded output is not readable");
  assert.equal(m.totalBytes, MEMSIZE);
  // (Anonymous 859599 - purgeable 31096 + wired 321170 + compressor 341312) x 16384 = 24428298240 occupied.
  assert.equal(m.availableBytes, MEMSIZE - 24428298240);
  const occupied = 1 - m.availableBytes / m.totalBytes;
  const onlyFree = 1 - (285613 * 16384) / MEMSIZE;
  console.log(`  [vm_stat] occupied ${(occupied * 100).toFixed(1)} % (os.freemem would say ${(onlyFree * 100).toFixed(1)} %; memory_pressure at the same moment: 71 % free)`);
  assert.ok(Math.abs(occupied - 0.632) < 0.001, `occupied ${occupied}`);
  // The pill turns yellow from 70 %: the old reading (only free pages) was above, the new one below.
  assert.ok(onlyFree > 0.7 && occupied < 0.7);
});

test("vmStatStorage: the page size comes from the header line - 4096 on Intel, not fixed 16384", () => {
  const intel = VM_STAT_MAC.replace("page size of 16384 bytes", "page size of 4096 bytes");
  const total = 17179869184; // 16 GiB
  const m = vmStatStorage(intel, total);
  assert.ok(m, "the Intel output is not readable");
  assert.equal(m.availableBytes, total - 1490985 * 4096);
});

test("vmStatStorage: unreadable means null (fallback), never a number from missing counters", () => {
  assert.equal(vmStatStorage(VM_STAT_MAC.replace(/^Anonymous pages:.*\n/m, ""), MEMSIZE), null, "without Anonymous pages");
  assert.equal(vmStatStorage(VM_STAT_MAC.replace(/^Pages occupied by compressor:.*\n/m, ""), MEMSIZE), null, "without compressor");
  assert.equal(vmStatStorage(VM_STAT_MAC.replace(/^Mach Virtual.*\n/, ""), MEMSIZE), null, "without header line no page size");
  assert.equal(vmStatStorage("", MEMSIZE), null);
  assert.equal(vmStatStorage(null, MEMSIZE), null);
  assert.equal(vmStatStorage(VM_STAT_MAC, 0), null, "without total size no share");
  // More occupied than total (counter state between two queries): available 0, not negative.
  assert.equal(vmStatStorage(VM_STAT_MAC, 1024).availableBytes, 0);
});

test("hostResources on this Mac: available comes from vm_stat, not from os.freemem", () => {
  // On Linux hostResources reads /proc/meminfo; there the test below checks the shape. No skip: a skipped test counted red
  // in the gate.
  if (process.platform !== "darwin") {
    assert.ok(hostResources(process.cwd()).mem.totalBytes > 0);
    return;
  }
  const read = () => vmStatStorage(spawnSync("/usr/bin/vm_stat", [], { encoding: "utf8" }).stdout, os.totalmem());
  const prior = read();
  const h = hostResources(process.cwd());
  const after = read();
  assert.ok(prior && after, "vm_stat is not readable on this Mac");
  // Tolerance: memory moves between the queries, and hostResources caches for 3 s.
  const tol = Math.max(0.05 * h.mem.totalBytes, 2 ** 30);
  const lo = Math.min(prior.availableBytes, after.availableBytes) - tol;
  const hi = Math.max(prior.availableBytes, after.availableBytes) + tol;
  console.log(`  [vm_stat] hostResources ${(h.mem.availableBytes / 2 ** 30).toFixed(2)} GiB available · vm_stat ${(prior.availableBytes / 2 ** 30).toFixed(2)}-${(after.availableBytes / 2 ** 30).toFixed(2)} GiB · os.freemem ${(os.freemem() / 2 ** 30).toFixed(2)} GiB`);
  assert.ok(h.mem.availableBytes >= lo && h.mem.availableBytes <= hi,
    `hostResources reports ${h.mem.availableBytes} B available, vm_stat ${prior.availableBytes}...${after.availableBytes} - does the darwin branch still read vm_stat?`);
});

test("hostResources: fixed shape, disk at the named path, without a path no disk", () => {
  const h = hostResources(process.cwd());
  assert.ok(h.mem.totalBytes > 0 && h.mem.availableBytes >= 0 && h.mem.availableBytes <= h.mem.totalBytes);
  assert.ok(h.cpu.count >= 1 && Number.isFinite(h.cpu.load1) && Number.isFinite(h.cpu.load15));
  assert.ok(h.swap === null || (h.swap.totalBytes > 0 && h.swap.freeBytes <= h.swap.totalBytes));
  assert.ok(h.disk && h.disk.totalBytes > 0 && h.disk.freeBytes <= h.disk.totalBytes && h.disk.path === process.cwd());
  // An unreadable path costs only the disk, not the answer.
  assert.equal(hostResources("/exists/es/not").disk, null);
});

// The machine's counters and its load, set by the test: at every reading 13 % more work and 79 % more waiting for the disk, beside a load of
// 1.11 per core — so no other number of the machine can stand in for the measured one. /proc/stat is read
// first on every system, so this works on a Mac too.
function countersOf(t) {
  let n = 0;
  const readFileSync = nodeFs.readFileSync;
  t.mock.method(nodeFs, "readFileSync", (file, ...rest) =>
    (file === "/proc/stat" ? `cpu  ${10_000 + 100 * ++n} 0 ${3000 + 30 * n} ${9_000_000 + 80 * n} ${400_000 + 790 * n} 0 0 0 0 0\n` : readFileSync(file, ...rest)));
  const load = [1.11, 1.05, 0.98].map((x) => x * os.cpus().length);
  t.mock.method(os, "loadavg", () => load);
  return load;
}

test("GET /api/project-resources carries `host` - and `disk=0` omits the folder size, without the parameter it is included as before", async (t) => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { startServer } = await import("../electron/server/server.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-host-resources-"));
  let server;
  try {
    server = await startServer({ port: 0, dataRoot: path.join(root, "data"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
    const base = `http://127.0.0.1:${server.address().port}`;
    const ws = await (await fetch(`${base}/api/workspaces`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "T", path: root }) })).json();
    const load = countersOf(t);
    const r = await (await fetch(`${base}/api/project-resources?workspaceId=${ws.id}&disk=0`)).json();
    t.mock.restoreAll();
    assert.ok(Array.isArray(r.resources), "resources stays a list");
    assert.ok(r.host && r.host.mem.totalBytes > 0 && r.host.cpu.count >= 1, JSON.stringify(r.host));
    assert.deepEqual(r.host.cpu, { count: os.cpus().length, load1: load[0], load5: load[1], load15: load[2], busy: 0.13, iowait: 0.79 },
      "the first answer already carries the MEASURED shares, and the load stays what it is, for older clients");

    // `disk=0` skips the folder size: the services pill stands on EVERY page and asks closed with `disk=0` - the folder size
    // (`du` over every project folder) only shows in its menu. If the server no longer reads the parameter, the `du` would
    // silently run every minute; without it the server computes WITH it as before.
    // Empty folder on creating (a full one would trigger the services scan), the file afterwards.
    const projDir = path.join(root, "proj");
    const proj = await (await fetch(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "P", path: projDir }) })).json();
    assert.ok(proj.id, JSON.stringify(proj));
    fs.writeFileSync(path.join(projDir, "data.bin"), Buffer.alloc(256 * 1024, 1));
    const without = await (await fetch(`${base}/api/project-resources?workspaceId=${ws.id}&disk=0`)).json();
    const rowWithout = without.resources.find((x) => x.projectId === proj.id);
    assert.equal(rowWithout?.diskBytes, null, `with disk=0 no folder size - ${JSON.stringify(rowWithout)}`);
    const including = await (await fetch(`${base}/api/project-resources?workspaceId=${ws.id}`)).json();
    const rowWith = including.resources.find((x) => x.projectId === proj.id);
    assert.ok(typeof rowWith?.diskBytes === "number" && rowWith.diskBytes >= 256 * 1024, `without the parameter WITH folder size as before - ${JSON.stringify(rowWith)}`);
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) { console.warn("cleanup:", e.message); }
  }
});

// ── CPU use from the kernel's counters ──
//
// "CPU" used to be the load average divided by the cores: 94-111 % on a machine that was busy to 12-13 %. Counter-tests: iowait among the
// busy ones, or steal not => "what counts as busy" red; `platform === "linux"` ignored => "not readable" red (os.cpus() would answer
// without iowait); `busy >= 0` gone => "not readable" red; the branch for a window that is too short gone => "several askers" red;
// `opening` not shared => the same test red; the staleness check gone => "after a gap" red; one byte more in one copy => "the two copies"
// red; `busy` dropped from the answer of the route, or filled from the load (`Math.min(1, load1 / count)`) => "GET ... carries `host`" red; a
// jump of the idle counter counted as "no idle time" => "a core that comes back" and "CPU meter after a jump" red.
const STAT = (user, nice, system, idle, iowait, irq, softirq, steal, guest = 0) =>
  `cpu  ${user} ${nice} ${system} ${idle} ${iowait} ${irq} ${softirq} ${steal} ${guest} 0\ncpu0 1 1 1 1 1 1 1 1 1 0\nintr 1\n`;

test("CPU: what counts as busy - user, nice, system, irq, softirq and steal, not idle and iowait, and guest not twice", () => {
  const before = ticksFromStat(STAT(100, 10, 50, 1000, 200, 5, 5, 30, 40));
  assert.deepEqual(before, { busy: 200, idle: 1200, iowait: 200 });
  const between = (...d) => sharesBetween(before, ticksFromStat(STAT(...[100, 10, 50, 1000, 200, 5, 5, 30, 40].map((v, i) => v + (d[i] ?? 0)))));
  const step = (...d) => between(...d).busy;
  for (const i of [0, 1, 2, 5, 6, 7]) assert.equal(step(...Array.from({ length: 8 }, (_, k) => (k === i ? 25 : k === 3 ? 75 : 0))), 0.25, `field ${i} is work`);
  assert.deepEqual(between(0, 0, 0, 50, 50), { busy: 0, iowait: 0.5 }, "waiting for the disk is not work, and is named");
  assert.equal(step(25, 0, 0, 75, 0, 0, 0, 0, 25), 0.25, "guest is contained in user");
  assert.equal(step(10, 0, 0, 90, -5), 0.1053, "a small correction of iowait downwards does not spoil the window");
  assert.equal(between(10, 0, 0, 90, -5).iowait, 0, "never below 0");
  assert.equal(between(100, 0, 0, 0, -3).busy, 1, "a machine without any idle time is busy, also with a small correction");
});

// The kernel takes the idle time of a core from another source while the core is off line, so the sum can jump back when it returns (after
// a suspend too). That is no "no idle time": it is no measurement.
test("CPU: a core that comes back - an idle counter that jumps back is not measured, instead of 100 %", () => {
  const before = { busy: 1000, idle: 9e6, iowait: 5000 };
  assert.deepEqual(sharesBetween(before, { busy: 1010, idle: 7e6, iowait: 5000 }), { busy: null, iowait: null });
  assert.deepEqual(sharesBetween(before, { busy: 1010, idle: 9e6 - 400, iowait: 5000 }), { busy: null, iowait: null }, "one second of 4 cores");
  assert.deepEqual(sharesBetween(before, { busy: 1010, idle: 9e6 + 90, iowait: 100 }), { busy: 0.1, iowait: null }, "only the waiting jumped");
});

test("CPU: not readable means null, never 0 - and on Linux no detour over os.cpus()", () => {
  const cpus = () => [{ times: { user: 30, nice: 0, sys: 10, idle: 60, irq: 0 } }, { times: { user: 0, nice: 0, sys: 0, idle: 100, irq: 0 } }];
  const none = () => { throw new Error("ENOENT"); };
  assert.deepEqual(cpuTicks({ read: none, cpus, platform: "darwin" }), { busy: 40, idle: 160 });
  assert.deepEqual(sharesBetween({ busy: 40, idle: 160 }, { busy: 50, idle: 250 }), { busy: 0.1, iowait: null }, "macOS does not tell who waits for the disk");
  assert.equal(cpuTicks({ read: none, cpus, platform: "linux" }), null);
  assert.equal(cpuTicks({ read: none, cpus: () => [], platform: "darwin" }), null);
  assert.equal(cpuTicks({ read: () => "cpu0 1 2 3 4\n", cpus, platform: "linux" }), null, "without the line of all cores");
  assert.equal(ticksFromStat("cpu  1 2 3\n"), null);
  const t = { busy: 10, idle: 10 };
  for (const [a, b] of [[null, t], [t, null], [t, t], [t, { busy: 5, idle: 100 }]]) assert.deepEqual(sharesBetween(a, b), { busy: null, iowait: null }, JSON.stringify([a, b]));
  assert.equal(sharesBetween(t, { busy: 10, idle: 20 }).busy, 0, "0 is measured");
});

// A machine with 4 cores whose clock the test sets; `cores` are busy.
function machine(cores) {
  const m = { now: 1_000_000, busy: 5_000_000, idle: 90_000_000, cores, pauses: [] };
  m.pass = (ms) => { m.now += ms; m.busy += ms * m.cores; m.idle += ms * (4 - m.cores); };
  m.seams = { clock: () => m.now, ticks: () => ({ busy: m.busy, idle: m.idle }), wait: async (ms) => { m.pauses.push(ms); m.pass(ms); } };
  return m;
}
const busyOf = (measure) => async () => (await measure()).busy;

test("CPU meter: the first question gets a fresh short window, and several askers do not cut each other's window", async () => {
  const m = machine(2);
  const measure = busyOf(hostRes.cpuMeterFor(m.seams));
  assert.deepEqual(await Promise.all([measure(), measure()]), [0.5, 0.5], "two at once share one window");
  assert.deepEqual(m.pauses, [CPU_WINDOW_MIN_MS]);
  m.cores = 1;
  m.pass(15_000);
  assert.equal(await measure(), 0.25, "on schedule: the window since the last question");
  m.cores = 4;
  m.pass(CPU_WINDOW_MIN_MS - 1);
  assert.equal(await measure(), 0.25, "right after another one: its value");
  m.pass(1);
  assert.equal(await measure(), 1, "and the window went on from the last measurement");
  assert.equal(m.pauses.length, 1, "nobody on schedule waits");
});

test("CPU meter after a gap: a fresh window, not the average over the gap; without counters null and no pause", async () => {
  const m = machine(0);
  const measure = busyOf(hostRes.cpuMeterFor(m.seams));
  assert.equal(await measure(), 0);
  m.pass(CPU_WINDOW_MAX_MS);
  m.cores = 4;
  assert.equal(await measure(), 1);
  const pauses = [];
  assert.deepEqual(await hostRes.cpuMeterFor({ ticks: () => null, clock: () => 1, wait: async (ms) => { pauses.push(ms); } })(), { busy: null, iowait: null });
  assert.deepEqual(pauses, []);
});

test("CPU meter after a jump of the idle counter: once not measured, then the machine's share again", async () => {
  const m = machine(1);
  const measure = busyOf(hostRes.cpuMeterFor(m.seams));
  assert.equal(await measure(), 0.25);
  m.pass(15_000);
  m.idle -= 2_000_000;
  assert.equal(await measure(), null, "not 100 %");
  m.pass(15_000);
  assert.equal(await measure(), 0.25);
});

test("the two copies of host-cpu.js (backend and gateway) are the same", () => {
  const read = (rel) => nodeFs.readFileSync(new URL(rel, import.meta.url), "utf8");
  assert.equal(read("../electron/server/host-cpu.js"), read("../../gateway/host-cpu.js"));
});

// ── The quota of the user container ──
//
// In the user container (Sysbox) /proc/meminfo shows the HOST (the same reading as workflows/storage-gate.js) - the limit
// of the container (8 GiB, 2 CPUs) stands in the cgroup. `quota` is separate from `host` (`memory.max` with OCCUPIED =
// `memory.current - inactive_file`, `cpu.max` as a number of CPUs), `max` means no limit, and `memLimitBytes` of a relocated
// project (docker stats reports the limit of the machine when it has none of its own) never exceeds the quota. Root seam as
// in the storage gate: CBASE_STORAGE_ROOT.
// Counter-tests: `quotaResources` always returns null => "cgroup limit" red; the cap in `storageLimitInQuota` gone =>
// "memLimitBytes" red.
const GIB = 1024 ** 3;
function fakeRoot({ memMax = String(8 * GIB), current = String(3 * GIB), stat = `anon 1\ninactive_file ${GIB}\n`, cpuMax = "200000 100000" } = {}) {
  const fs = nodeFs;
  const path = nodePath;
  const w = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-quota-"));
  fs.mkdirSync(path.join(w, "sys", "fs", "cgroup"), { recursive: true });
  fs.mkdirSync(path.join(w, "proc"), { recursive: true });
  const cg = (n, t) => fs.writeFileSync(path.join(w, "sys", "fs", "cgroup", n), `${t}\n`);
  cg("memory.max", memMax);
  cg("memory.current", current);
  cg("memory.stat", stat);
  cg("cpu.max", cpuMax);
  // The numbers of the HOST: 32 GiB, of which 20 available.
  fs.writeFileSync(path.join(w, "proc", "meminfo"), `MemTotal:       ${32 * 1024 * 1024} kB\nMemFree:        1 kB\nMemAvailable:   ${20 * 1024 * 1024} kB\nSwapTotal:      0 kB\nSwapFree:       0 kB\n`);
  return w;
}
async function withRoot(w, fn) {
  const saved = process.env.CBASE_STORAGE_ROOT;
  process.env.CBASE_STORAGE_ROOT = w;
  try { return await fn(); } finally {
    if (saved === undefined) delete process.env.CBASE_STORAGE_ROOT; else process.env.CBASE_STORAGE_ROOT = saved;
  }
}

test("cgroup limit (memory.max, cpu.max) as `quota` separate from the host - `max` means no limit", async () => {
  const w = fakeRoot();
  const without = fakeRoot({ memMax: "max", cpuMax: "max 100000" });
  try {
    await withRoot(w, () => {
      const h = hostResources(w);
      assert.deepEqual(h.mem, { totalBytes: 32 * GIB, availableBytes: 20 * GIB }, "host stays the host (/proc/meminfo)");
      assert.equal(typeof hostRes.quotaResources, "function", "quotaResources is missing");
      assert.deepEqual(hostRes.quotaResources(), {
        mem: { totalBytes: 8 * GIB, usedBytes: 2 * GIB, availableBytes: 6 * GIB },
        cpu: { count: 2 },
      });
    });
    // Only the CPU limited, or only the memory: the other part is null.
    fs_write(w, "sys/fs/cgroup/cpu.max", "max 100000");
    await withRoot(w, () => assert.deepEqual(hostRes.quotaResources().cpu, null));
    await withRoot(without, () => {
      assert.equal(hostRes.quotaResources(), null, "without a cgroup limit no quota");
      assert.equal(hostResources(without).mem.totalBytes, 32 * GIB, "only host");
    });
  } finally {
    for (const d of [w, without]) nodeFs.rmSync(d, { recursive: true, force: true });
  }
});
const fs_write = (w, rel, t) => nodeFs.writeFileSync(nodePath.join(w, rel), `${t}\n`);

test("memLimitBytes of a relocated project (and per instance) never exceeds the quota; without quota or without instance unchanged", () => {
  assert.equal(typeof hostRes.storageLimitInQuota, "function", "storageLimitInQuota is missing");
  const k = { mem: { totalBytes: 8 * GIB, usedBytes: 0, availableBytes: 8 * GIB }, cpu: null };
  const row = { projectId: "p1", memBytes: GIB, memLimitBytes: 31 * GIB, instances: [{ identifier: "p1/main", memLimitBytes: 31 * GIB }, { identifier: "p1/copy-k1", memLimitBytes: 0 }] };
  assert.deepEqual(hostRes.storageLimitInQuota(row, k, true), {
    ...row, memLimitBytes: 8 * GIB, instances: [{ identifier: "p1/main", memLimitBytes: 8 * GIB }, { identifier: "p1/copy-k1", memLimitBytes: 0 }],
  });
  assert.equal(hostRes.storageLimitInQuota(row, null, true), row, "without quota the same row");
  assert.equal(hostRes.storageLimitInQuota(row, k, false), row, "without instance the same row");
  const small = { projectId: "p2", memLimitBytes: 2 * GIB };
  assert.deepEqual(hostRes.storageLimitInQuota(small, k, true), small, "a smaller limit stays");
});

test("GET /api/project-resources carries `quota` next to `host`", async () => {
  const fs = nodeFs;
  const path = nodePath;
  const { startServer } = await import("../electron/server/server.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-quota-route-"));
  const w = fakeRoot();
  let server;
  try {
    server = await startServer({ port: 0, dataRoot: path.join(root, "data"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
    const base = `http://127.0.0.1:${server.address().port}`;
    const ws = await (await fetch(`${base}/api/workspaces`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "T", path: root }) })).json();
    const r = await withRoot(w, async () => (await fetch(`${base}/api/project-resources?workspaceId=${ws.id}&disk=0`)).json());
    assert.deepEqual(r.quota, { mem: { totalBytes: 8 * GIB, usedBytes: 2 * GIB, availableBytes: 6 * GIB }, cpu: { count: 2 } }, JSON.stringify(r));
    assert.equal(r.host.mem.totalBytes, 32 * GIB, "host is the host");
    // Without a root on this machine (the Mac, no /sys/fs/cgroup): no quota.
    if (process.platform === "darwin") {
      const m = await (await fetch(`${base}/api/project-resources?workspaceId=${ws.id}&disk=0`)).json();
      assert.equal(m.quota, null);
    }
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    for (const d of [root, w]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { console.warn("cleanup:", e.message); } }
  }
});
