// The code map (spec "Codekarte", slices 2 and 4), web side. Three parts:
//
// (1) The pure modules, compiled here with tsc and EXECUTED:
//     - lib/api/codemap.ts (contract version 2): the paths are the spec's (`POST <apiBase>/lsp/codemap/{status,graph,layout}`,
//       `?instance=` for a copy), the bodies carry what the contract names (`{}`, `{ tests }`, `{ get: true }`, `{ patch }` — never
//       `set`), the file text comes from `files/read`; the normalisers: an unknown state is "unavailable" with the server's word as
//       reason, a missing number is null (never 0), `languages` per language, `clipped` on status, graph and layout, sites keep their
//       `end` (a missing or backwards end is the start), ids without a line (`~2` for the same name again) and a duplicate id drops,
//       an edge to an unknown function drops, a function's file is derived when `files` misses it.
//     - lib/codemap-sync.ts: ask only while visible and on screen (one first question without a graph), fetch the graph for a new
//       version also when "unavailable", never without a version; the layout: nothing is written before a successful get, drags
//       before it stay and leave after it, a patch merges, null deletes (in the view too), "Reset layout" deletes only stored keys, a
//       failed get keeps the local state; the status line: reason codes and languages become sentences that all have German pairs.
//     - lib/codemap.ts: one level (folder boxes, file boxes with rows, outside boxes via the deepest common folder, function blocks in a
//       file level), fine edges per row pair with kinds (callback and bridge dashed), bundled edges per box pair with the count; filters
//       (tests, external, changed only = marked + direct neighbours, nothing without valid marks); "unused?" (not exported, not a route,
//       no caller, bridges count); search (ranking, landing level, a file without language is selected in its folder); focus at a line
//       (innermost function); "go to open file"; the glow keys of a new graph (functions, their file and folders; a function that
//       only moved down keeps its id and does not glow); a vanished level falls back to its nearest existing ancestor.
//     - lib/codemap-layout.ts: callers left of callees (a cycle does not break it), columns do not overlap, nodes without edges in a grid
//       below, the barycentre sweep removes a crossing, the anchor of a row.
// (2) The wiring, read BY PATH with anchors that throw: the view in the + menu (VIEWS, icon, name), the stage draws the map and hides the
//     title row, the code area is not shown under the map, "Open in code" reaches only the CodePane of its target and opens at the
//     position, "Show on Code Map" is registered and only in a chat's code area, the data hook polls only while visible and fetches the
//     graph only on a new version.
// (3) Every t("...") key of the code map has its German pair (and the view's name is "Codekarte").
//
// COUNTER-TESTS BUILT IN (each a copy of the source with ONE changed spot; the named check must turn red, and the spot must exist
// exactly once, otherwise the sabotage itself is stale and the test red):
//   api: unknown state becomes "ready"; edges to unknown functions kept; path without `?instance=`; graph body without `tests`;
//        a missing number becomes 0; site end dropped; languages not read; patch sent as set; graph clipped ignored; duplicate ids kept.
//   sync: polling while hidden; no graph while unavailable; graph on every poll; write before get; patch replaces instead of merging;
//        null does not delete in the view; reset deletes unknown keys; reason code shown raw; unavailable languages not listed.
//   map: tests not filtered; changed-only without callers; changed-only ignores `changed.ok`; "unused?" ignores exported; ignores
//        routes; ignores bridges; bundled count not summed; outside box always at the top folder; callback not dashed; arrows never at
//        rows; arrows between two outside boxes kept; search without the prefix rank; a file without language entered; focus takes the
//        outer function; glow without folders; a moved function glows; a vanished level stays.
//   layout: back edges rank (a cycle stalls the ranking); columns overlap; loose nodes unplaced; no barycentre sort.
//   gesture (spec Fassung 3, V1–V4): a box body drags the box; the middle button ignored; pointercancel not heard; a stuck gesture
//        pans on; pointer capture on the pressed element; a layout reload clears every drag; the dragged box snaps back; a kept pan
//        refitted; pan lost after the flow diagram.
//   implicit calls (spec 2026-12-16): api: the generated mark or an edge's reason dropped. map: a generated constructor counted as
//        unused; an implicit edge not dotted; a mixed bundle dotted; the entries view loses the dots; a construction without its
//        reason; reasons unordered; the field count off by one; a generated constructor's calls unordered. wiring: arrows not
//        dotted; a generated block solid; its lines counted; a row without the mark; the card without the reasons; the flow
//        without the reason; a generated constructor's flow parsed as code; the view hands no reasons.
//   entries (spec Fassung 3, N2–N8): api: entry targets unchecked; an entry of an unknown kind kept. map: roots open by default; no
//        bridge callers; changed-only ignored; called functions are roots; a function lights only what it calls; chains not
//        followed; one band for all; scheduled starts solid; changed-only walks forward only. wiring (after the review): a
//        foreign selection lights the chain; the switch drops the selection; unsaved nodes stacked at `false`; a NaN fit applied. layout: bands overlap; columns differ per band. wiring: entries with the changed-only cut;
//        entries read the files view's positions; write into it; reset clears it; a focus request stays in the entries view; the
//        canvas lights only direct arrows; ignores bands.
//   base: base choice stays local; base shown ignores the server; a ref with dots sent. api: base kind dropped; a dash ref passes.
//   header: band label scales with the map; no branch after the band name; rescan button does nothing; boxes move despite the
//        setting; moving off by default.
//   quiet (⌘-click): a quiet click lights the path; a quiet click is a plain one; Ctrl-click on the Mac.
//   settings (gear beside "Reset layout"): all connections despite the setting; marked connections hidden by the setting; marked
//        connections not red; marked connections paled; settings not kept; a marked box lights only its own lines; marked paths
//        without the setting.
//   marks: a right-click shows the browser menu; a mark without outline; a mark never lifted; marks not kept; marks shared by all
//        projects.
//   panel (spec Fassung 4): a click opens no panel; a row click opens no panel; a double-click keeps the pending panel; the panel
//        always wide; an empty-map click keeps the sheet; the sheet dims and blocks the map; Escape keeps the sheet; the edge unclamped; both on a narrow pane.
//   wiring: VIEWS without CODEMAP; no icon; no German-named view; code area under the map; stage without the map; title row over the map;
//        jump to every target; CodePane ignores the jump; command also outside the chat; command not registered; the hook does not ask
//        shouldAsk; the hook does not ask wantGraph; no flush on unmount; the hook writes without takePatch; the view keeps a vanished
//        level; the source error shown raw.
//
// Run:  node --test web/test/codemap.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const read = (...p) => fs.readFileSync(path.join(webDir, "src", ...p), "utf8");
const SRC = { api: read("lib", "api", "codemap.ts"), core: read("lib", "api", "core.ts"), map: read("lib", "codemap.ts"), lay: read("lib", "codemap-layout.ts"), sync: read("lib", "codemap-sync.ts") };

// ── (1) Sabotages: name -> { mod, old, fresh, catches } ──────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "api: unknown state becomes ready": { mod: "api", old: "state: state ?? \"unavailable\",", fresh: "state: state ?? \"ready\",", catches: "api" },
  "api: edges to unknown functions kept": { mod: "api", old: "    if (!from || !to || !ids.has(from) || !ids.has(to)) continue;\n    edges.push", fresh: "    if (!from || !to) continue;\n    edges.push", catches: "api" },
  "api: path without instance": { mod: "api", old: "withInstance(`${target.apiBase}/lsp/codemap/${action}`, target.instance)", fresh: "`${target.apiBase}/lsp/codemap/${action}`", catches: "api" },
  "api: graph body without tests": { mod: "api", old: "await post(target, \"graph\", { tests: body.tests })", fresh: "await post(target, \"graph\", {})", catches: "api" },
  "api: a missing number becomes 0": { mod: "api", old: "    done: num(o.done),", fresh: "    done: num(o.done) ?? 0,", catches: "api" },
  "map: tests not filtered": { mod: "map", old: "let files = f.tests ? g.files : g.files.filter((d) => !d.test);", fresh: "let files = g.files;", catches: "filters" },
  "map: changed-only without callers": { mod: "map", old: "      if (marked.has(e.to)) near.add(e.from);\n", fresh: "", catches: "filters" },
  "map: changed-only ignores changed.ok": { mod: "map", old: "g.changed.ok ? g.functions.filter((x) => keep.has(x.id)", fresh: "true ? g.functions.filter((x) => keep.has(x.id)", catches: "filters" },
  "map: unused ignores exported": { mod: "map", old: "!x.exported && !x.synthetic && x.kind !== \"route\" && x.kind", fresh: "!x.synthetic && x.kind !== \"route\" && x.kind", catches: "unused" },
  "map: unused ignores routes": { mod: "map", old: "!x.synthetic && x.kind !== \"route\" && x.kind", fresh: "!x.synthetic && x.kind", catches: "unused" },
  "map: unused counts a generated constructor": { mod: "map", old: "!x.exported && !x.synthetic && x.kind", fresh: "!x.exported && x.kind", catches: "implicitMap" },
  "map: implicit edge not dotted": { mod: "map", old: "e.kind === \"callback\" ? \"callback\" : \"call\", e.via !== null);\n  for (const b of g.bridges) link(", fresh: "e.kind === \"callback\" ? \"callback\" : \"call\", false);\n  for (const b of g.bridges) link(", catches: "implicitMap" },
  "map: a mixed bundle dotted": { mod: "map", old: "b.implicit = b.implicit && e.implicit;", fresh: "b.implicit = b.implicit || e.implicit;", catches: "implicitMap" },
  "map: the entries view loses the dots": { mod: "map", old: "if (nodes.has(to)) add(id, to, kind, implicit);", fresh: "if (nodes.has(to)) add(id, to, kind);", catches: "implicitMap" },
  "map: a construction without its reason": { mod: "map", old: "return e.via ?? (fns.get(e.to)?.synthetic ? \"constructed\" : null);", fresh: "return e.via;", catches: "implicitMap" },
  "map: reasons unordered": { mod: "map", old: "order.filter((r) => s.has(r))", fresh: "[...s]", catches: "implicitMap" },
  "map: the field count off by one": { mod: "map", old: "return inner.split(\",\").filter((x) => x.trim()).length;", fresh: "return inner.split(\",\").length;", catches: "implicitMap" },
  "map: a generated constructor's calls unordered": { mod: "map", old: ".sort((a, b) => rank(a.x.reason) - rank(b.x.reason) || a.i - b.i)", fresh: "", catches: "implicitMap" },
  "api: generated constructor not kept": { mod: "api", old: "    synthetic: x.synthetic === true,", fresh: "    synthetic: false,", catches: "implicitApi" },
  "api: edge reason not kept": { mod: "api", old: "via: oneOf(CODEMAP_VIAS, x.via), sites", fresh: "via: null, sites", catches: "implicitApi" },
  "map: unused ignores bridges": { mod: "map", old: "  for (const b of g.bridges) called.add(b.to);\n  // an entry's", fresh: "\n  // an entry's", catches: "unused" },
  "map: bundled count not summed": { mod: "map", old: "if (b) { b.count += e.count;", fresh: "if (b) { b.count = e.count;", catches: "level" },
  "map: outside box always at the top folder": { mod: "map", old: "const top = isUnder(f.file, base) ? base : commonFolder(base, f.file);", fresh: "const top = \"\";", catches: "level" },
  "map: callback not dashed": { mod: "map", old: "const dashed = k === \"callback\" || k === \"bridge\";", fresh: "const dashed = k === \"bridge\";", catches: "level" },
  "map: arrows never at rows": { mod: "map", old: "row: c === f.file && rowShown.has(id) ? id : null", fresh: "row: null", catches: "level" },
  "map: arrows between two outside boxes kept": { mod: "map", old: "    if (!inLevel(a0) && !inLevel(b0)) return;\n", fresh: "", catches: "level" },
  "map: search without the prefix rank": { mod: "map", old: "    if (n.startsWith(q)) return 1;\n", fresh: "", catches: "search" },
  "map: a file without language is entered": { mod: "map", old: "if (!d || d.language === null) return { level: parentOf(path), select: path };", fresh: "if (!d) return { level: parentOf(path), select: path };", catches: "search" },
  "map: focus takes the outer function": { mod: "map", old: "if (!best || f.end.line - f.start.line < best.end.line - best.start.line) best = f;", fresh: "if (!best) best = f;", catches: "focus" },
  "map: glow without folders": { mod: "map", old: "    for (const p of levelTrail(f.file)) if (p) out.add(p);\n", fresh: "", catches: "live" },
  "api: site end dropped": { mod: "api", old: "end: end && (end.line > start.line || (end.line === start.line && end.character >= start.character)) ? end :", fresh: "end: false ? end :", catches: "api" },
  "api: languages not read": { mod: "api", old: "  if (isObj(o.languages)) {", fresh: "  if (false) {", catches: "api" },
  "api: patch sent as set": { mod: "api", old: "await post<unknown>(target, \"layout\", { patch });", fresh: "await post<unknown>(target, \"layout\", { set: patch });", catches: "api" },
  "api: graph clipped ignored": { mod: "api", old: "spec: baseOf(ch.kind, ch.ref) }, clipped: clippedOf(o.clipped),", fresh: "spec: baseOf(ch.kind, ch.ref) }, clipped: false,", catches: "api" },
  "api: base kind dropped": { mod: "api", old: "spec: baseOf(ch.kind, ch.ref) }", fresh: "spec: { kind: \"auto\" } as CodemapBase }", catches: "api" },
  "api: a dash ref passes": { mod: "api", old: "export const CODEMAP_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;", fresh: "export const CODEMAP_REF_RE = /^.{1,200}$/;", catches: "api" },
  "api: branches dropped": { mod: "api", old: "branches: branchesOf(ch.branches), spec", fresh: "branches: {}, spec", catches: "api" },
  "api: duplicate ids kept": { mod: "api", old: "if (f && !ids.has(f.id)) { ids.add(f.id); functions.push(f); }", fresh: "if (f) { ids.add(f.id); functions.push(f); }", catches: "api" },
  "sync: polling while hidden": { mod: "sync", old: "return o.visible && (o.shown || !o.hasGraph);", fresh: "return o.visible;", catches: "sync" },
  "sync: no graph while unavailable": { mod: "sync", old: "  if (status.version === null) return false;", fresh: "  if (status.version === null || status.state === \"unavailable\") return false;", catches: "sync" },
  "sync: left crumbs vanish at once": { mod: "sync", old: "    out.splice(at, 0, { key: p.key, item: p.item, leaving: true });\n    at += 1;", fresh: "", catches: "sync" },
  "sync: left crumbs go to the end": { mod: "sync", old: "    out.splice(at, 0, { key: p.key, item: p.item, leaving: true });", fresh: "    out.push({ key: p.key, item: p.item, leaving: true });", catches: "sync" },
  "sync: left crumbs pile up at the start": { mod: "sync", old: "    at += 1;\n", fresh: "", catches: "sync" },
  "sync: whole graph every second while indexing": { mod: "sync", old: "  if (status.state === \"indexing\" && loaded && loaded.tests === tests && sinceGraphMs < INDEXING_GRAPH_MS) return false;\n", fresh: "", catches: "sync" },
  "sync: indexing holds back a Tests toggle": { mod: "sync", old: " && loaded.tests === tests && sinceGraphMs", fresh: " && sinceGraphMs", catches: "sync" },
  "sync: graph on every poll": { mod: "sync", old: "return !loaded || loaded.tests !== tests || loaded.version !== status.version;", fresh: "return true;", catches: "sync" },
  "sync: write before get": { mod: "sync", old: "  if (!s.loaded) return null;\n  const keys", fresh: "  const keys", catches: "sync" },
  "sync: patch replaces instead of merging": { mod: "sync", old: "pending: { ...s.pending, ...(p.positions ?? {}) }", fresh: "pending: { ...(p.positions ?? {}) }", catches: "sync" },
  "sync: null does not delete in the view": { mod: "sync", old: "for (const [k, v] of Object.entries(s.pending)) { if (v) positions[k] = v; else delete positions[k]; }", fresh: "for (const [k, v] of Object.entries(s.pending)) { if (v) positions[k] = v; }", catches: "sync" },
  "sync: reset deletes unknown keys": { mod: "sync", old: "if (k in shown || k in s.pending) positions[k] = null;", fresh: "positions[k] = null;", catches: "sync" },
  "sync: reason code shown raw": { mod: "sync", old: "reason && REASON_TEXT[reason] ? { key: REASON_TEXT[reason], tone }", fresh: "reason && false ? { key: REASON_TEXT[reason], tone }", catches: "sync" },
  "sync: unavailable languages not listed": { mod: "sync", old: "    if (l.state === \"ok\") continue;", fresh: "    continue;", catches: "sync" },
  "map: a moved function glows": { mod: "map", old: "if (o && o.lines === f.lines", fresh: "if (o && o.start.line === f.start.line && o.lines === f.lines", catches: "live" },
  "map: a vanished level stays": { mod: "map", old: "  for (const p of levelTrail(level).reverse()) if (levelKind(g, p)) return p;", fresh: "  return level;", catches: "level" },
  "api: entry targets unchecked": { mod: "api", old: "typeof t === \"string\" && ids.has(t)", fresh: "typeof t === \"string\"", catches: "entriesApi" },
  "api: entry of an unknown kind kept": { mod: "api", old: "if (!key || !kind || !label || !file || entryKeys.has(key)) continue;", fresh: "if (!key || !label || !file || entryKeys.has(key)) continue;", catches: "entriesApi" },
  "map: unused counts the module level": { mod: "map", old: " && x.kind !== \"module\" && !/^__", fresh: " && !/^__", catches: "fassung7" },
  "map: unused counts dunders": { mod: "map", old: "!/^__\\w+__$/.test(x.name) && ", fresh: "", catches: "fassung7" },
  "map: unused ignores entry targets": { mod: "map", old: "  for (const e of g.entries) for (const t of e.targets) called.add(t);\n", fresh: "\n", catches: "fassung7" },
  "entries: hooks and tools start solid": { mod: "map", old: "[\"scheduled\", \"hook\", \"tool\"]", fresh: "[\"scheduled\"]", catches: "fassung7" },
  "entries: new groups start closed": { mod: "map", old: "page: true, main: true, hook: true, tool: true, scheduled: true, roots: false }", fresh: "page: false, main: true, hook: false, tool: false, scheduled: true, roots: false }", catches: "entries" },
  "api: module kind dropped": { mod: "api", old: "\"route\", \"module\"] as const", fresh: "\"route\"] as const", catches: "fassung7Api" },
  "api: tool entries dropped": { mod: "api", old: "\"hook\", \"tool\", \"scheduled\"] as const", fresh: "\"hook\", \"scheduled\"] as const", catches: "fassung7Api" },
  "entries: roots open by default": { mod: "map", old: "scheduled: true, roots: false }", fresh: "scheduled: true, roots: true }", catches: "entries" },
  "entries: no bridge callers": { mod: "map", old: " for (const c of byTarget.get(t) ?? []) if (fns.has(c)) { fnNode(c); add(c, t, \"bridge\"); }", fresh: "", catches: "entries" },
  "entries: an HTTP entry stays a box of its own": { mod: "map", old: "if (sd.group === \"http\" && sd.targets.some((t) => fns.has(t))) {", fresh: "if (false) {", catches: "entries" },
  "endpoints: every entry kind labels its target": { mod: "map", old: "    if (e.kind !== \"http\") continue;\n", fresh: "", catches: "entries" },
  "endpoints: not in the entry marks": { mod: "map", old: "return { fns, files, endpoints: endpointsOf(g) };", fresh: "return { fns, files, endpoints: new Map<string, string[]>() };", catches: "entries" },
  "entries: changed-only ignored": { mod: "map", old: "    seeds = seeds.filter((sd) => sd.targets.some((id) => hits.has(id)));\n", fresh: "\n", catches: "entries" },
  "entries: called functions are roots": { mod: "map", old: "if (!called.has(f.id) && !started.has(f.id)) seeds.push", fresh: "if (!started.has(f.id)) seeds.push", catches: "entries" },
  "entries: a function lights only what it calls": { mod: "map", old: "    else walk(key, bwd, \"from\", ns, es);\n", fresh: "\n", catches: "entries" },
  "entries: chains not followed": { mod: "map", old: "for (const { to } of out.get(queue[i]) ?? []) if (!seen.has(to) && fns.has(to))", fresh: "for (const { to } of [] as { to: string }[]) if (!seen.has(to) && fns.has(to))", catches: "entries" },
  "entries: scheduled starts solid": { mod: "map", old: "INDIRECT_START.has(sd.group) ? \"callback\" : \"call\"", fresh: "\"call\"", catches: "entries" },
  "entries: changed-only walks forward only": { mod: "map", old: "    for (let i = 0; i < queue.length; i++) for (const p of back.get(queue[i]) ?? []) if (!hits.has(p)) { hits.add(p); queue.push(p); }\n", fresh: "\n", catches: "entries" },
  "entries: one band for all": { mod: "map", old: "export const bandOf = (file: string): string => (file.includes(\"/\") ? file.slice(0, file.indexOf(\"/\")) : \"\");", fresh: "export const bandOf = (file: string): string => \"\";", catches: "entries" },
  "layout: bands overlap": { mod: "lay", old: "    y += h + BAND_GAP;", fresh: "    y += BAND_GAP;", catches: "bands" },
  "layout: columns differ per band": { mod: "lay", old: "      placed[n.key] = { x: xs[c], y: y + BAND_HEAD + fill[c] };", fresh: "      placed[n.key] = { x: xs[c] + bands.length * 37, y: y + BAND_HEAD + fill[c] };", catches: "bands" },
  "layout: entry width capped": { mod: "lay", old: "w: Math.ceil(Math.max(190, label.length * 7.7 + 130, sub.length * 6.3 + 36))", fresh: "w: Math.min(320, Math.ceil(Math.max(190, label.length * 7.7 + 130, sub.length * 6.3 + 36)))", catches: "bands" },
  "layout: entry path ignored": { mod: "lay", old: "label.length * 7.7 + 130, sub.length * 6.3 + 36)", fresh: "label.length * 7.7 + 130)", catches: "bands" },
  "layout: band names without room": { mod: "lay", old: "  if (!labels.length) return 0;\n", fresh: "  return 0;\n", catches: "bands" },
  "layout: band room ignores the branch": { mod: "lay", old: "Math.max(l.label.length * 8.2, (l.branch?.length ?? 0) * 6.7)", fresh: "l.label.length * 8.2", catches: "bands" },
  "layout: full names still capped": { mod: "lay", old: "  if (fit && kind !== \"entry\") {", fresh: "  if (false) {", catches: "bands" },
  "layout: full names ignore the rows": { mod: "lay", old: "    return Math.ceil(Math.max(kind === \"file\" ? 220 : 190, head, rows));", fresh: "    return Math.ceil(Math.max(kind === \"file\" ? 220 : 190, head));", catches: "bands" },
  "layout: no room for a row's badge": { mod: "lay", old: "r.length * 7.2 + 38 + MARK_RESERVE", fresh: "r.length * 7.2 + 38", catches: "bands" },
  "layout: full names grow the file box": { mod: "lay", old: "    if (kind === \"file\") return { w, h: HEADER_H", fresh: "    if (kind === \"file\") return { w, h: 8 + HEADER_H", catches: "bands" },
  "viewport: snapped inward": { mod: "lay", old: "w: Math.ceil((r.x + r.w) / g) * g - x, h: Math.ceil((r.y + r.h) / g) * g - y };", fresh: "w: Math.floor((r.x + r.w) / g) * g - x, h: Math.floor((r.y + r.h) / g) * g - y };", catches: "viewport" },
  "viewport: margin not scaled": { mod: "lay", old: "  const m = margin / tf.k;", fresh: "  const m = margin;", catches: "viewport" },
  "viewport: pan ignored": { mod: "lay", old: "return { x: -tf.x / tf.k - m, y: -tf.y / tf.k - m,", fresh: "return { x: -m, y: -m,", catches: "viewport" },
  "viewport: a touching edge counts": { mod: "lay", old: "a.x < b.x + b.w && b.x < a.x + a.w", fresh: "a.x <= b.x + b.w && b.x <= a.x + a.w", catches: "viewport" },
  "viewport: only the left end": { mod: "lay", old: "({ x: Math.min(a.x, b.x) - pad, y: Math.min(a.y, b.y) - pad, w: Math.abs(b.x - a.x) + 2 * pad,", fresh: "({ x: Math.min(a.x, b.x) - pad, y: Math.min(a.y, b.y) - pad, w: 2 * pad,", catches: "viewport" },
  "route box: only the ends": { mod: "lay", old: "const ys = [a.y, b.y, ...r.lanes.map((l) => l.y)];", fresh: "const ys = [a.y, b.y];", catches: "route" },
  "route: free lanes ignore a tall box": { mod: "lay", old: "      reach = Math.max(reach, c.boxes[i].y1);\n", fresh: "      reach = c.boxes[i].y1;\n", catches: "route" },
  "route: never": { mod: "lay", old: "return blockedAt(c, Math.min(y0, y1), Math.max(y0, y1)); })) return null;", fresh: "return false; })) return null;", catches: "route" },
  "route: always": { mod: "lay", old: "return blockedAt(c, Math.min(y0, y1), Math.max(y0, y1)); })) return null;", fresh: "return true; })) return null;", catches: "route" },
  "route: a lane into a box": { mod: "lay", old: "    if (!blockedAt(c, wish, wish)) return { x0: c.x0, x1: c.x1, y: wish };", fresh: "    return { x0: c.x0, x1: c.x1, y: wish };", catches: "route" },
  "route: always over the top": { mod: "lay", old: "const y = c.free.reduce((best, f) => (Math.abs(f - wish) < Math.abs(best - wish) ? f : best), c.free[0] ?? wish);", fresh: "const y = c.free[0] ?? wish;", catches: "route" },
  "route: columns never merge": { mod: "lay", old: "if (last && r.x < last.x1) {", fresh: "if (false) {", catches: "route" },
  "route: through the next column": { mod: "lay", old: "  if (!between.length) return null;\n", fresh: "  if (!between.length) return { d: \"\", mid: a, lanes: [] };\n", catches: "route" },
  "hover: other ends fade": { mod: "map", old: "for (const a of [e.from, e.to]) { nodes.add(a.node); if (a.row) nodes.add(a.row); }", fresh: "for (const a of [e.from, e.to]) { if (a.row) nodes.add(a.row); }", catches: "hover" },
  "hover: rows fade": { mod: "map", old: "for (const a of [e.from, e.to]) { nodes.add(a.node); if (a.row) nodes.add(a.row); }", fresh: "for (const a of [e.from, e.to]) { nodes.add(a.node); }", catches: "hover" },
  "minimap: shape stretched": { mod: "lay", old: "const k = Math.min((maxW - 2 * pad) / Math.max(1, bounds.w), (maxH - 2 * pad) / Math.max(1, bounds.h));", fresh: "const k = (maxW - 2 * pad) / Math.max(1, bounds.w);", catches: "minimap" },
  "minimap: map offset ignored": { mod: "lay", old: "return { k, x: pad - bounds.x * k, y: pad - bounds.y * k, w, h };", fresh: "return { k, x: pad, y: pad, w, h };", catches: "minimap" },
  "minimap: bounds miss a box": { mod: "lay", old: "y1 = Math.max(y1, r.y + r.h); }", fresh: "y1 = Math.max(y1, r.y); }", catches: "minimap" },
  "minimap: click lands off centre": { mod: "lay", old: "({ k, x: w / 2 - p.x * k, y: h / 2 - p.y * k })", fresh: "({ k, x: -p.x * k, y: -p.y * k })", catches: "minimap" },
  "zoom: the point under the pointer moves": { mod: "lay", old: "({ k, x: px - ((px - tf.x) * k) / tf.k, y: py - ((py - tf.y) * k) / tf.k })", fresh: "({ k, x: tf.x, y: tf.y })", catches: "minimap" },
  "step: up comes in like down": { mod: "map", old: "  if (isUnder(prev, next)) return \"out\";\n", fresh: "", catches: "step" },
  "step: everything goes in": { mod: "map", old: "  if (isUnder(next, prev)) return \"in\";\n", fresh: "  if (next.startsWith(prev)) return \"in\";\n", catches: "step" },
  "hot: no floor": { mod: "map", old: "const bar = called.length < HOT_SAMPLE ? HOT_MIN : Math.max(HOT_MIN, called[Math.floor(called.length * 0.95)]);", fresh: "const bar = called.length < HOT_SAMPLE ? 1 : Math.max(1, called[Math.floor(called.length * 0.95)]);", catches: "meaning" },
  "hot: bar not the project's": { mod: "map", old: "const bar = called.length < HOT_SAMPLE ? HOT_MIN : Math.max(HOT_MIN, called[Math.floor(called.length * 0.95)]);", fresh: "const bar = HOT_MIN;", catches: "meaning" },
  "hot: a small project's top is the bar": { mod: "map", old: "const bar = called.length < HOT_SAMPLE ? HOT_MIN : Math.max(", fresh: "const bar = false ? HOT_MIN : Math.max(", catches: "meaning" },
  "hot: one level only": { mod: "map", old: "d.callers >= 2 * bar ? 2 : 1", fresh: "1", catches: "meaning" },
  "entry marks: routes forgotten": { mod: "map", old: "  for (const f of g.functions) if (f.kind === \"route\") { fns.add(f.id); files.add(f.file); }\n", fresh: "", catches: "meaning" },
  "entry marks: entry targets forgotten": { mod: "map", old: "for (const e of g.entries) { files.add(e.file); for (const t of e.targets) fns.add(t); }", fresh: "for (const e of g.entries) { files.add(e.file); }", catches: "meaning" },
  "unused list unsorted": { mod: "map", old: "[...per].sort(([a], [b]) => a.localeCompare(b)).map(([file, fs])", fresh: "[...per].map(([file, fs])", catches: "lists" },
  "list focus on the folder": { mod: "map", old: "return f ? fileFocus(g, f.file, id) : null;", fresh: "return f ? { level: parentOf(f.file), select: id } : null;", catches: "lists" },
  "impact without bridges": { mod: "map", old: "  for (const b of g.bridges) add(b.to, b.from, \"bridge\");\n", fresh: "", catches: "impact" },
  "impact without callbacks": { mod: "map", old: "if (e.from !== e.to) add(e.to, e.from, e.kind === \"callback\" ? \"callback\" : \"call\");", fresh: "if (e.from !== e.to && e.kind !== \"callback\") add(e.to, e.from, \"call\");", catches: "impact" },
  "impact stops at the direct callers": { mod: "map", old: "      queue.push(from);\n    }", fresh: "    }", catches: "impact" },
  "impact counts the target": { mod: "map", old: "functions: depth.size - seeds.length,", fresh: "functions: depth.size,", catches: "impact" },
  "impact chain upside down": { mod: "map", old: "out.push(x); return out; };", fresh: "out.push(x); return out.reverse(); };", catches: "impact" },
  "impact without roots": { mod: "map", old: "    else if (d > 0 && !called.has(id)) entries.push(", fresh: "    else if (false) entries.push(", catches: "impact" },
  "impact without routes": { mod: "map", old: "    if (f.kind === \"route\") entries.push(", fresh: "    if (false) entries.push(", catches: "impact" },
  "impact lights every arrow between lit boxes": { mod: "map", old: "  if (view.anchors) {", fresh: "  if (false) {", catches: "impact" },
  "impact lights no bundle": { mod: "map", old: "      edges.add(bundleKey(a, b));\n", fresh: "", catches: "impact" },
  "impact boxes stay dark": { mod: "map", old: "n.kind !== \"external\" && [...imp.touched].some((f) => isUnder(f, n.path))", fresh: "false", catches: "impact" },
  "agent marks every function of the file": { mod: "map", old: "known.get(path)!.functions.filter((id) => byId.get(id)?.change)", fresh: "known.get(path)!.functions.filter(Boolean)", catches: "agentMarks" },
  "agent marks trust invalid marks": { mod: "map", old: "const marked = g.changed.ok ? known", fresh: "const marked = true ? known", catches: "agentMarks" },
  "agent marks keep unknown files": { mod: "map", old: "if (!known.has(w.path)) continue; let s", fresh: "if (!w.path) continue; let s", catches: "agentMarks" },
  "agent places unsorted": { mod: "map", old: "const places = [...s].sort((a, b) => a - b);", fresh: "const places = [...s];", catches: "agentMarks" },
  "layout: back edges rank": { mod: "lay", old: "      if (s === 1) continue; // back edge\n", fresh: "      if (s === 1) { forward.get(top.k)!.push(next); continue; }\n", catches: "layout" },
  "layout: columns overlap": { mod: "lay", old: "    x += w + gapX;", fresh: "    x += gapX;", catches: "layout" },
  "hover card never flips": { mod: "lay", old: "  if (roomRight < 320 && roomLeft > roomRight) return", fresh: "  if (false) return", catches: "bands" },
  "hover card ignores the room": { mod: "lay", old: "maxWidth: Math.min(CARD_MAX, Math.max(roomRight, 160))", fresh: "maxWidth: CARD_MAX", catches: "bands" },
  "layout: loose nodes unplaced": { mod: "lay", old: "  if (loose.length) {", fresh: "  if (false) {", catches: "layout" },
  "layout: no barycentre sort": { mod: "lay", old: "      col.sort((a, b) => bary.get(a)! - bary.get(b)! || index.get(a)! - index.get(b)!);\n", fresh: "", catches: "layout" },
};

// Compile the real sources and one copy per sabotage in ONE tsc run. Layout: api/ next to core (its only import), the map next to api/
// (its type import), the layout alone.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
const FILE = { api: "api/codemap.ts", map: "codemap.ts", lay: "codemap-layout.ts", sync: "codemap-sync.ts" };
fs.writeFileSync(path.join(src, "api", "core.ts"), SRC.core);
for (const [k, f] of Object.entries(FILE)) fs.writeFileSync(path.join(src, f), SRC[k]);
const copies = Object.entries(SABOTAGES).map(([name, s], i) => {
  const file = s.mod === "api" ? `api/sabotage-${i}.ts` : `sabotage-${i}.ts`;
  fs.writeFileSync(path.join(src, file), SRC[s.mod].replace(s.old, s.fresh));
  return { name, ...s, file, places: SRC[s.mod].split(s.old).length - 1 };
});
const all = [path.join(src, "api", "core.ts"), ...Object.values(FILE).map((f) => path.join(src, f)), ...copies.map((c) => path.join(src, c.file))];
try {
  execFileSync(process.execPath, [tsc, ...all, "--outDir", out, "--rootDir", src, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
} catch (e) {
  const text = `${String(e.stdout || "")}${String(e.stderr || "")}`;
  const realError = text.split("\n").filter((z) => /error TS\d+/.test(z) && !/sabotage-\d+\.ts\(/.test(z));
  if (realError.length || !fs.existsSync(path.join(out, "codemap.js"))) throw new Error(`tsc: ${text}`.slice(0, 4000));
}
const load = (file) => import(pathToFileURL(path.join(out, file.replace(/\.ts$/, ".js"))).href);
const REAL = { api: await load(FILE.api), map: await load(FILE.map), lay: await load(FILE.lay), sync: await load(FILE.sync) };
const sabotaged = await Promise.all(copies.map(async (c) => ({ ...c, module: await load(c.file) })));
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

// ── Fixture ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const F = (file, name, line, o = {}) => ({
  id: `${file}#${name}${o.n ? `~${o.n}` : ""}`, file, name, kind: o.kind ?? "function", exported: Boolean(o.exported),
  start: { line, character: 0 }, end: { line: line + (o.len ?? 5), character: 1 }, selection: { line, character: 9 }, lines: (o.len ?? 5) + 1,
  ...(o.change ? { change: o.change } : {}), ...(o.detail ? { detail: o.detail } : {}),
});
const FN = {
  a1: F("src/a.ts", "a1", 0, { exported: true, detail: "(x: number): void" }), a2: F("src/a.ts", "a2", 10), lonely: F("src/a.ts", "lonely", 20),
  b1: F("src/b.ts", "b1", 0, { exported: true, change: "changed" }), served: F("src/b.ts", "served", 10), route: F("src/b.ts", "getItems", 20, { kind: "route" }),
  c1: F("src/sub/c.ts", "c1", 0), d1: F("lib/d.py", "d1", 0), t1: F("test/a.test.ts", "t1", 0),
};
const id = (k) => FN[k].id;
const RAW = {
  version: 7, root: "/w/p",
  files: [
    { path: "src/a.ts", language: "typescript", test: false, functions: [id("a1"), id("a2"), id("lonely")] },
    { path: "src/b.ts", language: "typescript", test: false, functions: [id("b1"), id("served"), id("route")] },
    { path: "src/sub/c.ts", language: "typescript", test: false, functions: [id("c1")] },
    { path: "lib/d.py", language: "python", test: false, functions: [id("d1")] },
    { path: "README.md", language: null, test: false, functions: [] },
    { path: "test/a.test.ts", language: "typescript", test: true, functions: [id("t1")] },
  ],
  functions: Object.values(FN),
  edges: [
    { from: id("a1"), to: id("a2"), kind: "call", sites: [{ line: 2, character: 4 }] },
    { from: id("a1"), to: id("b1"), kind: "call", sites: [{ line: 3, character: 4 }] },
    { from: id("a1"), to: id("c1"), kind: "call", sites: [] },
    { from: id("a2"), to: id("c1"), kind: "callback", sites: [] },
    { from: id("b1"), to: id("d1"), kind: "call", sites: [] },
    { from: id("t1"), to: id("a1"), kind: "call", sites: [] },
  ],
  external: [{ from: id("c1"), name: "readFile", where: "node:fs", sites: [{ line: 1, character: 2 }] }],
  bridges: [{ from: id("a2"), to: id("served"), method: "GET", path: "/api/served" }],
  changed: { base: "abc1234", ok: true },
};
const G = (patch = {}) => ({ ...REAL.api.normCodemapGraph(RAW), ...patch });
const OFF = { tests: false, external: false, changedOnly: false };
const T = { apiBase: "/api/projects/p1", instance: null };
const keysOf = (v) => v.nodes.map((n) => n.key);
const edge = (v, from, to, kind) => v.edges.find((e) => (e.from.row ?? e.from.node) === from && (e.to.row ?? e.to.node) === to && (!kind || e.kind === kind));

// ── Checks (each throws on a broken module) ───────────────────────────────────────────────────────────────────────────────────────
const CHECKS = {
  async api({ api }) {
    assert.deepEqual([...api.CODEMAP_ACTIONS], ["status", "graph", "layout", "rescan", "base"]);
    assert.deepEqual([...api.CODEMAP_STATES], ["idle", "indexing", "paused", "ready", "unavailable"], "the states of the spec");
    assert.equal(api.CODEMAP_POLL_MS, 3000, "the floor between two status questions");
    for (const a of ["status", "graph", "layout"]) assert.equal(api.codemapPath(T, a), `/api/projects/p1/lsp/codemap/${a}`, `path of ${a} as in the spec`);
    assert.equal(api.codemapPath({ apiBase: "/api/projects/p1", instance: "p1/copy-a" }, "graph"), "/api/projects/p1/lsp/codemap/graph?instance=p1%2Fcopy-a", "a copy goes as ?instance=");
    const calls = [];
    api.setCodemapTransport(async (url, opts) => {
      calls.push({ url, method: opts?.method ?? "GET", body: opts?.body ?? null });
      if (url.includes("/files/read")) return { content: "x" };
      if (url.endsWith("/graph")) return RAW;
      if (url.endsWith("/layout")) return opts.body.includes("patch") ? { clipped: true } : { positions: { "src/a.ts": { x: 1, y: 2 }, bad: { x: "no" } }, last: "src" };
      return { state: "indexing", done: 3, total: 9, version: 4, languages: { python: { state: "unavailable", reason: "missing" }, ts: { state: "ok" } }, clipped: true };
    });
    try {
      assert.deepEqual(await api.codemapStatus(T), {
        state: "indexing", done: 3, total: 9, version: 4, reason: null, clipped: true,
        languages: { python: { state: "unavailable", reason: "missing" }, ts: { state: "ok", reason: null } },
      }, "status with languages and clipped");
      const g = await api.codemapGraph(T, { tests: true });
      assert.deepEqual(await api.codemapLayoutGet(T), { positions: { "src/a.ts": { x: 1, y: 2 } }, last: "src", clipped: false });
      assert.deepEqual(await api.codemapLayoutPatch(T, { positions: { a: { x: 1, y: 2 }, b: null }, last: "src" }), { clipped: true }, "a patch answers clipped");
      assert.equal(typeof api.codemapLayoutSet, "undefined", "the web never writes a full set");
      assert.equal(await api.codemapSource(T, "src/a.ts"), "x");
      assert.deepEqual(calls.map((c) => [c.url, c.method, c.body]), [
        ["/api/projects/p1/lsp/codemap/status", "POST", "{}"],
        ["/api/projects/p1/lsp/codemap/graph", "POST", "{\"tests\":true}"],
        ["/api/projects/p1/lsp/codemap/layout", "POST", "{\"get\":true}"],
        ["/api/projects/p1/lsp/codemap/layout", "POST", "{\"patch\":{\"positions\":{\"a\":{\"x\":1,\"y\":2},\"b\":null},\"last\":\"src\"}}"],
        ["/api/projects/p1/files/read?path=src%2Fa.ts", "GET", null],
      ], "paths and bodies of the contract");
      assert.equal(g.functions.length, Object.keys(FN).length);
    } finally { api.setCodemapTransport(null); }
    assert.deepEqual(api.normCodemapStatus({ state: "exploded" }), { state: "unavailable", done: null, total: null, version: null, reason: "exploded", languages: {}, clipped: false }, "an unknown state is unavailable, with the server's word");
    assert.deepEqual(api.normCodemapLayout({ positions: { a: { x: 1, y: 2 }, b: { x: "1", y: 2 } }, last: 3, clipped: { positions: 2 } }), { positions: { a: { x: 1, y: 2 } }, last: null, clipped: true });
    const sg = api.normCodemapGraph({
      functions: [F("s.ts", "f", 0), F("s.ts", "f", 9, { n: 2 }), F("s.ts", "f", 0)], clipped: true,
      edges: [{ from: "s.ts#f", to: "s.ts#f~2", kind: "call", sites: [{ line: 1, character: 2, end: { line: 1, character: 17 } }, { line: 3, character: 4 }, { line: 5, character: 6, end: { line: 4, character: 0 } }] }],
    });
    assert.deepEqual(sg.functions.map((f) => f.id), ["s.ts#f", "s.ts#f~2"], "ids without a line, ~2 for the second, a duplicate id drops");
    assert.deepEqual(sg.edges[0].sites, [
      { line: 1, character: 2, end: { line: 1, character: 17 } }, { line: 3, character: 4, end: { line: 3, character: 4 } }, { line: 5, character: 6, end: { line: 5, character: 6 } },
    ], "a site keeps its end; missing or backwards: the start");
    assert.equal(sg.clipped, true, "the graph says it is capped");
    const g = api.normCodemapGraph({
      functions: [FN.a1, { ...FN.a2, id: "" }, F("src/z.ts", "z", 3)],
      edges: [{ from: id("a1"), to: "nowhere", kind: "call" }, { from: id("a1"), to: F("src/z.ts", "z", 3).id, kind: "weird" }],
      files: [{ path: "src/a.ts", language: "cobol", functions: [id("a1"), "ghost"] }],
    });
    assert.deepEqual(g.functions.map((f) => f.name), ["a1", "z"], "a function without id drops");
    assert.deepEqual(g.edges.map((e) => [e.to, e.kind]), [[F("src/z.ts", "z", 3).id, "call"]], "an edge to an unknown function drops, an unknown kind is a call");
    assert.deepEqual(g.files.map((f) => [f.path, f.language, f.functions.length]), [["src/a.ts", null, 1], ["src/z.ts", null, 1]], "unknown language null, unknown ids out, a missing file derived");
    assert.deepEqual([g.version, g.changed, g.clipped], [null, { base: null, ok: false, branches: {}, spec: { kind: "auto" } }, false], "no version is null, no change marks is ok:false");
    assert.deepEqual(api.normCodemapGraph({ changed: { base: "main", ok: true, branches: { "": "feature", web: "wt", bad: 7, empty: "" } } }).changed.branches, { "": "feature", web: "wt" }, "only named branches");
    const spec = (ch) => api.normCodemapGraph({ changed: ch }).changed.spec;
    assert.deepEqual([spec({ kind: "head" }), spec({ kind: "ref", ref: "develop" }), spec({ kind: "ref", ref: "-p" }), spec({ kind: "ref" }), spec({ kind: "x" })],
      [{ kind: "head" }, { kind: "ref", ref: "develop" }, { kind: "auto" }, { kind: "auto" }, { kind: "auto" }], "the base in force; a bad one is auto");
  },
  level({ map }) {
    const g = map.filterGraph(G(), OFF);
    const root = map.levelView(g, "");
    assert.deepEqual(keysOf(root), ["lib", "src", "README.md"], "root: folders, then files (tests hidden)");
    assert.equal(root.nodes.find((n) => n.key === "README.md").enterable, false, "another language: grey, not enterable");
    assert.deepEqual(root.bundled.map((e) => [e.from.node, e.to.node, e.count]), [["src", "lib", 1]], "between top folders: one bundle");
    const v = map.levelView(g, "src");
    assert.deepEqual(keysOf(v), ["src/sub", "src/a.ts", "src/b.ts", "out:lib"], "folder level: children and the outside box");
    const a = v.nodes.find((n) => n.key === "src/a.ts");
    assert.deepEqual(a.rows, [id("a1"), id("a2"), id("lonely")], "a file box carries its functions in line order");
    assert.ok(edge(v, id("a1"), id("a2"), "call"), "row to row inside one box");
    assert.ok(edge(v, id("a1"), id("b1"), "call"), "row to row across boxes");
    assert.ok(edge(v, id("a1"), "src/sub", "call"), "into a folder box: to its edge");
    const cb = edge(v, id("a2"), "src/sub", "callback");
    assert.ok(cb && cb.dashed, "a callback is dashed");
    const br = edge(v, id("a2"), id("served"), "bridge");
    assert.ok(br && br.dashed, "an HTTP bridge is dashed");
    assert.ok(edge(v, id("b1"), "out:lib", "call"), "out of the level: to the outside box");
    const bundle = (from, to) => v.bundled.find((e) => e.from.node === from && e.to.node === to);
    assert.deepEqual([bundle("src/a.ts", "src/sub").count, bundle("src/a.ts", "src/b.ts").count, bundle("src/a.ts", "src/b.ts").dashed], [2, 2, false], "bundles count their arrows; mixed is solid");
    assert.equal(v.bundled.some((e) => e.from.node === e.to.node), false, "no bundle inside one box");
    const f = map.levelView(g, "src/a.ts");
    assert.deepEqual(keysOf(f), [id("a1"), id("a2"), id("lonely"), "out:src/b.ts", "out:src/sub"], "file level: function blocks, outside boxes via the deepest common folder");
    assert.ok(edge(f, id("a1"), id("a2")), "block to block");
    assert.ok(edge(f, id("a1"), "out:src/b.ts"), "to the sibling file");
    assert.deepEqual(keysOf(map.levelView(g, "src/sub")), ["src/sub/c.ts", "out:src/a.ts"], "an arrow between two outside places draws nothing");
    const ext = map.levelView(map.filterGraph(G(), { ...OFF, external: true }), "src");
    assert.ok(ext.nodes.some((n) => n.key === "ext:node:fs" && !n.enterable), "external code: a grey end block");
    assert.equal(map.levelView(g, "gone/away").level, "", "an unknown level shows the root");
    assert.deepEqual([map.existingLevel(g, "src/sub/gone.ts"), map.existingLevel(g, "src/a.ts"), map.existingLevel(g, "nowhere/x")], ["src/sub", "src/a.ts", ""], "a vanished level: the nearest ancestor that still exists");
    const onlyChanged = map.filterGraph(G(), { ...OFF, changedOnly: true });
    assert.equal(map.existingLevel(onlyChanged, "src/sub/c.ts"), "src", "\"Changed only\" hiding the level: up to what still shows");
    assert.deepEqual([...map.touching(v.edges, id("a2"))].length, 3, "the selection's arrows: in and out");
    assert.deepEqual(map.levelTrail("src/sub/c.ts"), ["", "src", "src/sub", "src/sub/c.ts"]);
  },
  filters({ map }) {
    const g = G();
    const off = map.filterGraph(g, OFF);
    assert.equal(off.functions.some((f) => f.file.startsWith("test/")), false, "without Tests no test functions");
    assert.equal(off.edges.some((e) => e.from === id("t1")), false, "and no edges from them");
    assert.equal(map.filterGraph(g, { ...OFF, tests: true }).functions.length, Object.keys(FN).length, "with Tests everything");
    assert.deepEqual(off.external, [], "without External code no external calls");
    const ch = map.filterGraph(g, { ...OFF, changedOnly: true });
    assert.deepEqual(ch.functions.map((f) => f.name).sort(), ["a1", "b1", "d1"], "changed only: the marked one and its direct callers and callees");
    assert.deepEqual(ch.files.map((f) => f.path).sort(), ["lib/d.py", "src/a.ts", "src/b.ts"], "only files that still carry one");
    assert.equal(ch.edges.length, 2);
    const blind = map.filterGraph(G({ changed: { base: null, ok: false } }), { ...OFF, changedOnly: true });
    assert.equal(blind.functions.length, 0, "without valid marks: nothing, not everything");
  },
  unused({ map }) {
    const u = map.unusedSet(map.filterGraph(G(), OFF));
    assert.deepEqual([...u], [id("lonely")], "only the internal function without a caller (exported, route and bridged ones never)");
  },
  search({ map }) {
    const g = map.filterGraph(G(), OFF);
    const [c] = map.searchMap(g, "c1");
    assert.deepEqual([c.kind, c.focus], ["function", { level: "src/sub/c.ts", select: id("c1") }], "a function: its file is entered, the block selected");
    assert.deepEqual(map.searchMap(g, "b.ts")[0].focus, { level: "src", select: "src/b.ts" }, "a file: selected in its folder");
    assert.deepEqual(map.searchMap(g, "readme")[0].focus, { level: "", select: "README.md" }, "a file without language is selected, not entered");
    const k = REAL.api.normCodemapGraph({ files: [{ path: "x.ts", language: "typescript", functions: [] }], functions: [F("x.ts", "reload", 1), F("x.ts", "loadAll", 9), F("x.ts", "load", 20)] });
    assert.deepEqual(map.searchMap(k, "load").map((h) => h.label), ["load", "loadAll", "reload"], "exact, prefix, contains");
    assert.deepEqual(map.searchMap(g, "  "), [], "an empty query finds nothing");
    assert.deepEqual(map.openFileFocus(g, "src/a.ts"), { level: "src/a.ts", select: null }, "go to open file: entered");
    assert.equal(map.openFileFocus(g, "nope.ts"), null);
    assert.deepEqual(map.openFileFocus(g, "README.md"), { level: "", select: "README.md" }, "go to open file without language: selected in its folder");
  },
  focus({ map }) {
    const g = REAL.api.normCodemapGraph({
      files: [{ path: "src/n.ts", language: "typescript", functions: [] }],
      functions: [F("src/n.ts", "outer", 0, { len: 20 }), F("src/n.ts", "inner", 5, { len: 3 })],
    });
    assert.deepEqual(map.focusAt(g, "src/n.ts", 6), { level: "src/n.ts", select: F("src/n.ts", "inner", 5).id }, "the innermost function at the line");
    assert.deepEqual(map.focusAt(g, "src/n.ts", 12), { level: "src/n.ts", select: F("src/n.ts", "outer", 0).id });
    assert.deepEqual(map.focusAt(g, "src/n.ts", 40), { level: "src/n.ts", select: null }, "outside every function: the file");
    assert.equal(map.focusAt(g, "src/other.ts", 1), null, "an unknown file: no focus");
  },
  live({ map }) {
    const old = G();
    assert.equal(map.changedKeys(null, old).size, 0, "the first graph glows nothing");
    assert.equal(map.changedKeys(old, G()).size, 0, "the same graph glows nothing");
    const fresh = REAL.api.normCodemapGraph({ ...RAW, functions: Object.values(FN).map((f) => (f.name === "c1" ? { ...f, end: { line: 9, character: 1 }, lines: 10 } : f)) });
    assert.deepEqual([...map.changedKeys(old, fresh)].sort(), [id("c1"), "src", "src/sub", "src/sub/c.ts"].sort(), "the function, its file and every folder above");
    const moved = REAL.api.normCodemapGraph({ ...RAW, functions: Object.values(FN).map((f) => (f.name === "c1" ? { ...f, start: { line: 3, character: 0 }, end: { line: 8, character: 1 }, selection: { line: 3, character: 9 } } : f)) });
    assert.equal(map.changedKeys(old, moved).size, 0, "lines inserted above: same id, same size, no glow");
  },
  layout({ lay }) {
    const N = (key, w = 100, h = 40) => ({ key, w, h });
    const nodes = [N("a"), N("b", 160), N("c"), N("loose")];
    const p = lay.layered(nodes, [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }, { from: "a", to: "c" }]);
    for (const k of ["a", "b", "c", "loose"]) assert.ok(p[k], `${k} is placed`);
    assert.ok(p.a.x < p.b.x && p.b.x < p.c.x, "callers left of callees, the cycle's back edge does not rank");
    assert.ok(p.b.x >= p.a.x + 100 && p.c.x >= p.b.x + 160, "columns do not overlap");
    assert.ok(p.loose.y >= Math.max(p.a.y, p.b.y, p.c.y) + 40, "a node without edges goes below");
    const q = lay.layered([N("a"), N("b"), N("d"), N("c")], [{ from: "a", to: "c" }, { from: "b", to: "d" }]);
    assert.ok(q.c.y < q.d.y, "the barycentre sweep removes the crossing");
    assert.deepEqual(lay.anchorPoint({ x: 10, y: 20 }, { w: 200, h: 100 }, 2, "out"), { x: 210, y: 20 + lay.HEADER_H + 2 * lay.ROW_H + lay.ROW_H / 2 }, "a row's anchor sits at its middle");
    assert.deepEqual(lay.anchorPoint({ x: 10, y: 20 }, { w: 200, h: 100 }, null, "in"), { x: 10, y: 70 });
  },
};
CHECKS.sync = ({ sync, api }) => {
  assert.deepEqual([
    sync.shouldAsk({ visible: true, shown: true, hasGraph: true }), sync.shouldAsk({ visible: true, shown: false, hasGraph: true }),
    sync.shouldAsk({ visible: true, shown: false, hasGraph: false }), sync.shouldAsk({ visible: false, shown: true, hasGraph: false }),
  ], [true, false, true, false], "ask only while visible and on screen (one first question without a graph)");
  const st = (o) => api.normCodemapStatus({ state: "ready", version: 3, ...o });
  assert.equal(sync.wantGraph(null, st({ version: null }), false), false, "no version, no graph");
  assert.equal(sync.wantGraph(null, st({ state: "unavailable", reason: "missing" }), false), true, "a version while unavailable: fetch it");
  assert.equal(sync.wantGraph({ version: 3, tests: false }, st({}), false), false, "the same version: no fetch");
  assert.equal(sync.wantGraph({ version: 3, tests: false }, st({ version: 4 }), false), true, "a new version: fetch");
  assert.equal(sync.wantGraph({ version: 3, tests: false }, st({}), true), true, "another Tests toggle: fetch");
  assert.equal(sync.wantGraph({ version: 3, tests: false }, st({ state: "indexing", version: 4 }), false, 1000), false, "indexing: a graph a second ago, the next waits");
  assert.equal(sync.wantGraph({ version: 3, tests: false }, st({ state: "indexing", version: 4 }), false, sync.INDEXING_GRAPH_MS), true, "indexing: after the gap, fetch");
  assert.equal(sync.wantGraph({ version: 3, tests: false }, st({ version: 4 }), false, 10), true, "indexing over: fetch at once");
  assert.equal(sync.wantGraph({ version: 3, tests: false }, st({ state: "indexing", version: 4 }), true, 10), true, "a Tests toggle while indexing: fetch at once");
  assert.equal(sync.wantGraph(null, st({ state: "indexing", version: 1 }), false, 10), true, "the first graph while indexing: fetch");
  // Layout: local until the get, then merged patches.
  let s = sync.layoutPatch(sync.LAYOUT_EMPTY, { positions: { "src/a.ts": { x: 5, y: 5 } } });
  assert.equal(sync.takePatch(s), null, "nothing leaves before a successful get");
  s = sync.layoutFailed(s, "boom");
  assert.deepEqual([s.error, sync.takePatch(s), sync.layoutView(s).positions], ["boom", null, { "src/a.ts": { x: 5, y: 5 } }], "a failed get: the drag stays local, nothing is written");
  s = sync.layoutLoaded(s, { positions: { "src/b.ts": { x: 1, y: 1 }, "src/sub": { x: 2, y: 2 } }, last: "src", clipped: false });
  s = sync.layoutPatch(s, { positions: { "src/b.ts": null }, last: "src/sub" });
  assert.deepEqual(sync.layoutView(s), { positions: { "src/sub": { x: 2, y: 2 }, "src/a.ts": { x: 5, y: 5 } }, last: "src/sub" }, "the view: base with pending on top, null deletes");
  const t1 = sync.takePatch(s);
  assert.deepEqual(t1.patch, { positions: { "src/a.ts": { x: 5, y: 5 }, "src/b.ts": null }, last: "src/sub" }, "ONE merged patch, the drag from before the get included");
  assert.equal(sync.takePatch(t1.next), null, "afterwards nothing pending");
  assert.deepEqual(sync.resetPatch(t1.next, ["src/a.ts", "src/never"]), { positions: { "src/a.ts": null } }, "reset deletes only stored keys");
  // Crumbs that morph: shared ones keep their place, the left ones stay where they stood (marked leaving), new ones in order.
  const cr = (keys) => keys.map((key) => ({ key, item: key }));
  const view = (cs) => cs.map((c) => (c.leaving ? `-${c.key}` : c.key));
  const shown = sync.withLeaving(cr(["src", "a.ts", "f"]).map((c) => ({ ...c, leaving: false })), cr(["src", "b.ts", "g"]));
  assert.deepEqual(view(shown), ["src", "-a.ts", "-f", "b.ts", "g"], "another file: the folder stands, the old file and function shrink where they stood, the new grow after them");
  assert.deepEqual(view(sync.withLeaving(shown.filter((c) => !c.leaving), cr(["src", "b.ts", "g", "h"]))), ["src", "b.ts", "g", "h"], "one level deeper: only the new crumb comes");
  assert.deepEqual(view(sync.withLeaving(cr(["x", "y"]).map((c) => ({ ...c, leaving: false })), cr(["y"]))), ["-x", "y"], "a left one before a kept one stays before it");
  assert.equal(sync.withLeaving(shown, cr(["src"])).filter((c) => c.key === "a.ts").length, 1, "a crumb still leaving is not doubled");
  // Status line.
  const lines = sync.statusLines(api.normCodemapStatus({ state: "unavailable", reason: "no_repo", version: 2, languages: { python: { state: "unavailable", reason: "memory" }, ts: { state: "ok" } } }), null);
  assert.deepEqual(lines.map((l) => [l.key, l.sub?.key ?? null, l.values?.language ?? null]), [
    ["The project has no code repository to index.", null, null],
    ["{language}: {reason}", "Not enough memory for the language server.", "Python"],
  ], "reason codes and languages become sentences");
  assert.deepEqual(sync.statusLines(api.normCodemapStatus({ state: "unavailable", reason: "weird" }), null)[0], { key: sync.UNKNOWN_REASON, values: { reason: "weird" }, tone: "warn" }, "an unknown code says itself");
  assert.equal(sync.statusLines(api.normCodemapStatus({ state: "paused", reason: "agent" }), null)[0].key, "Index paused, agent working");
};
// Fassung 7: the module level, framework hooks and agent tools.
const raw7 = () => {
  const mod = F("src/a.ts", "<module>", 0, { kind: "module", len: 30 });
  const dunder = { ...F("lib/d.py", "__repr__", 8), container: "M" };
  const raw = { ...RAW, functions: [...Object.values(FN), mod, dunder],
    files: RAW.files.map((f) => f.path === "src/a.ts" ? { ...f, functions: [mod.id, ...f.functions] } : f.path === "lib/d.py" ? { ...f, functions: [...f.functions, dunder.id] } : f),
    entries: [
      { key: "hook:x", kind: "hook", label: "lifespan → lonely", file: "src/a.ts", line: 20, targets: [FN.lonely.id] },
      { key: "tool:y", kind: "tool", label: "tool → c1", file: "src/sub/c.ts", line: 0, targets: [FN.c1.id] },
      { key: "main:a", kind: "main", label: "src/a.ts (server)", file: "src/a.ts", line: 0, targets: [mod.id] },
    ] };
  return { raw, mod };
};
CHECKS.fassung7Api = ({ api }) => {
  const { raw, mod } = raw7();
  const g = api.normCodemapGraph(raw);
  assert.equal(g.functions.find((f) => f.id === mod.id)?.kind, "module", "the module level survives the normalisation");
  assert.deepEqual(g.entries.map((e) => e.kind), ["hook", "tool", "main"], "hook and tool entries survive");
};
CHECKS.fassung7 = ({ api, map }) => {
  const { raw, mod } = raw7();
  const g = map.filterGraph(api.normCodemapGraph(raw), OFF);
  // without the program (whose start would count the module level as called): the module level is never "unused" by itself
  assert.deepEqual([...map.unusedSet({ ...g, entries: g.entries.filter((e) => e.kind !== "main") })], [], "neither the module level, a dunder nor an entry's target is unused");
  const m = map.entriesView(g, map.DEFAULT_ENTRY_GROUPS, OFF);
  assert.deepEqual([m.counts.hook, m.counts.tool, m.counts.main], [1, 1, 1], "each kind is its own group, open by default");
  assert.ok(m.view.edges.some((e) => e.from.node === "entry:hook:x" && e.to.node === FN.lonely.id && e.dashed), "a framework hook's start is dashed");
  assert.ok(m.view.edges.some((e) => e.from.node === "entry:tool:y" && e.to.node === FN.c1.id && e.dashed), "an agent tool's start is dashed");
  assert.ok(m.view.edges.some((e) => e.from.node === "entry:main:a" && e.to.node === mod.id && !e.dashed), "a program starts its module level (solid)");
};
const WHICH = { implicitApi: "api", implicitMap: "map", fassung7: "map", fassung7Api: "api", api: "api", level: "map", filters: "map", unused: "map", search: "map", focus: "map", live: "map", layout: "lay", sync: "sync", entriesApi: "api", entries: "map", bands: "lay", viewport: "lay", route: "lay", hover: "map", minimap: "lay", step: "map", meaning: "map" };
// The entry-points view (spec Fassung 3).
const RAW_E = { ...RAW, entries: [
  { key: "http:served", kind: "http", label: "GET /api/served", file: "src/b.ts", line: 10, method: "GET", path: "/api/served", targets: [FN.served.id, "nowhere#x"] },
  { key: "odd", kind: "weird", label: "x", file: "y", targets: [] },
  { key: "sched:lonely", kind: "scheduled", label: "cron → lonely", file: "src/a.ts", line: 20, targets: [FN.lonely.id] },
] };
CHECKS.entriesApi = ({ api }) => {
  const g = api.normCodemapGraph(RAW_E);
  assert.deepEqual(g.entries.map((e) => [e.key, e.targets]), [["http:served", [FN.served.id]], ["sched:lonely", [FN.lonely.id]]], "an unknown kind drops, an unknown target drops");
  assert.deepEqual(g.entries[0], { key: "http:served", kind: "http", label: "GET /api/served", file: "src/b.ts", line: 10, method: "GET", path: "/api/served", targets: [FN.served.id] });
};
// Implicit calls (spec 2026-12-16): a generated constructor and the reason of an edge survive the normalisation; a generated
// constructor is never "unused?" (here without its caller, as a filtered map can show it).
const RAW_IK = () => ({ ...RAW,
  functions: [...RAW.functions, { id: "src/m.ts#Lauf.constructor", file: "src/m.ts", name: "constructor", container: "Lauf", kind: "method", exported: false, start: { line: 3, character: 0 }, end: { line: 6, character: 9 }, selection: { line: 4, character: 6 }, detail: "()", synthetic: true, via: "Base" }],
  edges: [...RAW.edges, { from: "src/m.ts#Lauf.constructor", to: FN.lonely.id, kind: "call", via: "default_factory", sites: [] }, { from: FN.served.id, to: FN.lonely.id, kind: "call", via: "telepathy", sites: [] }] });
CHECKS.implicitApi = ({ api }) => {
  const g = api.normCodemapGraph(RAW_IK());
  const f = g.functions.find((x) => x.id === "src/m.ts#Lauf.constructor");
  assert.deepEqual([f?.synthetic, f?.via, f?.detail], [true, "Base", "()"], "the generated constructor keeps its mark");
  assert.deepEqual(g.edges.filter((e) => e.to === FN.lonely.id).map((e) => e.via), ["default_factory", null], "a known reason is kept, an unknown one is none");
  assert.ok(api.normCodemapGraph(RAW).functions.every((x) => x.synthetic === false && x.via === null), "an older server: none");
};
// The display (IK3): a dataclass `Deps` in src/b.ts constructed by a1, its generated constructor running a validator, a default
// factory and `__post_init__`; a property getter in src/sub/c.ts read by b1 and written by a2 (its setter edge first).
const GEN = { id: "src/b.ts#Deps.__init__", file: "src/b.ts", name: "__init__", container: "Deps", kind: "method", start: { line: 30, character: 0 }, end: { line: 36, character: 0 }, selection: { line: 31, character: 6 }, detail: "(store, index_id, items)", synthetic: true, via: "dataclass" };
const IK = { check: F("src/b.ts", "check", 40), post: F("src/b.ts", "post", 50), getter: F("src/sub/c.ts", "value", 20) };
const RAW_IK3 = () => ({ ...RAW,
  functions: [...RAW.functions, GEN, ...Object.values(IK)],
  edges: [...RAW.edges,
    { from: id("a1"), to: GEN.id, kind: "call", sites: [{ line: 4, character: 2 }] },
    { from: GEN.id, to: IK.post.id, kind: "call", via: "post_init", sites: [] },
    { from: GEN.id, to: IK.check.id, kind: "call", via: "validator", sites: [{ line: 33, character: 4 }] },
    { from: GEN.id, to: id("a2"), kind: "call", via: "default_factory", sites: [{ line: 32, character: 4 }] },
    { from: id("a2"), to: IK.getter.id, kind: "call", via: "setter", sites: [] },
    { from: id("b1"), to: IK.getter.id, kind: "call", via: "property", sites: [] },
    { from: id("a2"), to: id("b1"), kind: "call", via: "property", sites: [] },
  ] });
CHECKS.implicitMap = ({ api, map }) => {
  assert.ok(!map.unusedSet({ ...api.normCodemapGraph(RAW_IK()), edges: [] }).has("src/m.ts#Lauf.constructor"), "a generated constructor is never unused");
  const g = map.filterGraph(api.normCodemapGraph(RAW_IK3()), OFF);
  // arrows: a call the runtime makes is dotted, a written one (also the construction) is not; a bundle only when all of it is
  const v = map.levelView(g, "src");
  assert.deepEqual([edge(v, GEN.id, IK.check.id)?.implicit, edge(v, id("a1"), GEN.id)?.implicit, edge(v, id("a1"), id("b1"))?.implicit], [true, false, false], "fine arrows");
  const bundle = (a, b) => v.bundled.find((e) => e.from.node === a && e.to.node === b);
  assert.deepEqual([bundle("src/b.ts", "src/sub")?.implicit, bundle("src/a.ts", "src/b.ts")?.implicit], [true, false], "an all-implicit bundle is dotted, a mixed one not");
  const open = Object.fromEntries(map.ENTRY_GROUPS.map((k) => [k, true]));
  const ev = map.entriesView(g, open, OFF).view;
  const ee = (a, b) => ev.edges.find((e) => e.from.node === a && e.to.node === b);
  assert.deepEqual([ee(id("b1"), IK.getter.id)?.implicit, ee(id("a1"), GEN.id)?.implicit], [true, false], "the entries view dots the same arrows");
  // reasons
  const fns = new Map(g.functions.map((f) => [f.id, f]));
  assert.deepEqual(g.edges.filter((e) => e.from === id("a1") || e.from === GEN.id).map((e) => map.reasonOf(e, fns)), [null, null, null, "constructed", "post_init", "validator", "default_factory"], "a construction reaches a generated constructor");
  const into = map.reasonsInto(g);
  assert.deepEqual([into.get(IK.getter.id), into.get(GEN.id), into.get(id("b1")), into.has(id("a1"))], [["property", "setter"], ["constructed"], ["property"], false], "the reasons a function is reached by, in a fixed order");
  for (const k of Object.keys(map.VIA_TEXT)) assert.ok(k === "constructed" || api.CODEMAP_VIAS.includes(k), `a reason the server knows: ${k}`);
  // fields and the generated constructor's own flow
  const gen = fns.get(GEN.id);
  assert.deepEqual([map.fieldCount(gen), map.fieldCount({ ...gen, detail: "()" }), map.fieldCount({ ...gen, detail: null }), map.fieldCount(fns.get(id("a1")))], [3, 0, null, null], "the field count");
  assert.deepEqual(map.generatedCalls(g, GEN.id), [{ to: id("a2"), reason: "default_factory", line: 32 }, { to: IK.check.id, reason: "validator", line: 33 }, { to: IK.post.id, reason: "post_init", line: 30 }], "factories, validators, then __post_init__");
  assert.deepEqual(map.generatedCalls(g, id("a1")), [], "a written function has its code");
};
CHECKS.entries = ({ api, map }) => {
  const g = map.filterGraph(api.normCodemapGraph(RAW_E), OFF);
  assert.deepEqual({ ...map.DEFAULT_ENTRY_GROUPS }, { http: true, page: true, main: true, hook: true, tool: true, scheduled: true, roots: false }, "the other roots start closed");
  let m = map.entriesView(g, map.DEFAULT_ENTRY_GROUPS, OFF);
  assert.deepEqual(m.counts, { http: 1, page: 0, main: 0, hook: 0, tool: 0, scheduled: 1, roots: 2 }, "roots = no caller, no entry starts it: a1, getItems (lonely is started by its timer)");
  assert.deepEqual(new Set(keysOf(m.view)), new Set([FN.served.id, FN.a2.id, "entry:sched:lonely", FN.lonely.id]), "the entries, their functions and the bridge caller; an HTTP entry is no box (its handler carries it)");
  assert.ok(m.view.edges.some((e) => e.from.node === "entry:sched:lonely" && e.to.node === FN.lonely.id && e.dashed), "a scheduled start is dashed (recognised, not proven)");
  assert.deepEqual(m.view.edges.filter((e) => e.to.node === FN.served.id).map((e) => [e.from.node, e.kind, e.dashed]), [[FN.a2.id, "bridge", true]], "ONE arrow: the caller reaches the handler over the dashed bridge");
  const eps = map.endpointsOf(g);
  assert.deepEqual([...eps], [[FN.served.id, ["GET /api/served"]]], "the handler carries its endpoint; a scheduled start is no endpoint");
  assert.deepEqual([...map.entryMarks(g).endpoints], [...eps], "the entry marks hand the endpoints to the canvas");
  m = map.entriesView(g, { ...map.DEFAULT_ENTRY_GROUPS, roots: true }, OFF);
  for (const k of ["a1", "a2", "b1", "c1", "d1", "lonely", "route"]) assert.ok(keysOf(m.view).includes(FN[k].id), `${k} on the map`);
  assert.equal(keysOf(m.view).filter((k) => k === FN.c1.id).length, 1, "a function reached twice is there once");
  assert.ok(m.view.edges.some((e) => e.from.node === FN.b1.id && e.to.node === FN.d1.id), "the chain goes on to the end, into lib/");
  assert.deepEqual([m.view.bandOf.get(FN.b1.id), m.view.bandOf.get(FN.d1.id)], ["src", "lib"], "a band per top folder");
  const lit = m.view.chain(FN.b1.id);
  assert.ok(lit.nodes.has(FN.a1.id) && lit.nodes.has(FN.d1.id) && !lit.nodes.has(FN.lonely.id), "a function: what reaches it and what it reaches");
  const fromEntry = m.view.chain(FN.served.id);
  assert.ok(fromEntry.nodes.has(FN.a2.id) && fromEntry.nodes.has(FN.a1.id), "an HTTP handler is a function: what reaches it, over the bridge and on");
  const ch = map.entriesView(g, { ...map.DEFAULT_ENTRY_GROUPS, roots: true }, { ...OFF, changedOnly: true });
  assert.deepEqual(ch.counts, { http: 0, page: 0, main: 0, hook: 0, tool: 0, scheduled: 0, roots: 1 }, "changed only: just a1, whose chain reaches the changed b1 (over a1 → b1); the timer's lonely changes nothing");
};
CHECKS.bands = ({ lay }) => {
  const N = (key, band, h = 40) => ({ key, w: 100, h, band });
  const r = lay.banded([N("a", "web"), N("b", "server"), N("c", "web"), N("d", "server", 60), N("e", "server")], [{ from: "a", to: "b" }, { from: "c", to: "d" }], ["web", "server"]);
  assert.deepEqual(r.bands.map((b) => b.key), ["web", "server"]);
  const web = r.bands[0], server = r.bands[1];
  assert.ok(server.y >= web.y + web.h, "bands do not overlap");
  assert.ok(r.placed.a.y >= web.y && r.placed.c.y + 40 <= web.y + web.h, "a band holds its nodes");
  assert.ok(r.placed.b.y >= server.y && r.placed.d.y + 60 <= server.y + server.h, "the second band too");
  assert.equal(r.placed.e.x, r.placed.a.x, "one column across the bands (rank 0 in both)");
  const long = "POST /api/v1/projects/{project_id}/analysis/{analysis_id}/feedback/summary";
  assert.ok(lay.nodeSize("entry", long, 0, 0).w >= long.length * 7.5 + 100, "an entry point is as wide as its whole name");
  assert.ok(lay.nodeSize("entry", "GET /x", 0, 0, "rag-service/app/worker/feedback_summary_handler.py").w >= 50 * 6, "and its whole path");
  assert.ok(r.placed.a.x < r.placed.b.x, "callers left");
  assert.equal(lay.bandLabelWidth([]), 0, "no bands, no room for names");
  assert.ok(lay.bandLabelWidth([{ label: "rag-service", branch: "feature/very-long-branch-name" }]) >= "feature/very-long-branch-name".length * 6.7, "the room fits the branch under the name");
  assert.ok(lay.bandLabelWidth([{ label: "web", branch: null }, { label: "rag-service-worker", branch: null }]) >= 18 * 8.2, "and the longest name");
  // The "Full names" setting: no cap, the longest function row counts too; off it stays as before.
  const fn = "handleProjectAnalysisFeedbackSummaryRequestWithRetries";
  assert.equal(lay.nodeSize("function", fn, 0, 0).w, 260, "without the setting a long name is capped");
  assert.ok(lay.nodeSize("function", fn, 0, 0, "", { rows: [] }).w >= fn.length * 7.5 + 46, "with it the function box holds the whole name");
  const row = "FeedbackSummaryService.summarizeAllProjectAnalysesInBackground";
  const file = lay.nodeSize("file", "a.ts", 2, 0, "", { rows: ["x", row] });
  assert.ok(file.w >= row.length * 7.2 + 38 + lay.MARK_RESERVE, "a file box as wide as its longest row with room for badge and count");
  assert.equal(file.h, lay.nodeSize("file", "a.ts", 2, 0).h, "the height does not change");
  assert.equal(lay.nodeSize("file", "a.ts", 2, 0, "", { rows: ["x", "y"] }).w, 220, "short names keep the usual width");
  const longFile = "feedback_summary_handler_for_project_analyses.py";
  assert.ok(lay.nodeSize("file", longFile, 0, 0, "", { rows: [] }).w >= longFile.length * 7.4 + 96, "and the file name in the header");
  // The hover card: right of the pointer, as wide as the room allows up to its cap; flipped left when the right is short.
  const roomy = lay.hoverCardPlace(100, 50, 1400);
  assert.deepEqual([roomy.left, roomy.right, roomy.top, roomy.maxWidth], [114, undefined, 64, lay.CARD_MAX], "with room the card may grow to its cap");
  const near = lay.hoverCardPlace(500, 50, 900);
  assert.equal(near.left, 514, "still right of the pointer while the right has room");
  assert.ok(near.left + near.maxWidth <= 900, "and it never runs out of the pane");
  const edge = lay.hoverCardPlace(1200, 50, 1300);
  assert.equal(edge.left, undefined, "at the right edge the card flips");
  assert.equal(edge.right, 1300 - 1200 + 14, "to the left of the pointer");
  assert.ok(1300 - edge.right - edge.maxWidth >= 0, "and does not run out on the left either");
  const narrow = lay.hoverCardPlace(40, 50, 300);
  assert.ok(narrow.left !== undefined && narrow.maxWidth >= 160, "a narrow pane with the pointer left keeps the card right");
};

// Big projects: only what lies in the pane is drawn.
CHECKS.viewport = ({ lay }) => {
  assert.deepEqual(lay.viewRect({ x: -200, y: -100, k: 2 }, 800, 600), { x: 100, y: 50, w: 400, h: 300 }, "the pane in map units");
  assert.deepEqual(lay.viewRect({ x: 0, y: 0, k: 0.5 }, 100, 100, 50), { x: -100, y: -100, w: 400, h: 400 }, "the margin is in screen pixels");
  const v = { x: 0, y: 0, w: 100, h: 100 };
  assert.equal(lay.overlaps({ x: 90, y: 90, w: 50, h: 50 }, v), true, "a box at the corner is drawn");
  assert.equal(lay.overlaps({ x: 100, y: 0, w: 50, h: 50 }, v), false, "a box just beside is not");
  assert.equal(lay.overlaps({ x: -60, y: 10, w: 50, h: 50 }, v), false, "nor one left of it");
  assert.equal(lay.overlaps({ x: 10, y: -60, w: 50, h: 50 }, v), false, "nor one above it");
  assert.equal(lay.overlaps({ x: -500, y: 40, w: 1200, h: 10 }, v), true, "a long arrow across the pane is drawn although both ends are outside");
  assert.deepEqual(lay.spanRect({ x: 50, y: 80 }, { x: 10, y: 20 }, 5), { x: 5, y: 15, w: 50, h: 70 }, "an arrow's rect, either way round");
  assert.deepEqual(lay.snapOut({ x: 15, y: -5, w: 30, h: 10 }, 10), { x: 10, y: -10, w: 40, h: 20 }, "snapped outward: it still holds the pane");
  assert.deepEqual(lay.snapOut({ x: 12, y: 1, w: 30, h: 8 }, 10), lay.snapOut({ x: 15, y: 3, w: 30, h: 6 }, 10), "a small pan keeps the same rect");
};

// Arrows that skip columns go through the gaps.
CHECKS.route = ({ lay }) => {
  const cols = lay.columnsOf([{ x: 400, y: 0, w: 100, h: 40 }, { x: 0, y: 0, w: 100, h: 40 }, { x: 200, y: 80, w: 120, h: 40 }, { x: 200, y: 0, w: 100, h: 40 }]);
  assert.deepEqual(cols.map((c) => [c.x0, c.x1, c.boxes.map((b) => b.y0)]), [[0, 100, [0]], [200, 320, [0, 80]], [400, 500, [0]]], "overlapping boxes form one column, top-down");
  const free = (y) => !cols[1].boxes.some((b) => y > b.y0 - 6 && y < b.y1 + 6);
  assert.equal(lay.routeThrough({ x: 100, y: 60 }, { x: 400, y: 60 }, cols), null, "a curve through a gap stays the plain curve");
  assert.equal(lay.routeThrough({ x: 100, y: 20 }, { x: 200, y: 20 }, cols), null, "an arrow to the next column is never routed");
  const r = lay.routeThrough({ x: 100, y: 12 }, { x: 400, y: 12 }, cols);
  assert.ok(r, "a curve across a box is routed");
  assert.equal(r.lanes.length, 1, "one lane per column in between");
  assert.ok(free(r.lanes[0].y), `the lane is free (${r.lanes[0].y})`);
  assert.ok(r.d.startsWith("M100,12") && r.d.endsWith("400,12"), "it starts and ends at the arrow's ends");
  assert.equal(lay.routeThrough({ x: 100, y: 18 }, { x: 400, y: 18 }, cols).lanes[0].y, r.lanes[0].y, "arrows through the same gap share it");
  const below = lay.routeThrough({ x: 100, y: 100 }, { x: 400, y: 100 }, cols);
  assert.equal(below.lanes[0].y, 134, "the nearest gap, here below the column");
  const box = lay.routeBox(below, { x: 100, y: 100 }, { x: 400, y: 100 }, 0);
  assert.ok(box.y + box.h >= 134, "a route's box reaches its lanes, not only its ends");
  // A tall box reaching past the next one's top closes the gap between them.
  const tall = lay.columnsOf([{ x: 0, y: 0, w: 100, h: 200 }, { x: 0, y: 60, w: 100, h: 40 }, { x: 0, y: 260, w: 100, h: 40 }]);
  assert.ok(!tall[0].free.some((f) => f > 0 && f < 200), `no lane inside the tall box (${tall[0].free})`);
  assert.ok(tall[0].free.includes(230), `the gap below the tall box is a lane (${tall[0].free})`);
};
// Hovering a box: its arrows and what they reach stay, the rest fades.
CHECKS.hover = ({ map }) => {
  const v = map.levelView(map.filterGraph(G(), OFF), "src");
  const h = map.neighbourhood(v.edges, "src/a.ts");
  assert.deepEqual([...h.edges].sort(), [...map.touching(v.edges, "src/a.ts")].sort(), "the box's arrows");
  for (const k of ["src/a.ts", "src/b.ts", "src/sub", id("b1"), id("a2")]) assert.ok(h.nodes.has(k), `${k} stays`);
  assert.equal(h.nodes.has("out:lib"), false, "a box only its neighbour calls fades");
};

// The minimap and the zoom bar.
CHECKS.minimap = ({ lay }) => {
  assert.equal(lay.boundsOf([]), null, "no boxes, no bounds");
  const b = lay.boundsOf([{ x: 100, y: 50, w: 200, h: 100 }, { x: -100, y: 300, w: 50, h: 50 }]);
  assert.deepEqual(b, { x: -100, y: 50, w: 400, h: 300 }, "the rect around every box");
  const m = lay.minimapFit(b, 184, 120, 6);
  assert.ok(m.w <= 184 && m.h <= 120, `the minimap fits its corner (${m.w}x${m.h})`);
  assert.ok(Math.abs(m.k - 108 / 300) < 1e-9, "the tighter side decides, the shape is kept");
  assert.deepEqual([m.x + b.x * m.k, m.y + b.y * m.k], [6, 6], "the map's corner sits at the padding");
  assert.ok(Math.abs(m.x + (b.x + b.w) * m.k - (m.w - 6)) < 1, "its far side at the other padding");
  assert.deepEqual(lay.centreOn({ x: 100, y: 50 }, 2, 800, 600), { k: 2, x: 200, y: 200 }, "a minimap click puts its map point in the middle");
  const z = lay.zoomAt({ x: 10, y: 20, k: 1 }, 2, 110, 70);
  assert.deepEqual(z, { k: 2, x: -90, y: -30 }, "zooming keeps the point under the pointer");
};

// Entering a level and going up: which way the new level comes in.
CHECKS.step = ({ map }) => {
  assert.deepEqual([map.levelStep("src", "src"), map.levelStep("", "src"), map.levelStep("src", "src/sub/c.ts"), map.levelStep("src/sub", "src"), map.levelStep("src/sub", ""), map.levelStep("src/a.ts", "lib")],
    ["same", "in", "in", "out", "out", "jump"], "into a box, up the path, elsewhere");
  assert.equal(map.levelStep("src", "srcx"), "jump", "a sibling with the same prefix is not inside");
};

// Meaning by form: hotspots and entry points.
CHECKS.meaning = ({ map, api }) => {
  const deg = (list) => new Map(list.map((callers, i) => [`f${i}`, { callers, callees: 0 }]));
  const h = map.hotspots(deg([1, 1, 1, 4, 6, 12, 0]));
  assert.deepEqual([...h].sort(), [["f4", 1], ["f5", 2]], "at least five callers; twice the bar is level 2");
  assert.equal(map.hotspots(deg([0, 0])).size, 0, "nothing called, nothing hot");
  const busy = map.hotspots(deg([...Array(90).fill(1), 12, ...Array(10).fill(20)]));
  assert.equal(busy.has("f90"), false, "a project full of busy functions raises the bar (its own top 5 %)");
  assert.equal(busy.get("f91"), 1, "the busiest stay hot");
  const e = map.entryMarks(api.normCodemapGraph(RAW_E));
  assert.deepEqual([...e.fns].sort(), [id("lonely"), id("route"), id("served")].sort(), "routes and what an entry starts");
  assert.deepEqual([...e.files].sort(), ["src/a.ts", "src/b.ts"], "and the files that hold one");
};

// The lists of the view: unused per file, what depends on a function (impact), what the agent of the chat changed.
CHECKS.lists = ({ map, api }) => {
  const g = map.filterGraph(api.normCodemapGraph(RAW), OFF);
  assert.deepEqual(map.unusedList(g, new Set([id("lonely"), id("served"), id("a2"), id("d1")])), [{ file: "lib/d.py", fns: [id("d1")] }, { file: "src/a.ts", fns: [id("a2"), id("lonely")] }, { file: "src/b.ts", fns: [id("served")] }], "files by path, functions by line");
  assert.deepEqual(map.focusOn(g, id("c1")), { level: "src/sub/c.ts", select: id("c1") }, "a function of the list lands in its file");
  assert.equal(map.focusOn(g, "nowhere#x"), null, "an unknown function goes nowhere");
};
CHECKS.impact = ({ map, api }) => {
  const g = map.filterGraph(api.normCodemapGraph(RAW_E), OFF);
  let imp = map.impactOf(g, id("c1"));
  assert.deepEqual([...imp.depth].sort(), [[id("a1"), 1], [id("a2"), 1], [id("c1"), 0]].sort(), "direct callers over a call and a callback, at depth 1");
  assert.deepEqual([imp.functions, imp.files, imp.levels], [2, 1, [{ depth: 1, functions: 2, files: 1 }]], "two functions in one file depend on it");
  assert.deepEqual(imp.entries.map((e) => [e.kind, e.chain]), [["roots", [id("a1"), id("c1")]]], "no entry reaches c1; a1 is a root no one calls");
  imp = map.impactOf(g, id("served"));
  assert.deepEqual([imp.depth.get(id("a2")), imp.depth.get(id("a1"))], [1, 2], "over the HTTP bridge, then on to its caller");
  assert.deepEqual(imp.levels, [{ depth: 1, functions: 1, files: 1 }, { depth: 2, functions: 1, files: 1 }], "the count per depth");
  assert.deepEqual(imp.entries.map((e) => [e.key, e.chain]), [["http:served", [id("served")]], [`root:${id("a1")}`, [id("a1"), id("a2"), id("served")]]], "the HTTP entry first, then the root with its chain down to the target");
  imp = map.impactOf(g, id("route"));
  assert.deepEqual(imp.entries.map((e) => e.key), [`route:${id("route")}`], "a route is its own entry point");
  assert.deepEqual([...map.impactOf(g, "src/sub").depth.keys()].sort(), [...map.impactOf(g, id("c1")).depth.keys()].sort(), "a folder: the functions under it");
  assert.equal(map.impactOf(g, "nowhere"), null, "nothing under it, no impact");
  const withTests = map.impactOf(map.filterGraph(api.normCodemapGraph(RAW_E), { ...OFF, tests: true }), id("c1"));
  assert.equal(withTests.depth.get(id("t1")), 2, "a test calling a1 counts when tests are on");
  assert.deepEqual(withTests.entries.map((e) => e.key), [`root:${id("t1")}`], "and a1 is no root then");
  // a class without a constructor of its own: its generated one is an ordinary function of the file (spec 2026-12-16)
  const box = { id: "src/sub/c.ts#Box.constructor", file: "src/sub/c.ts", name: "constructor", container: "Box", kind: "method", start: { line: 9, character: 0 }, end: { line: 12, character: 1 }, selection: { line: 9, character: 6 }, detail: "()", synthetic: true };
  const gc = map.filterGraph(api.normCodemapGraph({ ...RAW, functions: [...RAW.functions, box], edges: [...RAW.edges, { from: FN.d1.id, to: box.id, kind: "call", sites: [] }], classes: [{ id: "class:src/sub/c.ts#Box", file: "src/sub/c.ts", name: "Box", line: 9 }], constructs: [{ from: FN.d1.id, to: "class:src/sub/c.ts#Box", sites: [] }] }), OFF);
  const ic = map.impactOf(gc, "src/sub/c.ts");
  assert.equal(ic.depth.get(id("d1")), 1, "constructing a class of the file depends on it");
  assert.equal(ic.links.filter((l) => l.from === id("d1") && l.to === box.id).length, 1, "once, over the generated constructor (the old side channel is not read)");
  // On a level: the boxes, rows and arrows its links run on.
  const v = map.levelView(g, "src");
  const lit = map.impactLit(v, map.impactOf(g, id("d1")));
  for (const k of ["src/a.ts", "src/b.ts", "out:lib", id("a1"), id("b1")]) assert.ok(lit.nodes.has(k), `${k} lights`);
  assert.equal(lit.nodes.has("src/sub"), false, "a box with no function of the impact stays");
  assert.ok(lit.edges.has(edge(v, id("a1"), id("b1")).key) && lit.edges.has(edge(v, id("b1"), "out:lib").key), "the fine arrows of the chain");
  assert.equal(lit.edges.has(edge(v, id("a1"), "src/sub").key), false, "an arrow between lit boxes that is no link stays");
  assert.ok(v.bundled.filter((e) => lit.edges.has(e.key)).map((e) => `${e.from.node}>${e.to.node}`).sort().join() === "src/a.ts>src/b.ts,src/b.ts>out:lib", "and the bundled ones");
  const ev = map.entriesView(g, { ...map.DEFAULT_ENTRY_GROUPS, roots: true }, OFF).view;
  const el = map.impactLit(ev, map.impactOf(g, id("served")));
  assert.ok(el.nodes.has(id("served")) && el.nodes.has(id("a2")), "the handler and its bridge caller light in the entry-points view");
  assert.ok(ev.edges.filter((e) => el.edges.has(e.key)).some((e) => e.from.node === id("a2") && e.to.node === id("served")), "the bridge into the handler lights");
  assert.equal(ev.edges.filter((e) => el.edges.has(e.key)).some((e) => e.to.node === id("b1")), false, "a callee outside the impact stays");
};
CHECKS.agentMarks = ({ map, api }) => {
  const g = api.normCodemapGraph(RAW);
  const m = map.agentMarks(g, [{ path: "src/b.ts", at: 3 }, { path: "src/a.ts", at: 5 }, { path: "src/b.ts", at: 1 }, { path: "nope.ts", at: 2 }, { path: "src/b.ts", at: 3 }]);
  assert.deepEqual([...m.fns], [[id("b1"), [1, 3]]], "in a written file the functions with a change mark, with every place");
  assert.deepEqual([...m.files], [["src/a.ts", [5]], ["src/b.ts", [1, 3]]], "every written file the map knows");
  assert.deepEqual(m.list, [{ file: "src/a.ts", fns: [], at: [5] }, { file: "src/b.ts", fns: [id("b1")], at: [1, 3] }], "a file without a marked function carries the mark itself");
  const off = map.agentMarks({ ...g, changed: { ...g.changed, ok: false } }, [{ path: "src/b.ts", at: 1 }]);
  assert.deepEqual([off.fns.size, off.list[0].fns], [0, []], "without valid change marks only the file");
};
Object.assign(WHICH, { lists: "map", impact: "map", agentMarks: "map" });

test("(1) the modules: API seam, levels, filters, unused, search, focus, glow, layout", async () => {
  for (const [name, check] of Object.entries(CHECKS)) {
    try { await check(REAL); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  }
});

test("(1) counter-tests: every sabotage hits exactly one spot and its check turns red", async (t) => {
  const missed = [];
  for (const s of sabotaged) {
    assert.equal(s.places, 1, `sabotage "${s.name}" is stale: its spot appears ${s.places} times`);
    assert.equal(WHICH[s.catches], s.mod, `sabotage "${s.name}" names a check of another module`);
    let red = false;
    try { await CHECKS[s.catches]({ ...REAL, [s.mod]: s.module }); } catch { red = true; }
    if (!red) missed.push(s.name);
  }
  t.diagnostic(`sabotages: ${sabotaged.length}`);
  assert.deepEqual(missed, [], "every sabotage is caught");
});

// ── (2) Wiring, by path ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const WIRES = {
  "app/globals.css": read("app", "globals.css"),
  "lib/chat-tabs.ts": read("lib", "chat-tabs.ts"),
  "components/chat/ChatTabBar.tsx": read("components", "chat", "ChatTabBar.tsx"),
  "components/chat/chatTabs.ts": read("components", "chat", "chatTabs.ts"),
  "components/chat/ChatStage.tsx": read("components", "chat", "ChatStage.tsx"),
  "components/chat/chatRowsJump.ts": read("components", "chat", "chatRowsJump.ts"),
  "components/chat/ChatCodeArea.tsx": read("components", "chat", "ChatCodeArea.tsx"),
  "components/CodePane.tsx": read("components", "CodePane.tsx"),
  "components/code/codemap-command.ts": read("components", "code", "codemap-command.ts"),
  "components/codemap/codemapData.ts": read("components", "codemap", "codemapData.ts"),
  "components/codemap/CodemapView.tsx": read("components", "codemap", "CodemapView.tsx"),
  "components/codemap/CodemapFlow.tsx": read("components", "codemap", "CodemapFlow.tsx"),
  "components/codemap/CodemapCanvas.tsx": read("components", "codemap", "CodemapCanvas.tsx"),
  "app/globals.css": read("app", "globals.css"),
};
const has = (w, file, needle, what) => { if (!w[file].includes(needle)) throw new Error(`${file}: ${what} (anchor ${JSON.stringify(needle)} missing)`); };
const SOURCE_CHECKS = {
  view(w) {
    has(w, "lib/chat-tabs.ts", "export const CODEMAP = \"codemap\";", "the view key");
    if (!/export const VIEWS = \[[^\]]*\bCODEMAP\b[^\]]*\] as const;/.test(w["lib/chat-tabs.ts"])) throw new Error("VIEWS without CODEMAP");
    has(w, "components/chat/ChatTabBar.tsx", "[CODEMAP]: CodemapIcon", "the icon in the + menu and on the tab");
    has(w, "components/chat/ChatTabBar.tsx", "a === CODEMAP ? t(\"Code map\")", "the view's name");
  },
  stage(w) {
    has(w, "components/chat/chatTabs.ts", "const codeVisible = chatObscured && viewFront === null && !mapVisible;", "the code area is not shown under the map");
    has(w, "components/chat/ChatStage.tsx", "{chatTabs.mapMounted && (", "the stage mounts the map");
    has(w, "components/chat/ChatStage.tsx", "    if (el) setHeaderH(el.getBoundingClientRect().height);\n  }, [codeFront, chatTabs.mapVisible, chatTabs.tabView.kind]);", "switching to or from the map measures the header before paint (no jump)");
    has(w, "components/chat/ChatStage.tsx", "<CodemapView key={targetKey(chatTabs.chatTarget)}", "the map per target");
    has(w, "components/chat/ChatStage.tsx", "chatTabs.tabView.kind || chatTabs.mapVisible ? null", "no title row over the map (it brings its own head)");
  },
  jump(w) {
    has(w, "components/chat/ChatCodeArea.tsx", "jump: tabs.jump && targetEqual(tabs.jump.target, z) ? tabs.jump : null,", "only the jump's target opens");
    has(w, "components/CodePane.tsx", "void openFile(j.path, { from: { line: j.line, character: j.character } }, true);", "the pane opens at the position");
    has(w, "components/CodePane.tsx", "if (!j || !jumpSeq || jumpSeen.current === jumpSeq || Date.now() - j.at > 3000) return;", "an old jump does not apply again");
  },
  command(w) {
    has(w, "components/code/codemap-command.ts", "Boolean(k.view.dom.closest(\"[data-chat-code]\"))", "only in a chat's code area");
    has(w, "components/chat/chatTabs.ts", "\nregisterCodemapCommand();", "the command is registered");
    has(w, "components/chat/chatTabs.ts", "if (!r || !targetEqual(r.target, chatTargetRef.current) || !visible()) return;", "only the visible chat of the same target answers");
  },
  data(w) {
    has(w, "components/codemap/codemapData.ts", "if (!apiBase || !visible) return;", "no polling while hidden");
    has(w, "components/codemap/codemapData.ts", "if (!shouldAsk({ visible: true, shown: shownRef.current(), hasGraph: graphRef.current !== null })) return;", "the hook asks shouldAsk");
    has(w, "components/codemap/codemapData.ts", "if (!wantGraph(loaded.current, s, asked, Date.now() - graphAt.current)) return;", "the hook asks wantGraph, with the time since the last graph");
    has(w, "components/codemap/codemapData.ts", "        graphAt.current = Date.now();", "and notes when a graph arrived");
    has(w, "components/codemap/codemapData.ts", "if (alive) timer = setTimeout(() => { void round(); }, wait);", "the next question after nextAsk");
    has(w, "components/codemap/codemapData.ts", "useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); flush(); }, [flush]);", "a pending write is flushed on unmount");
    has(w, "components/codemap/codemapData.ts", "const t = takePatch(syncRef.current);", "writes go through takePatch (never before a get)");
    if (/codemapLayoutSet|\bset:/.test(w["components/codemap/codemapData.ts"])) throw new Error("the hook writes a full set");
  },
  gesture(w) {
    const C = "components/codemap/CodemapCanvas.tsx";
    has(w, C, "const drag = !!(n && opts?.handle && e.button === 0 && !space.current && latest.current.movable);", "only a box's header moves the box, a press elsewhere pans (V1)");
    has(w, C, "onPointerDown={(e) => down(e, n, { handle: true })} data-codemap-handle", "the header is the handle");
    has(w, C, "if (e.button !== 0 && e.button !== 1) return;", "the middle button pans too");
    has(w, C, "window.addEventListener(\"pointercancel\", cancel);", "a cancelled pointer ends the gesture (V2)");
    has(w, C, "if (ev.pointerType === \"mouse\" && ev.buttons === 0) { end(false); return; }", "a move without a button ends a stuck gesture (V2)");
    if (w[C].includes("setPointerCapture")) throw new Error(`${C}: pointer capture retargets click and double-click away from the box`);
    has(w, C, "useEffect(() => { setDragged({}); }, [view.level]);", "only a new level clears the drags (V3)");
    has(w, C, "setDragged((d) => (k && d[k] ? { [k]: d[k] }", "a layout reload keeps the box being dragged (V3)");
    has(w, C, "const fitFor = useRef<string | null>(kept && kept.seq === center.seq ? `${view.level}|${center.seq}` : null);", "a kept pan is not refitted (V4)");
    has(w, "components/codemap/CodemapView.tsx", "memo={canvasMemo}\n            marked={marked}\n            onlySelected={settings.onlySelected}\n            markedEdges={settings.markedEdges}\n            movable={settings.movable}\n            fullNames={settings.fullNames}\n            onMark={toggleMark}\n          />", "the view keeps pan and zoom across the flow diagram (V4)");
  },
  panel(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx", F = "components/codemap/CodemapFlow.tsx";
    has(w, C, "if (n.kind === \"function\" && n.fn) openSoon(n.fn);", "a click on a function block opens its panel");
    has(w, C, "down(e, n, { click: () => { onSelect(id, quiet ? { solo: true } : undefined); openSoon(id); } });", "a click on a function row too");
    has(w, C, "cancelOpen(); if (n.enterable || n.kind === \"function\") enterBox(n);", "a double-click cancels the pending panel");
    has(w, V, "const openFlow = useCallback((id: string, wide: boolean) => { setFlow([id]); setFlowWide(wide); }, []);", "side or wide as asked");
    has(w, V, "    setSelection(k); setSoloKey(o?.solo ? k : null);\n    if (k === null) { setFlow(null); setPanel((p) => (p === \"impact\" ? null : p)); }", "a click on empty map closes the sheet and the impact; a quiet click is remembered");
    if ((w[V].match(/onSelect=\{selectOnMap\}/g) || []).length !== 2) throw new Error(`${V}: both maps select through selectOnMap`);
    has(w, V, "className=\"pointer-events-none absolute inset-x-3 bottom-10 top-[52px] z-30 flex justify-end\"", "the map stays usable beside the sheet (no dimming, pointers pass)");
    has(w, V, "const k = (e: KeyboardEvent) => { if (e.key === \"Escape\") { e.stopPropagation(); closeFlow(); } };", "Escape closes it");
    has(w, V, "w = Math.round(Math.min(max, Math.max(SHEET_MIN, w0 + (x0 - ev.clientX))));", "the left edge resizes, clamped");
    has(w, F, "const shown: FlowPane = pane === \"both\" && !bothFits ? \"flow\" : pane;", "both only when wide enough");
    has(w, F, "const open = (id: string) => onTrail([...trail, id]);", "a function, also a generated constructor, goes one level deeper");
    has(w, F, "const links = { edges: graph.edges.filter((e) => e.from === fn.id), external:", "a construction links its flow step over its ordinary edge");
    has(w, F, "for (const e of [...graph.edges, ...graph.bridges]) {", "a constructed class's generated constructor is a callee chip (once)");
    has(w, F, "onClick={(e) => { e.stopPropagation(); open(x); }}", "a chip opens through the same way");
  },
  marks(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx";
    has(w, C, "onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); if (onAsk) openMenu(e, n.key, n.key, n.kind === \"function\" ? n.fn ?? null : null); else onMark?.(n.key); },", "a right-click on a box marks it, or with questions opens the menu that marks it (no browser menu)");
    has(w, C, "onClick={() => { onMark?.(menu.mark); setMenu(null); }} data-codemap-menu-mark>", "the menu's entry marks the box");
    has(w, C, "${marked?.has(n.key) ? \"outline-2 outline-offset-2 outline-danger\" : \"\"}", "a marked box has a red outline");
    has(w, V, "if (next.has(k)) next.delete(k); else next.add(k);", "a right-click again unmarks");
    has(w, V, "try { localStorage.setItem(markKey, JSON.stringify([...next])); }", "the marks are kept");
    has(w, V, "const markKey = `${MARK_KEY}:${projectIdOf(target) ?? \"\"}:${target.instance ?? \"\"}`;", "per project and copy");
    if ((w[V].match(/onMark=\{toggleMark\}/g) || []).length !== 2) throw new Error(`${V}: both maps mark through toggleMark`);
  },
  settings(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx";
    has(w, C, "if (onlySelected && !on && !markHit) return null;", "only the selection's (and marked boxes') connections are drawn");
    has(w, C, "const path = view.chain ? view.chain(k)?.edges : touching(edges, k);", "a marked box lights the path a click would (the chain in the entry-points view)");
    has(w, C, "const markHit = !on && (markLit?.has(e.key) ?? false);", "its edges are the marked ones");
    has(w, C, "if (!markedEdges || !marked?.size) return null;", "only with the setting on");
    has(w, C, "const color = on ? \"var(--color-accent)\" : markHit ? \"var(--color-danger)\" : \"var(--color-dim)\";", "in red");
    has(w, C, "const dim = lit !== null && !on && !markHit;", "not paled beside a selection");
    has(w, V, "try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); }", "the settings are kept");
    has(w, V, "onClick={() => setSettingsOpen((v) => !v)}", "the gear opens the settings");
    has(w, C, "fullNames ? { rows: n.rows.map(rowName) } : null", "the canvas sizes by the whole names with the setting on");
    has(w, C, "}, [view, fns, fullNames, entry]);", "and sizes again when it flips (or the endpoints change)");
    has(w, V, "fullNames: v?.fullNames === true", "full names are off by default");
    if ((w[V].match(/fullNames=\{settings\.fullNames\}/g) || []).length !== 2) throw new Error(`${V}: both maps take the full-names setting`);
    if ((w[V].match(/onlySelected=\{settings\.onlySelected\}/g) || []).length !== 2 || (w[V].match(/markedEdges=\{settings\.markedEdges\}/g) || []).length !== 2) throw new Error(`${V}: both maps take the settings`);
  },
  base(w) {
    const V = "components/codemap/CodemapView.tsx", D = "components/codemap/codemapData.ts";
    has(w, V, "const chooseBase = (b: CodemapBase) => { setBaseWish(b); void data.setBase(b).then((ok) => { if (!ok) setBaseWish((w) => (w === b ? null : w)); }); };", "a choice goes to the server, a refused one goes back");
    has(w, D, "try { await codemapBaseSet({ apiBase, instance }, base); setError(null); return true; }", "setBase asks the server");
    has(w, D, "catch (e) { setError(e instanceof Error ? e.message : String(e)); return false; }", "and says when it was refused");
    has(w, V, "const basePending = !!baseWish && (baseWish.kind !== \"ref\" || !!baseWish.ref);", "a full choice not yet in the graph is on its way");
    has(w, V, "{basePending && baseNow.kind === kind\n", "the chosen option spins while its marks come");
    has(w, V, "{basePending && (\n                  <div className=\"mt-1.5 flex items-center gap-2 pl-6 text-[11.5px] text-dim\" role=\"status\" data-codemap-base-pending>", "the settings say the marks are coming");
    has(w, V, ": basePending && <IndexBar done={null} total={null} className=\"w-16\" />}", "and so does the status line");
    has(w, "app/globals.css", "  .cb-cm-spin { animation: none; }", "reduced motion stops the ring");
    has(w, V, "const baseNow: CodemapBase = baseWish ?? data.graph?.changed.spec ?? { kind: \"auto\" };", "the base shown is the server's (or the choice on its way)");
    has(w, V, "const refOk = CODEMAP_REF_RE.test(refDraft.trim()) && !refDraft.includes(\"..\");", "a ref is checked before it is sent");
    has(w, V, "{!basePending && data.graph && !data.graph.changed.ok && <div", "an unknown base says so (not the old one while the new is on its way)");
  },
  header(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx", D = "components/codemap/codemapData.ts";
    has(w, C, "<div className=\"absolute left-0 top-1/2 h-0 w-0\" style={{ transform: `scale(${1 / tf.k})` }}>", "a band's name keeps its size at every zoom, anchored at the strip's left edge");
    has(w, C, "<div className=\"absolute right-0 top-0 flex -translate-y-1/2 flex-col items-end gap-0.5 whitespace-nowrap pr-3\" data-codemap-band-label>", "and stands left of the strip, centred on it");
    has(w, C, "const next = { k, x: lead + (r.width - lead - (x1 - x0) * k) / 2 - x0 * k,", "fitting the map leaves room for the names on the left");
    has(w, C, "{bandBranch?.(b.key) && <span className=\"font-mono text-[11px] text-dim/80\" data-codemap-band-branch>{bandBranch(b.key)}</span>}", "the branch after the name");
    has(w, V, "bandBranch={(k) => (k === EXTERNAL_BAND ? null : graph?.changed.branches[k] ?? graph?.changed.branches[\"\"] ?? null)}", "the branch of the band's repo (else the project's)");
    has(w, V, "onClick={() => void data.rescan()}", "the rescan button");
    has(w, D, "try { setStatus(await codemapRescan({ apiBase, instance })); setError(null); }", "rescan asks the server");
    has(w, C, "const drag = !!(n && opts?.handle && e.button === 0 && !space.current && latest.current.movable);", "boxes move only with the setting on");
    has(w, V, "movable: v?.movable !== false", "moving is on by default");
    for (const icon of ["<FileIcon />", "<RescanIcon spin={indexing} />", "<ResetIcon />", "<GearIcon />"]) has(w, V, icon, `the header button carries ${icon}`);
  },
  quiet(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx";
    has(w, C, "const pathSel = solo ? null : shownSel;", "a quiet selection lights no path");
    has(w, C, "latest.current.onSelect(n.key, quiet ? { solo: true } : undefined); if (n.kind === \"function\" && n.fn) openSoon(n.fn);", "⌘-click on a box selects quietly and opens its flow");
    has(w, C, "const quietClick = (e: { metaKey: boolean; ctrlKey: boolean }) => (IS_MAC ? e.metaKey : e.ctrlKey);", "⌘ on the Mac (Ctrl-click is the context menu there)");
    if ((w[V].match(/solo=\{soloKey !== null && soloKey === selection\}/g) || []).length !== 2) throw new Error(`${V}: both maps take the quiet selection`);
  },
  entriesWire(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx";
    has(w, V, "graph && mode === \"entries\" ? entriesView(filterGraph(graph, { ...filters, changedOnly: false }), groups, filters)", "only in its mode, and the entries view gets the graph without the changed-only cut");
    has(w, V, "if (k.startsWith(\"e:\")) o[k.slice(2)] = p;", "the entries view reads its own positions");
    has(w, V, "onMove={(key, p) => patch({ positions: { [`e:${key}`]: p } })}", "and writes them under e:");
    has(w, V, "data.reset(entries.view.nodes.filter((n) => n.saved).map((n) => `e:${n.key}`))", "reset in the entries view clears only its own");
    has(w, V, "setModeRaw(\"files\");", "a focus request opens the files view");
    has(w, C, "chained ? chained.edges :", "the canvas lights whole chains");
    has(w, C, "if (view.bandOf) {", "the canvas places by bands");
    has(w, C, "const place = (n: MapNode): Point => dragged[n.key] ?? (n.saved ? positions[n.key] : undefined) ?? auto[n.key] ?? { x: 0, y: 0 };", "an unsaved node (entry, outside, external) takes its automatic position");
    has(w, C, "if (Number.isFinite(next.x) && Number.isFinite(next.y) && Number.isFinite(next.k)) setTf(next);", "a broken fit never freezes the map");
    has(w, C, "const pathSel = solo ? null : shownSel;\n  const chained = useMemo(() => impact ?? (pathSel && view.chain ? view.chain(pathSel) : null), [impact, view, pathSel]);", "a selection the view does not show lights nothing");
    has(w, V, "setCenter((c) => ({ seq: c.seq + 1, key: selection }));", "the switch keeps the selection and centres on it");
  },
  loading(w) {
    const V = "components/codemap/CodemapView.tsx";
    has(w, V, "data.error || data.status?.state === \"unavailable\" || data.status?.state === \"paused\" ? (", "a paused or unavailable map says so in plain text");
    has(w, V, "<CodemapLoading text={st.text} done={data.status?.done ?? null} total={data.status?.total ?? null} />", "everything else on the way shows the loading graph");
    has(w, V, "{indexing ? <IndexBar done={data.status?.done ?? null} total={data.status?.total ?? null} className=\"w-16\" />", "a rescan over a shown map gets the bar in the status line");
    has(w, V, "const share = done !== null && total ? Math.min(1, Math.max(0, done / total)) : null;", "the bar fills to done/total, clamped");
    has(w, V, "setCrumbs((c) => (opening || !crumbsNow.length ? crumbsNow.map((x) => ({ ...x, leaving: false })) : withLeaving(c, crumbsNow)));", "the path morphs from one function to the next (and stands at once when the panel opens)");
    has(w, V, "const ro = new ResizeObserver(() => { if (!e.style.width) resting.current = e.getBoundingClientRect().width; });", "a place's resting width is kept, so a place that just grew in glides from where it stands");
    has(w, V, "const to = leaving ? 0 : e.getBoundingClientRect().width;", "a place glides to its new width, a leaving one to 0");
    has(w, V, "const resting = useRef<number | null>(grow ? 0 : null);", "a new place grows from 0, the panel's first path stands");
    has(w, V, "    e.style.width = `${from}px`;\n    e.style.opacity", "the glide starts at the old width in pixels (max-width held places at full width and snapped them)");
    has(w, V, "  ].map((item, n) => ({ key: `c:${n}`, item })) : []), [flow, flowFile, fns]);", "places are keyed by position: old and new never stand side by side");
    has(w, V, "if (x.leaving) crumbsFirst.current.delete(x.key); return c.filter((x) => !x.leaving); }), CRUMB_OUT_MS);", "a left place goes once it has shrunk");
    has(w, V, "if (window.matchMedia(\"(prefers-reduced-motion: reduce)\").matches) { if (leaving) e.style.display = \"none\"; return; }", "reduced motion: no glide, a left place goes at once");
    has(w, "app/globals.css", ".cb-cm-edge { animation: none; stroke-dashoffset: 0; }", "reduced motion shows the graph drawn, not empty");
  },
  fallback(w) {
    has(w, "components/codemap/CodemapView.tsx", "const ok = existingLevel(fg, level);", "a vanished level falls back");
    has(w, "components/codemap/CodemapFlow.tsx", "t(\"Could not read the file.\")", "the source error is translated");
    const F = "components/codemap/CodemapFlow.tsx";
    has(w, F, "p.then((text) => { TEXTS.set(k, text); }, () => SOURCES.delete(k));", "a read file is kept as text");
    has(w, F, "if (source.key !== wantKey) setSource({ key: wantKey, text: fn ? sourceNow(target, fn.file, graph?.version ?? null) : null, error: null });", "another function of a read file shows its code in the same render");
    has(w, "components/codemap/CodemapView.tsx", "<CodemapFlow t={t} target={target}", "the panel stays mounted when the function changes");
    has(w, F, "if (markFor !== id) { setMarkFor(id); setHoverMark(null); setPinned(null); }", "marks do not carry over to another function");
    has(w, F, "}, [root]);", "the width follows the root element");
    has(w, F, "<div className=\"cb-cm-swap\" data-codemap-swap=\"code\">", "only the code lines fade over, not their grey ground");
    has(w, F, "<div className=\"cb-cm-swap flex flex-col items-center\" data-codemap-swap=\"flow\">", "and the flow's drawing");
    if ((w[F].match(/cb-cm-swap/g) || []).length !== 2) throw new Error(`${F}: nothing else fades (a faded ground or head flashes)`);
    has(w, "app/globals.css", "@keyframes cb-cm-swap { from { opacity: 0.35; }", "the fade starts half-seen, not from nothing");
    has(w, F, "title={t(\"Open in code\")} aria-label={t(\"Open in code\")} data-codemap-open-code>", "\"Open in code\" is an icon button with its name");
    has(w, F, "aria-label={t(\"Loading…\")}><CodeSkeleton /></div>", "code on its way keeps the pane's shape");
    has(w, F, "data-codemap-flow-loading>", "and so does the flow");
    has(w, "app/globals.css", "  .cb-cm-swap, .cb-cm-pulse { animation: none; }", "reduced motion keeps still");
    has(w, "components/codemap/CodemapView.tsx", "<div className=\"@container/cmhead flex h-10", "the head is the frame its narrow layout measures");
    if ((w["components/codemap/CodemapView.tsx"].match(/<span className="hidden @min-\[1320px\]\/cmhead:inline">/g) || []).length !== 3) throw new Error("components/codemap/CodemapView.tsx: on a narrow head the three action buttons show only their icon");
    if ((w["components/codemap/CodemapView.tsx"].match(/inline-flex shrink-0 items-center gap-1\.5 whitespace-nowrap`\} aria-label=/g) || []).length !== 3) throw new Error("components/codemap/CodemapView.tsx: the action buttons never wrap or squeeze and keep their name");
  },
  // Meaning by form: hotspots, entry points, test files.
  meaningWire(w) {
    const C = "components/codemap/CodemapCanvas.tsx", V = "components/codemap/CodemapView.tsx";
    has(w, C, "const hot = useMemo(() => hotspots(degree), [degree]);", "hotspots from the callers");
    if ((w[C].match(/\{hotBadge\((id|f\.id)\)\}/g) || []).length !== 2) throw new Error(`${C}: rows and blocks both show their callers`);
    has(w, C, "title={t(\"{n} callers\", { n })} data-codemap-hot={level}>", "the badge says what it counts");
    has(w, C, "${heat === 2 ? \"bg-accent/[0.09]\" : heat === 1 ? \"bg-accent/[0.05]\" : \"\"}", "a file with a hotspot has a warm header");
    has(w, C, "${entry?.fns.has(id) ? ENTRY_EDGE : \"\"}", "an entry row has an accent edge");
    has(w, C, "${entry?.fns.has(f.id) ? ENTRY_EDGE : \"\"}", "and an entry block");
    has(w, C, "{isEntry && <span className=\"shrink-0 text-accent\" title={t(\"Entry point\")} data-codemap-entry-file><EntryGlyph /></span>}", "a file with an entry point says so");
    has(w, C, "n.test ? \"border-edge/70 bg-hover/60 text-dim\" : \"border-edge bg-panel\"", "a test file is muted");
    has(w, C, "{n.test && <span", "and labelled");
    if ((w[V].match(/\n {12,14}entry=\{entryOf\}\n/g) || []).length !== 2) throw new Error(`${V}: both maps (files and entry points) get the entry marks`);
    if ((w[C].match(/\{endpointChip\((id|f\.id), "/g) || []).length !== 2) throw new Error(`${C}: rows and blocks both carry their endpoint`);
    has(w, C, "{entry?.endpoints?.has(f.id)\n                  ? <div className=\"flex min-w-0 pl-[18px]\"", "a block's second line is its endpoint");
    has(w, C, "<div className=\"min-w-0 flex-1 break-all font-mono text-[12.5px]\" data-codemap-card-name>", "the hover card breaks a long name");
    has(w, C, "{f.container && <span className=\"text-dim\">{`${f.container}.`}</span>}<span className=\"font-semibold text-fg\">{f.name}</span>", "the class dim, the function bright and bold");
    has(w, C, "data-codemap-card-kind>{KIND_WORD[f.kind]}</span>", "the kind as a grey word");
    has(w, C, "<div className=\"mt-1.5 break-all px-2.5 pb-2 font-mono text-[11px]\" data-codemap-card-place>", "and a long path, instead of cutting it");
    has(w, C, "<span className=\"text-dim\">{dirOf(f.file)}</span><span className=\"text-fg\">{baseOf(f.file)}</span>", "the folder dim, the file name bright");
    has(w, C, "const dirOf = (file: string): string => file.slice(0, file.lastIndexOf(\"/\") + 1);\nconst baseOf = (file: string): string => file.slice(file.lastIndexOf(\"/\") + 1);", "folder and file name split at the last slash");
    has(w, C, "{(entry?.endpoints?.get(f.id) ?? []).map((ep) => {", "the hover card names the endpoints");
    has(w, C, "<span className=\"font-semibold\">{ep.slice(0, cut)}</span><span className=\"ml-2\">{ep.slice(cut + 1)}</span>", "the method set off by weight, not by colour");
    has(w, C, "data-codemap-card-foot>", "the counts in a foot of their own");
    has(w, "app/globals.css", "[data-codemap-canvas]:focus-visible,\n[data-codemap-canvas] :focus-visible,\n[data-codemap]:focus-visible {\n  outline: none;\n}", "a click on the map or a box in it draws no focus ring");
    has(w, V, "className=\"relative flex min-h-0 flex-1 select-none flex-col outline-none [&_input]:select-text [&_textarea]:select-text\" onKeyDown={onKey} data-codemap>", "nothing on the map can be marked, the fields can");
    has(w, C, "absolute w-max min-w-48 p-0 leading-relaxed`} style={hoverCardPlace(hover.x, hover.y, box.current?.clientWidth ?? 600)} data-codemap-card>", "the hover card is as wide as its content, placed by hoverCardPlace");
    has(w, C, "const sub = (n: MapNode) => (n.kind === \"entry\" ? n.path : n.kind === \"function\" && n.fn ? endpointOf(n.fn) : \"\");", "a block is as wide as its endpoint");
  },
  // Entering a box zooms toward it, then the new level fades in; reduced motion skips both.
  enter(w) {
    const C = "components/codemap/CodemapCanvas.tsx", S = "app/globals.css";
    has(w, C, "if ((n.kind !== \"folder\" && n.kind !== \"file\") || !el || reducedMotion()) { onEnter(n); return; }", "reduced motion (and a function) enters at once");
    has(w, C, "glideTo(centreOn({ x: p.x + s.w / 2, y: p.y + s.h / 2 }, k, r.width, r.height), ENTER_MS, () => {", "the view zooms toward the box first");
    has(w, C, "if (still) onEnter(n);", "then the level changes (not after a jump elsewhere meanwhile)");
    has(w, C, "if (entering.current) { entering.current = false; setZooming(null); }", "a press or a refit cancels the zoom");
    has(w, C, "${zooming && zooming !== n.key ? \"opacity-15\"", "the other boxes fade while it zooms");
    has(w, C, "<div key={view.level} className={`absolute inset-0 ${LEVEL_ANIM[step.current]}`}", "the new level comes in with its own animation");
    has(w, C, "if (shownLevel.current !== view.level) { step.current = levelStep(shownLevel.current, view.level);", "which way depends on where it came from");
    has(w, S, "@keyframes cb-cm-level-in { from { opacity: 0; transform: scale(0.94); }", "into a box: grows in");
    has(w, S, "@keyframes cb-cm-level-out { from { opacity: 0; transform: scale(1.06); }", "going up: shrinks in");
    has(w, S, "  .cb-cm-level-in, .cb-cm-level-out, .cb-cm-level-fade { animation: none; }", "reduced motion: no level animation");
  },
  // The minimap and the zoom bar (bottom right).
  minimapWire(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx";
    has(w, V, "minimap: v?.minimap !== false", "the minimap is on by default, and kept");
    has(w, V, "[\"minimap\", t(\"Show the minimap\"),", "the settings can hide it");
    if ((w[V].match(/minimap=\{settings\.minimap\}/g) || []).length !== 2) throw new Error(`${V}: both maps take the minimap setting`);
    has(w, C, "{minimap && view.nodes.length > 0 && (", "hidden by the setting");
    has(w, C, "onJump={(p) => { stopGlide(); setTf(centreOn(p, tfRef.current.k, pane.w, pane.h)); }}", "a press in it moves the pane there");
    has(w, C, "const mv = (ev: PointerEvent) => { if (ev.pointerId !== e.pointerId) return; if (ev.buttons === 0) up(); else at(ev.clientX, ev.clientY); };", "and dragging in it follows");
    has(w, C, "onPointerDown={press}>", "from a press in it");
    has(w, C, "seen={pane.w > 0 ? viewRect(tf, pane.w, pane.h) : null}", "the frame is the pane");
    has(w, C, "const b = boundsOf(seen ? [...rects.map((x) => x.r), seen] : rects.map((x) => x.r));", "the minimap spans the boxes and the pane (the frame stays in it)");
    has(w, C, "onClick={() => zoomBy(1 / ZOOM_STEP)}", "minus zooms out");
    has(w, C, "onClick={() => zoomBy(ZOOM_STEP)}", "plus zooms in");
    has(w, C, "glideTo(zoomAt(now, k, pane.w / 2, pane.h / 2), GLIDE_MS);", "around the pane's middle");
    has(w, C, "const now = glideGoal.current ?? tfRef.current;", "quick clicks add up (from where the running glide ends)");
    has(w, C, "if (el) glideTo(fitAll(el.getBoundingClientRect()), GLIDE_MS);", "Fit shows the whole level");
    has(w, C, "{`${Math.round(tf.k * 100)}%`}", "the zoom in percent");
    has(w, C, "setTf(zoomAt(cur, k, e.clientX - r.left, e.clientY - r.top));", "the wheel zooms the same way");
    has(w, C, "onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} data-codemap-corner={cornerHidden ? \"hidden\" : \"shown\"}>", "the corner does not pan or deselect the map");
    has(w, C, "${cornerHidden ? \"pointer-events-none opacity-0\" : \"\"}", "the corner steps aside while a sheet stands on the right");
    if (w["components/codemap/CodemapView.tsx"].split("cornerHidden={sideOpen}").length - 1 !== 2) throw new Error("both maps hide their corner beside the sheet");
    has(w, C, "if (ms <= 0 || reducedMotion()) { setTf(next); done?.(); return; }", "reduced motion jumps instead of gliding");
  },
  // Hover and arrows through the gaps.
  hoverFade(w) {
    const C = "components/codemap/CodemapCanvas.tsx";
    has(w, C, "onPointerEnter: () => hoverBox(n.key),", "hovering a box lights its arrows");
    has(w, C, "onPointerLeave: () => hoverBox(null),", "leaving restores");
    has(w, C, "if (lit !== null || !hovered || !view.nodes.some((n) => n.key === hovered)) return null;", "a selection's path wins over the hover");
    has(w, C, "return view.chain ? view.chain(hovered) : neighbourhood(edges, hovered);", "in the entry-points view the whole chain");
    has(w, C, "const fade = hood !== null && !touched && !markHit;", "other arrows fade, marked ones stay");
    has(w, C, "opacity: dim ? 0.12 : fade ? 0.06 :", "faded arrows nearly vanish");
    has(w, C, "faded(n.key, n.rows) ? \"opacity-60\"", "unrelated boxes pale slightly");
    has(w, C, "d = r ? r.d : edgePath(a, b);", "an arrow that skips columns goes through the gaps");
    has(w, C, "const cols = columnsOf(view.nodes.filter((n) => linked.has(n.key))", "the columns of the boxes with arrows (not the loose grid)");
    has(w, C, "}, [view, sizes, auto, positions]); // eslint-disable-line react-hooks/exhaustive-deps\n  const routeOf", "routes follow stored positions, not every pointer move of a drag");
    has(w, C, "const r = moving ? null : routeOf(e.key, a, b);", "a dragged box's arrows draw plain until it is dropped");
    has(w, C, "if (!inView(r ? routeBox(r, a, b, EDGE_PAD) : spanRect(a, b, EDGE_PAD))) return null;", "a routed arrow is culled by its whole route, lanes included");
    has(w, C, "<g transform={`translate(${m.x} ${m.y}) scale(${m.k})`}>{boxes}</g>", "the minimap's boxes are drawn once and only scaled on a pan");
    has(w, C, "[view, sizes, auto, positions, dragged, selection, marked]); // eslint-disable-line react-hooks/exhaustive-deps", "the minimap's boxes do not change with a pan or zoom");
  },
  // Big projects: only boxes and arrows in the pane are drawn, and zoomed far out a file box drops its rows.
  perf(w) {
    const C = "components/codemap/CodemapCanvas.tsx";
    has(w, C, "if (!inView({ x: p.x, y: p.y, w: s.w, h: s.h })) return null;", "a box outside the pane is not drawn");
    has(w, C, "const a = end(e.from, \"out\"), b = end(e.to, \"out\");\n      if (!a || !b || !inView(spanRect(a, b, EDGE_PAD))) return null;", "a row loop outside the pane is not drawn");
    has(w, C, "if (!inView({ ...spanRect(a, b, EDGE_PAD), y: -1e9, h: 2e9 })) return null;", "an arrow whose x range misses the pane is not drawn (or routed)");
    has(w, C, "const ro = new ResizeObserver(() => setPane({ w: el.clientWidth, h: el.clientHeight }));", "the pane's size follows the pane");
    has(w, C, "{!compact && n.rows.map((id) => {", "zoomed far out a file box drops its rows");
    has(w, C, "{compact && n.kind === \"file\" && n.functions > 0 && <div", "and says how many functions it holds");
    has(w, C, "const compact = tf.k < ROWS_BELOW;", "below the threshold only");
    has(w, C, "const cut = pane.w > 0 ? snapOut(viewRect(tf, pane.w, pane.h, CULL_MARGIN), CULL_MARGIN / 2 / tf.k) : null;", "the drawn part is snapped to a grid");
    has(w, C, "const seen = useMemo(() => cut, [cutKey]);", "and keeps its identity while a pan stays in the cell");
    has(w, C, "const edgeLayer = useMemo(() => edges.map(drawEdge), [edges, seen, lit, hood, markLit, onlySelected, bundled, routes, nodeBy, sizes]);", "so the arrows are not drawn again on every pan frame, but on every change they show");
    has(w, C, "          {edgeLayer}", "the memoised arrows are drawn");
  },
};
// "What depends on this?", the agent's marks with the way back into the chat, the list of unused functions.
Object.assign(SOURCE_CHECKS, {
  impactWire(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx";
    has(w, C, "const chained = useMemo(() => impact ?? (", "an open impact lights instead of the selection's own path");
    has(w, C, "onClick={() => bar.impact && onImpact(bar.impact)}", "the selection's impact button asks for its function, file or folder");
    has(w, C, "const impact = canImpact && (selNode.kind === \"file\" || selNode.kind === \"folder\") ? selNode.path : null;", "a file or folder asks by its path");
    has(w, V, "impactOf(whole, impactKey)", "over the whole project (only Tests applies), not the changed-only graph");
    has(w, V, "const shownView = mode === \"entries\" ? entries?.view ?? null : view;", "lit on the view in front");
    if ((w[V].match(/^ +impact=\{impactHi\}$/gm) || []).length !== 2) throw new Error(`${V}: both canvases get the impact`);
    has(w, V, "onClick={() => at && pick(at)} title={chain}", "an entry point of the list goes to the function it starts");
  },
  agentWire(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx", S = "components/chat/ChatStage.tsx", J = "components/chat/chatRowsJump.ts";
    has(w, S, "for (const w of writtenFiles([b])) { const rel = relativeToRoot(w.path, fileRoot, workspace.path); if (rel) list.push({ path: rel, at: i }); }", "each write tool's file, relative to the target, with the bubble that holds the call");
    has(w, S, "agentWrites={agentWrites} onShowInChat={showInChat}", "handed to the map");
    has(w, S, "    activateTab(CHAT);\n", "showing it in the chat brings the chat to the front");
    has(w, S, "showBubble(msgsRef.current, at, stickRef)", "and scrolls to the bubble");
    has(w, J, "querySelectorAll<HTMLElement>(\":scope > [data-contain]\")[i]", "the bubble by its index among the history's wrappers (live ones carry no row)");
    has(w, J, "  stickRef.current = false;\n  showTarget(target);", "stick-to-the-end lets go, or the next delta pulls back down");
    has(w, V, "agentMarks: v?.agentMarks !== false", "the setting is on by default");
    has(w, V, "graph && settings.agentMarks && agentWrites.length ? agentMarks(graph, agentWrites)", "off: no marks");
    has(w, C, "onClick={(e) => { e.stopPropagation(); onAgentJump(last); }}", "the mark goes to the latest place");
    has(w, C, "                      {agentAt(agent?.fns.get(id))}", "rows carry the mark");
    has(w, C, "{agentAt(n.kind === \"file\" ? agent?.files.get(n.path) : agentFolder(n.path))}", "file and folder boxes carry it");
  },
  unusedWire(w) {
    const V = "components/codemap/CodemapView.tsx";
    has(w, V, "unusedList(whole, unused)", "the candidates per file over the whole project");
    has(w, V, "onClick={() => setPanel((p) => (p === \"unused\" ? null : \"unused\"))}", "the count in the status line opens the list");
    has(w, V, "{t(\"Unused: {n}\", { n: unused.size })}", "with the count");
    has(w, V, "onClick={() => at && pick(at)} data-codemap-unused-row={id}", "a row focuses its function on the map");
  },
});
// Implicit calls (spec 2026-12-16, IK3): dotted arrows, generated constructors dashed with "generated · n fields", the reason in the
// card and the flow, a generated constructor's flow from its calls.
Object.assign(SOURCE_CHECKS, {
  implicitWire(w) {
    const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx", F = "components/codemap/CodemapFlow.tsx";
    has(w, C, "strokeDasharray={e.dashed ? \"5 4\" : e.implicit ? IMPLICIT_DASH : undefined}", "an implicit arrow is dotted, in the colour of the others");
    has(w, C, "export const IMPLICIT_DASH = \"0.5 3.5\";", "dots, not the dashes of callbacks");
    has(w, C, "flex-col justify-center gap-0.5 px-3 ${f.synthetic ? \"border-dashed\" : \"\"}", "a generated block has a dashed border");
    has(w, C, "{f.synthetic ? generatedWords(t, f) : t(\"{n} lines\", { n: f.lines })}", "and says generated · n fields instead of its lines");
    has(w, C, "${g.synthetic ? \"border border-dashed border-edge\" : \"\"}", "a generated row is dashed");
    has(w, C, "{g.synthetic ? t(\"generated\") : g.lines}", "and says generated instead of its lines");
    has(w, C, "{f.synthetic && <div className=\"mt-1 px-2.5 text-[11px] text-dim\" data-codemap-card-generated>{generatedWords(t, f)}</div>}", "the card says what generated it");
    has(w, C, "{reasons.get(f.id)!.map((r) => t(VIA_TEXT[r])).join(\" · \")}", "the card names why the runtime reaches it");
    if ((w[V].match(/^ +reasons=\{reasons\}$/gm) || []).length !== 2) throw new Error(`${V}: both canvases get the reasons`);
    has(w, V, "const reasons = useMemo(() => (fg ? reasonsInto(fg) : undefined), [fg]);", "on the shown graph");
    has(w, F, "{linked && reasons.has(s.target!) && <span className=\"shrink-0 font-sans text-[10px] text-dim\" data-flow-reason={reasons.get(s.target!)}>{t(VIA_TEXT[reasons.get(s.target!)!])}</span>}", "a flow step names its reason");
    has(w, F, "{why.has(x) && <span", "a neighbour chip names its reason");
    has(w, F, "if (fn.synthetic) {\n      // A generated constructor: the calls it makes, one step each (its lines are the class's).\n      const steps: FlowStep[] = generatedCalls(graph, fn.id)", "a generated constructor's flow is what it runs, not its class parsed as code");
    has(w, F, "{generatedWords(t, fn)}", "the flow's head says generated · n fields");
  },
});
const SOURCE_SABOTAGES = {
  "implicit: arrows not dotted": { file: "components/codemap/CodemapCanvas.tsx", old: "e.dashed ? \"5 4\" : e.implicit ? IMPLICIT_DASH : undefined}", fresh: "e.dashed ? \"5 4\" : undefined}", catches: "implicitWire" },
  "implicit: dotted like a callback": { file: "components/codemap/CodemapCanvas.tsx", old: "export const IMPLICIT_DASH = \"0.5 3.5\";", fresh: "export const IMPLICIT_DASH = \"5 4\";", catches: "implicitWire" },
  "implicit: a generated block solid": { file: "components/codemap/CodemapCanvas.tsx", old: "px-3 ${f.synthetic ? \"border-dashed\" : \"\"}", fresh: "px-3 ${\"\"}", catches: "implicitWire" },
  "implicit: a generated block counts lines": { file: "components/codemap/CodemapCanvas.tsx", old: "{f.synthetic ? generatedWords(t, f) : t(\"{n} lines\", { n: f.lines })}", fresh: "{t(\"{n} lines\", { n: f.lines })}", catches: "implicitWire" },
  "implicit: a row without the mark": { file: "components/codemap/CodemapCanvas.tsx", old: "{g.synthetic ? t(\"generated\") : g.lines}", fresh: "{g.lines}", catches: "implicitWire" },
  "implicit: the card without the reasons": { file: "components/codemap/CodemapCanvas.tsx", old: "{reasons.get(f.id)!.map((r) => t(VIA_TEXT[r])).join(\" · \")}", fresh: "", catches: "implicitWire" },
  "implicit: the view hands no reasons": { file: "components/codemap/CodemapView.tsx", old: "const reasons = useMemo(() => (fg ? reasonsInto(fg) : undefined), [fg]);", fresh: "const reasons = undefined;", catches: "implicitWire" },
  "implicit: the flow without the reason": { file: "components/codemap/CodemapFlow.tsx", old: "{linked && reasons.has(s.target!) && <span", fresh: "{false && <span", catches: "implicitWire" },
  "implicit: a generated constructor's flow parsed as code": { file: "components/codemap/CodemapFlow.tsx", old: "    if (fn.synthetic) {\n      // A generated constructor:", fresh: "    if (false) {\n      // A generated constructor:", catches: "implicitWire" },
  "implicit: constructions counted twice": { file: "components/codemap/CodemapFlow.tsx", old: "for (const e of [...graph.edges, ...graph.bridges]) {", fresh: "for (const e of [...graph.edges, ...graph.bridges, ...graph.edges]) {", catches: "panel" },
  "impact never lit": { file: "components/codemap/CodemapCanvas.tsx", old: "const chained = useMemo(() => impact ?? (", fresh: "const chained = useMemo(() => (", catches: "impactWire" },
  "no impact button": { file: "components/codemap/CodemapCanvas.tsx", old: "onClick={() => bar.impact && onImpact(bar.impact)}", fresh: "", catches: "impactWire" },
  "impact only for functions": { file: "components/codemap/CodemapCanvas.tsx", old: "const impact = canImpact && (selNode.kind === \"file\" || selNode.kind === \"folder\") ? selNode.path : null;", fresh: "const impact = null;", catches: "impactWire" },
  "impact over the filtered graph": { file: "components/codemap/CodemapView.tsx", old: "impactOf(whole, impactKey)", fresh: "impactOf(fg, impactKey)", catches: "impactWire" },
  "entry-points view without impact": { file: "components/codemap/CodemapView.tsx", old: "              impact={impactHi}\n", fresh: "", catches: "impactWire" },
  "impact entry goes nowhere": { file: "components/codemap/CodemapView.tsx", old: "onClick={() => at && pick(at)} title={chain}", fresh: "title={chain}", catches: "impactWire" },
  "agent writes absolute": { file: "components/chat/ChatStage.tsx", old: "const rel = relativeToRoot(w.path, fileRoot, workspace.path);", fresh: "const rel = w.path;", catches: "agentWire" },
  "shown in the chat behind the map": { file: "components/chat/ChatStage.tsx", old: "    activateTab(CHAT);\n", fresh: "", catches: "agentWire" },
  "a bubble found by its row": { file: "components/chat/chatRowsJump.ts", old: "querySelectorAll<HTMLElement>(\":scope > [data-contain]\")[i]", fresh: "querySelectorAll<HTMLElement>(\"[data-row]\")[i]", catches: "agentWire" },
  "the chat sticks to the end": { file: "components/chat/chatRowsJump.ts", old: "  stickRef.current = false;\n  showTarget(target);", fresh: "  showTarget(target);", catches: "agentWire" },
  "agent marks off by default": { file: "components/codemap/CodemapView.tsx", old: "agentMarks: v?.agentMarks !== false", fresh: "agentMarks: v?.agentMarks === true", catches: "agentWire" },
  "agent marks ignore the setting": { file: "components/codemap/CodemapView.tsx", old: "graph && settings.agentMarks && agentWrites.length", fresh: "graph && agentWrites.length", catches: "agentWire" },
  "the mark goes nowhere": { file: "components/codemap/CodemapCanvas.tsx", old: "onClick={(e) => { e.stopPropagation(); onAgentJump(last); }}", fresh: "onClick={(e) => e.stopPropagation()}", catches: "agentWire" },
  "rows without the agent's mark": { file: "components/codemap/CodemapCanvas.tsx", old: "                      {agentAt(agent?.fns.get(id))}\n", fresh: "", catches: "agentWire" },
  "unused list over the filtered graph": { file: "components/codemap/CodemapView.tsx", old: "unusedList(whole, unused)", fresh: "unusedList(fg, unused)", catches: "unusedWire" },
  "unused rows go nowhere": { file: "components/codemap/CodemapView.tsx", old: "onClick={() => at && pick(at)} data-codemap-unused-row={id}", fresh: "data-codemap-unused-row={id}", catches: "unusedWire" },
  "no hotspots": { file: "components/codemap/CodemapCanvas.tsx", old: "const hot = useMemo(() => hotspots(degree), [degree]);", fresh: "const hot = useMemo(() => new Map<string, 1 | 2>(), []);", catches: "meaningWire" },
  "rows without their callers": { file: "components/codemap/CodemapCanvas.tsx", old: "                      {hotBadge(id)}\n", fresh: "", catches: "meaningWire" },
  "a cold header": { file: "components/codemap/CodemapCanvas.tsx", old: "${heat === 2 ? \"bg-accent/[0.09]\" : heat === 1 ? \"bg-accent/[0.05]\" : \"\"}", fresh: "", catches: "meaningWire" },
  "entry rows plain": { file: "components/codemap/CodemapCanvas.tsx", old: "${entry?.fns.has(id) ? ENTRY_EDGE : \"\"}", fresh: "", catches: "meaningWire" },
  "entry files plain": { file: "components/codemap/CodemapCanvas.tsx", old: "{isEntry && <span", fresh: "{false && <span", catches: "meaningWire" },
  "test files loud": { file: "components/codemap/CodemapCanvas.tsx", old: "n.test ? \"border-edge/70 bg-hover/60 text-dim\" : \"border-edge bg-panel\"", fresh: "\"border-edge bg-panel\"", catches: "meaningWire" },
  "entry marks never handed over": { file: "components/codemap/CodemapView.tsx", old: "\n            entry={entryOf}\n", fresh: "\n", catches: "meaningWire" },
  "entry points without the entry marks": { file: "components/codemap/CodemapView.tsx", old: "\n              entry={entryOf}\n", fresh: "\n", catches: "meaningWire" },
  "map ring on click": { file: "app/globals.css", old: "[data-codemap-canvas]:focus-visible,\n", fresh: "", catches: "meaningWire" },
  "box ring on click": { file: "app/globals.css", old: "[data-codemap-canvas] :focus-visible,\n", fresh: "", catches: "meaningWire" },
  "map text can be marked": { file: "components/codemap/CodemapView.tsx", old: "flex-1 select-none flex-col outline-none", fresh: "flex-1 flex-col outline-none", catches: "meaningWire" },
  "map fields cannot be marked": { file: "components/codemap/CodemapView.tsx", old: "outline-none [&_input]:select-text", fresh: "outline-none", catches: "meaningWire" },
  "hover card of fixed width": { file: "components/codemap/CodemapCanvas.tsx", old: "absolute w-max min-w-48 p-0", fresh: "absolute w-72 p-0", catches: "meaningWire" },
  "hover card cuts the path": { file: "components/codemap/CodemapCanvas.tsx", old: "mt-1.5 break-all px-2.5 pb-2 font-mono text-[11px]\" data-codemap-card-place", fresh: "mt-1.5 truncate px-2.5 pb-2 font-mono text-[11px]\" data-codemap-card-place", catches: "meaningWire" },
  "hover card cuts the name": { file: "components/codemap/CodemapCanvas.tsx", old: "\"min-w-0 flex-1 break-all font-mono text-[12.5px]\" data-codemap-card-name", fresh: "\"min-w-0 flex-1 truncate font-mono text-[12.5px]\" data-codemap-card-name", catches: "meaningWire" },
  "hover card: class as bright as the name": { file: "components/codemap/CodemapCanvas.tsx", old: "<span className=\"text-dim\">{`${f.container}.`}</span>", fresh: "<span>{`${f.container}.`}</span>", catches: "meaningWire" },
  "hover card: file name split at the first slash": { file: "components/codemap/CodemapCanvas.tsx", old: "file.slice(file.lastIndexOf(\"/\") + 1);\n", fresh: "file.slice(file.indexOf(\"/\") + 1);\n", catches: "meaningWire" },
  "hover card: endpoint method coloured apart": { file: "components/codemap/CodemapCanvas.tsx", old: "<span className=\"font-semibold\">{ep.slice(0, cut)}</span>", fresh: "<span className=\"font-semibold text-emerald-400\">{ep.slice(0, cut)}</span>", catches: "meaningWire" },
  "rows without their endpoint": { file: "components/codemap/CodemapCanvas.tsx", old: "                      {endpointChip(id, \"max-w-[60%] text-[10px]\")}\n", fresh: "", catches: "meaningWire" },
  "blocks too narrow for their endpoint": { file: "components/codemap/CodemapCanvas.tsx", old: "n.kind === \"function\" && n.fn ? endpointOf(n.fn) : \"\");", fresh: "\"\");", catches: "meaningWire" },
  "zooms with reduced motion": { file: "components/codemap/CodemapCanvas.tsx", old: "|| !el || reducedMotion()) { onEnter(n); return; }", fresh: "|| !el) { onEnter(n); return; }", catches: "enter" },
  "enters without zooming": { file: "components/codemap/CodemapCanvas.tsx", old: "cancelOpen(); if (n.enterable || n.kind === \"function\") enterBox(n);", fresh: "cancelOpen(); if (n.enterable || n.kind === \"function\") onEnter(n);", catches: "panel" },
  "zoom never enters": { file: "components/codemap/CodemapCanvas.tsx", old: "if (still) onEnter(n);", fresh: "void still;", catches: "enter" },
  "zoom stuck after a press": { file: "components/codemap/CodemapCanvas.tsx", old: "if (entering.current) { entering.current = false; setZooming(null); }", fresh: "", catches: "enter" },
  "others stay while zooming": { file: "components/codemap/CodemapCanvas.tsx", old: "${zooming && zooming !== n.key ? \"opacity-15\"", fresh: "${false ? \"opacity-15\"", catches: "enter" },
  "new level without animation": { file: "components/codemap/CodemapCanvas.tsx", old: "className={`absolute inset-0 ${LEVEL_ANIM[step.current]}`}", fresh: "className=\"absolute inset-0\"", catches: "enter" },
  "level direction never computed": { file: "components/codemap/CodemapCanvas.tsx", old: "step.current = levelStep(shownLevel.current, view.level);", fresh: "step.current = \"jump\";", catches: "enter" },
  "going up grows in too": { file: "app/globals.css", old: "@keyframes cb-cm-level-out { from { opacity: 0; transform: scale(1.06); }", fresh: "@keyframes cb-cm-level-out { from { opacity: 0; transform: scale(0.94); }", catches: "enter" },
  "level animates with reduced motion": { file: "app/globals.css", old: "  .cb-cm-level-in, .cb-cm-level-out, .cb-cm-level-fade { animation: none; }\n", fresh: "", catches: "enter" },
  "minimap off by default": { file: "components/codemap/CodemapView.tsx", old: "minimap: v?.minimap !== false", fresh: "minimap: v?.minimap === true", catches: "minimapWire" },
  "minimap setting not offered": { file: "components/codemap/CodemapView.tsx", old: "[\"minimap\", t(\"Show the minimap\"),", fresh: "[\"fullNames\", t(\"Show the minimap\"),", catches: "minimapWire" },
  "entries map ignores the minimap setting": { file: "components/codemap/CodemapView.tsx", old: "              minimap={settings.minimap}\n", fresh: "", catches: "minimapWire" },
  "minimap despite the setting": { file: "components/codemap/CodemapCanvas.tsx", old: "{minimap && view.nodes.length > 0 && (", fresh: "{view.nodes.length > 0 && (", catches: "minimapWire" },
  "minimap click does nothing": { file: "components/codemap/CodemapCanvas.tsx", old: "setTf(centreOn(p, tfRef.current.k, pane.w, pane.h));", fresh: "void p;", catches: "minimapWire" },
  "minimap drag not followed": { file: "components/codemap/CodemapCanvas.tsx", old: "if (ev.buttons === 0) up(); else at(ev.clientX, ev.clientY); };", fresh: "up(); };", catches: "minimapWire" },
  "minimap not pressable": { file: "components/codemap/CodemapCanvas.tsx", old: "onPointerDown={press}>", fresh: ">", catches: "minimapWire" },
  "minimap frame can leave it": { file: "components/codemap/CodemapCanvas.tsx", old: "const b = boundsOf(seen ? [...rects.map((x) => x.r), seen] : rects.map((x) => x.r));", fresh: "const b = boundsOf(rects.map((x) => x.r));", catches: "minimapWire" },
  "minimap frame without the pane": { file: "components/codemap/CodemapCanvas.tsx", old: "seen={pane.w > 0 ? viewRect(tf, pane.w, pane.h) : null}", fresh: "seen={null}", catches: "minimapWire" },
  "minus zooms in": { file: "components/codemap/CodemapCanvas.tsx", old: "onClick={() => zoomBy(1 / ZOOM_STEP)}", fresh: "onClick={() => zoomBy(ZOOM_STEP)}", catches: "minimapWire" },
  "zoom buttons around the corner": { file: "components/codemap/CodemapCanvas.tsx", old: "zoomAt(now, k, pane.w / 2, pane.h / 2)", fresh: "zoomAt(now, k, 0, 0)", catches: "minimapWire" },
  "quick zoom clicks get lost": { file: "components/codemap/CodemapCanvas.tsx", old: "const now = glideGoal.current ?? tfRef.current;", fresh: "const now = tfRef.current;", catches: "minimapWire" },
  "fit does nothing": { file: "components/codemap/CodemapCanvas.tsx", old: "if (el) glideTo(fitAll(el.getBoundingClientRect()), GLIDE_MS);", fresh: "void el;", catches: "minimapWire" },
  "zoom shown as a factor": { file: "components/codemap/CodemapCanvas.tsx", old: "{`${Math.round(tf.k * 100)}%`}", fresh: "{tf.k}", catches: "minimapWire" },
  "the corner peeks out under the sheet": { file: "components/codemap/CodemapCanvas.tsx", old: "${cornerHidden ? \"pointer-events-none opacity-0\" : \"\"}", fresh: "", catches: "minimapWire" },
  "a press on the corner pans": { file: "components/codemap/CodemapCanvas.tsx", old: "onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} data-codemap-corner={cornerHidden ? \"hidden\" : \"shown\"}>", fresh: "data-codemap-corner>", catches: "minimapWire" },
  "glides with reduced motion": { file: "components/codemap/CodemapCanvas.tsx", old: "if (ms <= 0 || reducedMotion()) {", fresh: "if (ms <= 0) {", catches: "minimapWire" },
  "hover lights nothing": { file: "components/codemap/CodemapCanvas.tsx", old: "onPointerEnter: () => hoverBox(n.key),", fresh: "", catches: "hoverFade" },
  "hover stays after leaving": { file: "components/codemap/CodemapCanvas.tsx", old: "onPointerLeave: () => hoverBox(null),", fresh: "", catches: "hoverFade" },
  "hover beats the selection": { file: "components/codemap/CodemapCanvas.tsx", old: "if (lit !== null || !hovered ||", fresh: "if (!hovered ||", catches: "hoverFade" },
  "hover fades marked arrows": { file: "components/codemap/CodemapCanvas.tsx", old: "const fade = hood !== null && !touched && !markHit;", fresh: "const fade = hood !== null && !touched;", catches: "hoverFade" },
  "hover does not fade arrows": { file: "components/codemap/CodemapCanvas.tsx", old: "opacity: dim ? 0.12 : fade ? 0.06 :", fresh: "opacity: dim ? 0.12 : false ? 0.06 :", catches: "hoverFade" },
  "hover keeps boxes": { file: "components/codemap/CodemapCanvas.tsx", old: "faded(n.key, n.rows) ? \"opacity-60\"", fresh: "false ? \"opacity-60\"", catches: "hoverFade" },
  "arrows straight across boxes": { file: "components/codemap/CodemapCanvas.tsx", old: "d = r ? r.d : edgePath(a, b);", fresh: "d = edgePath(a, b);", catches: "hoverFade" },
  "routes around the loose grid": { file: "components/codemap/CodemapCanvas.tsx", old: "view.nodes.filter((n) => linked.has(n.key))", fresh: "view.nodes", catches: "hoverFade" },
  "routes rebuilt on every drag move": { file: "components/codemap/CodemapCanvas.tsx", old: "}, [view, sizes, auto, positions]); // eslint-disable-line react-hooks/exhaustive-deps\n  const routeOf", fresh: "}, [view, sizes, auto, positions, dragged]); // eslint-disable-line react-hooks/exhaustive-deps\n  const routeOf", catches: "hoverFade" },
  "a dragged box's arrows routed": { file: "components/codemap/CodemapCanvas.tsx", old: "const r = moving ? null : routeOf(e.key, a, b);", fresh: "const r = routeOf(e.key, a, b);", catches: "hoverFade" },
  "a route culled by its ends": { file: "components/codemap/CodemapCanvas.tsx", old: "inView(r ? routeBox(r, a, b, EDGE_PAD) : spanRect(a, b, EDGE_PAD))", fresh: "inView(spanRect(a, b, EDGE_PAD))", catches: "hoverFade" },
  "minimap boxes redrawn per pan": { file: "components/codemap/CodemapCanvas.tsx", old: "[view, sizes, auto, positions, dragged, selection, marked]); // eslint-disable-line react-hooks/exhaustive-deps", fresh: "[view, sizes, auto, positions, dragged, selection, marked, tf]); // eslint-disable-line react-hooks/exhaustive-deps", catches: "hoverFade" },
  "arrows drawn again on every pan frame": { file: "components/codemap/CodemapCanvas.tsx", old: "const seen = useMemo(() => cut, [cutKey]);", fresh: "const seen = cut;", catches: "perf" },
  "arrows stale after a pan": { file: "components/codemap/CodemapCanvas.tsx", old: "[edges, seen, lit, hood, markLit, onlySelected, bundled, routes, nodeBy, sizes]", fresh: "[edges, lit, hood, markLit, onlySelected, bundled, routes, nodeBy, sizes]", catches: "perf" },
  "arrows stale after a hover": { file: "components/codemap/CodemapCanvas.tsx", old: "[edges, seen, lit, hood, markLit,", fresh: "[edges, seen, lit, markLit,", catches: "perf" },
  "culling not snapped": { file: "components/codemap/CodemapCanvas.tsx", old: "snapOut(viewRect(tf, pane.w, pane.h, CULL_MARGIN), CULL_MARGIN / 2 / tf.k)", fresh: "viewRect(tf, pane.w, pane.h, CULL_MARGIN)", catches: "perf" },
  "every box drawn": { file: "components/codemap/CodemapCanvas.tsx", old: "if (!inView({ x: p.x, y: p.y, w: s.w, h: s.h })) return null;", fresh: "", catches: "perf" },
  "every row-loop arrow drawn": { file: "components/codemap/CodemapCanvas.tsx", old: "const a = end(e.from, \"out\"), b = end(e.to, \"out\");\n      if (!a || !b || !inView(spanRect(a, b, EDGE_PAD))) return null;", fresh: "const a = end(e.from, \"out\"), b = end(e.to, \"out\");\n      if (!a || !b) return null;", catches: "perf" },
  "every arrow routed and drawn": { file: "components/codemap/CodemapCanvas.tsx", old: "      if (!inView({ ...spanRect(a, b, EDGE_PAD), y: -1e9, h: 2e9 })) return null;\n", fresh: "", catches: "perf" },
  "culled without a margin": { file: "components/codemap/CodemapCanvas.tsx", old: "viewRect(tf, pane.w, pane.h, CULL_MARGIN), CULL_MARGIN / 2", fresh: "viewRect(tf, pane.w, pane.h), CULL_MARGIN / 2", catches: "perf" },
  "rows at every zoom": { file: "components/codemap/CodemapCanvas.tsx", old: "{!compact && n.rows.map((id) => {", fresh: "{n.rows.map((id) => {", catches: "perf" },
  "a compact box says nothing": { file: "components/codemap/CodemapCanvas.tsx", old: "{compact && n.kind === \"file\" && n.functions > 0 && <div", fresh: "{false && <div", catches: "perf" },
  "VIEWS without CODEMAP": { file: "lib/chat-tabs.ts", old: "export const VIEWS = [FILES, BROWSER, TERMINAL, CODEMAP] as const;", fresh: "export const VIEWS = [FILES, BROWSER, TERMINAL] as const;", catches: "view" },
  "no icon": { file: "components/chat/ChatTabBar.tsx", old: "[CODEMAP]: CodemapIcon", fresh: "[CODEMAP]: FolderIcon", catches: "view" },
  "no German-named view": { file: "components/chat/ChatTabBar.tsx", old: "a === CODEMAP ? t(\"Code map\")", fresh: "a === CODEMAP ? \"Code map\"", catches: "view" },
  "code area under the map": { file: "components/chat/chatTabs.ts", old: " && !mapVisible;", fresh: ";", catches: "stage" },
  "header measured after paint on a tab switch": { file: "components/chat/ChatStage.tsx", old: "  }, [codeFront, chatTabs.mapVisible, chatTabs.tabView.kind]);", fresh: "  }, [codeFront, chatTabs.tabView.kind]);", catches: "stage" },
  "stage without the map": { file: "components/chat/ChatStage.tsx", old: "{chatTabs.mapMounted && (", fresh: "{false && (", catches: "stage" },
  "title row over the map": { file: "components/chat/ChatStage.tsx", old: "chatTabs.tabView.kind || chatTabs.mapVisible ? null", fresh: "chatTabs.tabView.kind ? null", catches: "stage" },
  "jump to every target": { file: "components/chat/ChatCodeArea.tsx", old: "jump: tabs.jump && targetEqual(tabs.jump.target, z) ? tabs.jump : null,", fresh: "jump: tabs.jump,", catches: "jump" },
  "CodePane ignores the jump": { file: "components/CodePane.tsx", old: "void openFile(j.path, { from: { line: j.line, character: j.character } }, true);", fresh: "void openFile(j.path, undefined, true);", catches: "jump" },
  "command also outside the chat": { file: "components/code/codemap-command.ts", old: " && Boolean(k.view.dom.closest(\"[data-chat-code]\"))", fresh: "", catches: "command" },
  "command not registered": { file: "components/chat/chatTabs.ts", old: "\nregisterCodemapCommand();", fresh: "\n", catches: "command" },
  "polling while hidden": { file: "components/codemap/codemapData.ts", old: "if (!apiBase || !visible) return;", fresh: "if (!apiBase) return;", catches: "data" },
  "the hook does not ask shouldAsk": { file: "components/codemap/codemapData.ts", old: "if (!shouldAsk({ visible: true, shown: shownRef.current(), hasGraph: graphRef.current !== null })) return;", fresh: "", catches: "data" },
  "the hook does not ask wantGraph": { file: "components/codemap/codemapData.ts", old: "if (!wantGraph(loaded.current, s, asked, Date.now() - graphAt.current)) return;", fresh: "", catches: "data" },
  "graph not spaced while indexing": { file: "components/codemap/codemapData.ts", old: "        graphAt.current = Date.now();\n", fresh: "", catches: "data" },
  "no flush on unmount": { file: "components/codemap/codemapData.ts", old: "clearTimeout(saveTimer.current); flush(); }, [flush]);", fresh: "clearTimeout(saveTimer.current); }, [flush]);", catches: "data" },
  "the hook writes without takePatch": { file: "components/codemap/codemapData.ts", old: "const t = takePatch(syncRef.current);", fresh: "const t = { patch: syncRef.current.pending, next: syncRef.current };", catches: "data" },
  "a box body drags the box": { file: "components/codemap/CodemapCanvas.tsx", old: "const drag = !!(n && opts?.handle && e.button === 0 && !space.current", fresh: "const drag = !!(n && e.button === 0 && !space.current", catches: "gesture" },
  "the middle button ignored": { file: "components/codemap/CodemapCanvas.tsx", old: "if (e.button !== 0 && e.button !== 1) return;", fresh: "if (e.button !== 0) return;", catches: "gesture" },
  "pointercancel not heard": { file: "components/codemap/CodemapCanvas.tsx", old: "window.addEventListener(\"pointercancel\", cancel);", fresh: "", catches: "gesture" },
  "a stuck gesture pans on": { file: "components/codemap/CodemapCanvas.tsx", old: "if (ev.pointerType === \"mouse\" && ev.buttons === 0) { end(false); return; }", fresh: "", catches: "gesture" },
  "pointer capture on the pressed element": { file: "components/codemap/CodemapCanvas.tsx", old: "box.current?.focus({ preventScroll: true });\n    stopGesture.current?.();", fresh: "(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);\n    box.current?.focus({ preventScroll: true });\n    stopGesture.current?.();", catches: "gesture" },
  "a layout reload clears every drag": { file: "components/codemap/CodemapCanvas.tsx", old: "useEffect(() => { setDragged({}); }, [view.level]);", fresh: "useEffect(() => { setDragged({}); }, [view.level, positions]);", catches: "gesture" },
  "the dragged box snaps back": { file: "components/codemap/CodemapCanvas.tsx", old: "setDragged((d) => (k && d[k] ? { [k]: d[k] }", fresh: "setDragged((d) => (false ? { [k]: d[k] }", catches: "gesture" },
  "a kept pan refitted": { file: "components/codemap/CodemapCanvas.tsx", old: "const fitFor = useRef<string | null>(kept && kept.seq === center.seq ? `${view.level}|${center.seq}` : null);", fresh: "const fitFor = useRef<string | null>(null);", catches: "gesture" },
  "pan lost after the flow diagram": { file: "components/codemap/CodemapView.tsx", old: "memo={canvasMemo}\n            marked={marked}\n            onlySelected={settings.onlySelected}\n            markedEdges={settings.markedEdges}\n            movable={settings.movable}\n            fullNames={settings.fullNames}\n            onMark={toggleMark}\n          />", fresh: "\n            marked={marked}\n            onlySelected={settings.onlySelected}\n            markedEdges={settings.markedEdges}\n            movable={settings.movable}\n            fullNames={settings.fullNames}\n            onMark={toggleMark}\n          />", catches: "gesture" },
  "entries with the changed-only cut": { file: "components/codemap/CodemapView.tsx", old: "graph && mode === \"entries\" ? entriesView(filterGraph(graph, { ...filters, changedOnly: false }), groups, filters)", fresh: "graph && mode === \"entries\" ? entriesView(filterGraph(graph, filters), groups, filters)", catches: "entriesWire" },
  "entries read the files view's positions": { file: "components/codemap/CodemapView.tsx", old: "if (k.startsWith(\"e:\")) o[k.slice(2)] = p;", fresh: "o[k] = p;", catches: "entriesWire" },
  "entries write into the files view": { file: "components/codemap/CodemapView.tsx", old: "onMove={(key, p) => patch({ positions: { [`e:${key}`]: p } })}", fresh: "onMove={(key, p) => patch({ positions: { [key]: p } })}", catches: "entriesWire" },
  "entries reset clears the files view": { file: "components/codemap/CodemapView.tsx", old: "data.reset(entries.view.nodes.filter((n) => n.saved).map((n) => `e:${n.key}`))", fresh: "data.reset(entries.view.nodes.filter((n) => n.saved).map((n) => n.key))", catches: "entriesWire" },
  "a focus request stays in the entries view": { file: "components/codemap/CodemapView.tsx", old: "setModeRaw(\"files\");", fresh: "", catches: "entriesWire" },
  "the canvas lights only direct arrows": { file: "components/codemap/CodemapCanvas.tsx", old: "chained ? chained.edges :", fresh: "false ? chained.edges :", catches: "entriesWire" },
  "a click opens no panel": { file: "components/codemap/CodemapCanvas.tsx", old: "if (n.kind === \"function\" && n.fn) openSoon(n.fn);", fresh: "", catches: "panel" },
  "a row click opens no panel": { file: "components/codemap/CodemapCanvas.tsx", old: "down(e, n, { click: () => { onSelect(id, quiet ? { solo: true } : undefined); openSoon(id); } });", fresh: "down(e, n, { click: () => onSelect(id, quiet ? { solo: true } : undefined) });", catches: "panel" },
  "a double-click keeps the pending panel": { file: "components/codemap/CodemapCanvas.tsx", old: "cancelOpen(); if (n.enterable || n.kind === \"function\") enterBox(n);", fresh: "if (n.enterable || n.kind === \"function\") enterBox(n);", catches: "panel" },
  "the panel always wide": { file: "components/codemap/CodemapView.tsx", old: "setFlow([id]); setFlowWide(wide); }, []);", fresh: "setFlow([id]); setFlowWide(true); }, []);", catches: "panel" },
  "an empty-map click keeps the sheet": { file: "components/codemap/CodemapView.tsx", old: "    if (k === null) { setFlow(null); setPanel(", fresh: "    if (k === null) { setPanel(", catches: "panel" },
  "the sheet dims and blocks the map": { file: "components/codemap/CodemapView.tsx", old: "className=\"pointer-events-none absolute inset-x-3 bottom-10 top-[52px] z-30 flex justify-end\"", fresh: "className=\"absolute inset-0 z-30 flex justify-end bg-black/35\"", catches: "panel" },
  "Escape keeps the sheet": { file: "components/codemap/CodemapView.tsx", old: "if (e.key === \"Escape\") { e.stopPropagation(); closeFlow(); }", fresh: "if (e.key === \"Escape\") { e.stopPropagation(); }", catches: "panel" },
  "the edge unclamped": { file: "components/codemap/CodemapView.tsx", old: "w = Math.round(Math.min(max, Math.max(SHEET_MIN, w0 + (x0 - ev.clientX))));", fresh: "w = Math.round(w0 + (x0 - ev.clientX));", catches: "panel" },
  "base choice stays local": { file: "components/codemap/CodemapView.tsx", old: "setBaseWish(b); void data.setBase(b).then(", fresh: "setBaseWish(b); void Promise.resolve(true).then(", catches: "base" },
  "base shown ignores the server": { file: "components/codemap/CodemapView.tsx", old: "baseWish ?? data.graph?.changed.spec ?? { kind: \"auto\" };", fresh: "baseWish ?? { kind: \"auto\" };", catches: "base" },
  "a ref with dots sent": { file: "components/codemap/CodemapView.tsx", old: " && !refDraft.includes(\"..\");", fresh: ";", catches: "base" },
  "band label scales with the map": { file: "components/codemap/CodemapCanvas.tsx", old: "<div className=\"absolute left-0 top-1/2 h-0 w-0\" style={{ transform: `scale(${1 / tf.k})` }}>", fresh: "<div className=\"absolute left-0 top-1/2 h-0 w-0\">", catches: "header" },
  "band label back inside the strip": { file: "components/codemap/CodemapCanvas.tsx", old: "absolute right-0 top-0 flex -translate-y-1/2", fresh: "absolute left-0 top-0 flex -translate-y-1/2", catches: "header" },
  "fit cuts off the band names": { file: "components/codemap/CodemapCanvas.tsx", old: "const next = { k, x: lead + (r.width - lead - (x1 - x0) * k) / 2 - x0 * k,", fresh: "const next = { k, x: (r.width - (x1 - x0) * k) / 2 - x0 * k,", catches: "header" },
  "no branch after the band name": { file: "components/codemap/CodemapView.tsx", old: "bandBranch={(k) => (k === EXTERNAL_BAND ? null : graph?.changed.branches[k] ?? graph?.changed.branches[\"\"] ?? null)}", fresh: "bandBranch={() => null}", catches: "header" },
  "rescan button does nothing": { file: "components/codemap/CodemapView.tsx", old: "onClick={() => void data.rescan()}", fresh: "onClick={() => undefined}", catches: "header" },
  "boxes move despite the setting": { file: "components/codemap/CodemapCanvas.tsx", old: " && latest.current.movable);", fresh: ");", catches: "header" },
  "moving off by default": { file: "components/codemap/CodemapView.tsx", old: "movable: v?.movable !== false", fresh: "movable: v?.movable === true", catches: "header" },
  "a quiet click lights the path": { file: "components/codemap/CodemapCanvas.tsx", old: "const pathSel = solo ? null : shownSel;", fresh: "const pathSel = shownSel;", catches: "quiet" },
  "a quiet click is a plain one": { file: "components/codemap/CodemapCanvas.tsx", old: "latest.current.onSelect(n.key, quiet ? { solo: true } : undefined);", fresh: "latest.current.onSelect(n.key);", catches: "quiet" },
  "Ctrl-click on the Mac": { file: "components/codemap/CodemapCanvas.tsx", old: "(IS_MAC ? e.metaKey : e.ctrlKey)", fresh: "(e.metaKey || e.ctrlKey)", catches: "quiet" },
  "all connections despite the setting": { file: "components/codemap/CodemapCanvas.tsx", old: "if (onlySelected && !on && !markHit) return null;", fresh: "", catches: "settings" },
  "marked connections hidden by the setting": { file: "components/codemap/CodemapCanvas.tsx", old: "if (onlySelected && !on && !markHit) return null;", fresh: "if (onlySelected && !on) return null;", catches: "settings" },
  "a marked box lights only its own lines": { file: "components/codemap/CodemapCanvas.tsx", old: "const path = view.chain ? view.chain(k)?.edges : touching(edges, k);", fresh: "const path = touching(edges, k);", catches: "settings" },
  "marked paths without the setting": { file: "components/codemap/CodemapCanvas.tsx", old: "if (!markedEdges || !marked?.size) return null;", fresh: "if (!marked?.size) return null;", catches: "settings" },
  "marked connections not red": { file: "components/codemap/CodemapCanvas.tsx", old: ": markHit ? \"var(--color-danger)\" : \"var(--color-dim)\"", fresh: ": \"var(--color-dim)\"", catches: "settings" },
  "marked connections paled": { file: "components/codemap/CodemapCanvas.tsx", old: "const dim = lit !== null && !on && !markHit;", fresh: "const dim = lit !== null && !on;", catches: "settings" },
  "loading graph while paused": { file: "components/codemap/CodemapView.tsx", old: " || data.status?.state === \"paused\" ? (", fresh: " ? (", catches: "loading" },
  "no loading graph": { file: "components/codemap/CodemapView.tsx", old: "<CodemapLoading text={st.text} done={data.status?.done ?? null} total={data.status?.total ?? null} />", fresh: "<div>{st.text}</div>", catches: "loading" },
  "no bar during a rescan": { file: "components/codemap/CodemapView.tsx", old: "{indexing ? <IndexBar done={data.status?.done ?? null} total={data.status?.total ?? null} className=\"w-16\" />", fresh: "{indexing ? null", catches: "loading" },
  "base switch without a spinner": { file: "components/codemap/CodemapView.tsx", old: "{basePending && baseNow.kind === kind\n", fresh: "{false && baseNow.kind === kind\n", catches: "base" },
  "base switch says nothing": { file: "components/codemap/CodemapView.tsx", old: "{basePending && (\n                  <div", fresh: "{false && (\n                  <div", catches: "base" },
  "base switch never pending": { file: "components/codemap/CodemapView.tsx", old: "const basePending = !!baseWish && (baseWish.kind !== \"ref\" || !!baseWish.ref);", fresh: "const basePending = false;", catches: "base" },
  "half ref choice spins forever": { file: "components/codemap/CodemapView.tsx", old: "(baseWish.kind !== \"ref\" || !!baseWish.ref)", fresh: "true", catches: "base" },
  "refused base keeps spinning": { file: "components/codemap/CodemapView.tsx", old: "void data.setBase(b).then((ok) => { if (!ok) setBaseWish((w) => (w === b ? null : w)); });", fresh: "void data.setBase(b);", catches: "base" },
  "old unknown-base warning while pending": { file: "components/codemap/CodemapView.tsx", old: "{!basePending && data.graph && !data.graph.changed.ok && <div", fresh: "{data.graph && !data.graph.changed.ok && <div", catches: "base" },
  "status line silent on base switch": { file: "components/codemap/CodemapView.tsx", old: ": basePending && <IndexBar done={null} total={null} className=\"w-16\" />}", fresh: ": null}", catches: "base" },
  "reduced motion spins the ring": { file: "app/globals.css", old: "  .cb-cm-spin { animation: none; }\n", fresh: "", catches: "base" },
  "path swaps hard": { file: "components/codemap/CodemapView.tsx", old: ": withLeaving(c, crumbsNow)));", fresh: ": crumbsNow.map((x) => ({ ...x, leaving: false }))));", catches: "loading" },
  "new crumbs pop in": { file: "components/codemap/CodemapView.tsx", old: "useRef<number | null>(grow ? 0 : null);", fresh: "useRef<number | null>(null);", catches: "loading" },
  "crumbs keyed by content again": { file: "components/codemap/CodemapView.tsx", old: "].map((item, n) => ({ key: `c:${n}`, item }))", fresh: "].map((item, n) => ({ key: `c:${n}:${item.label}`, item }))", catches: "loading" },
  "glide from a stale width": { file: "components/codemap/CodemapView.tsx", old: "    const ro = new ResizeObserver(() => { if (!e.style.width) resting.current = e.getBoundingClientRect().width; });\n    ro.observe(e);", fresh: "    const ro = new ResizeObserver(() => undefined);", catches: "loading" },
  "left crumbs keep their width": { file: "components/codemap/CodemapView.tsx", old: "const to = leaving ? 0 : e.getBoundingClientRect().width;", fresh: "const to = e.getBoundingClientRect().width;", catches: "loading" },
  "left crumbs never go": { file: "components/codemap/CodemapView.tsx", old: "return c.filter((x) => !x.leaving); }), CRUMB_OUT_MS);", fresh: "return c; }), CRUMB_OUT_MS);", catches: "loading" },
  "reduced motion keeps left crumbs": { file: "components/codemap/CodemapView.tsx", old: "{ if (leaving) e.style.display = \"none\"; return; }", fresh: "{ return; }", catches: "loading" },
  "bar overflows": { file: "components/codemap/CodemapView.tsx", old: "Math.min(1, Math.max(0, done / total))", fresh: "done / total", catches: "loading" },
  "reduced motion hides the arrows": { file: "app/globals.css", old: ".cb-cm-edge { animation: none; stroke-dashoffset: 0; }", fresh: ".cb-cm-edge { animation: none; }", catches: "loading" },
  "full names ignored by the canvas": { file: "components/codemap/CodemapCanvas.tsx", old: "fullNames ? { rows: n.rows.map(rowName) } : null", fresh: "null", catches: "settings" },
  "sizes not redone when full names flip": { file: "components/codemap/CodemapCanvas.tsx", old: "}, [view, fns, fullNames, entry]);", fresh: "}, [view, fns, entry]);", catches: "settings" },
  "full names on by default": { file: "components/codemap/CodemapView.tsx", old: "fullNames: v?.fullNames === true", fresh: "fullNames: v?.fullNames !== false", catches: "settings" },
  "entries map without full names": { file: "components/codemap/CodemapView.tsx", old: "              fullNames={settings.fullNames}\n", fresh: "", catches: "settings" },
  "settings not kept": { file: "components/codemap/CodemapView.tsx", old: "try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); }", fresh: "try { void SETTINGS_KEY; }", catches: "settings" },
  "a right-click shows the browser menu": { file: "components/codemap/CodemapCanvas.tsx", old: "onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); if (onAsk) openMenu(e, n.key, n.key, n.kind === \"function\" ? n.fn ?? null : null); else onMark?.(n.key); },", fresh: "", catches: "marks" },
  "the menu's mark entry marks nothing": { file: "components/codemap/CodemapCanvas.tsx", old: "onClick={() => { onMark?.(menu.mark); setMenu(null); }} data-codemap-menu-mark>", fresh: "onClick={() => setMenu(null)} data-codemap-menu-mark>", catches: "marks" },
  "a mark without outline": { file: "components/codemap/CodemapCanvas.tsx", old: "outline-2 outline-offset-2 outline-danger", fresh: "", catches: "marks" },
  "a mark never lifted": { file: "components/codemap/CodemapView.tsx", old: "if (next.has(k)) next.delete(k); else next.add(k);", fresh: "next.add(k);", catches: "marks" },
  "marks not kept": { file: "components/codemap/CodemapView.tsx", old: "try { localStorage.setItem(markKey, JSON.stringify([...next])); }", fresh: "try { void markKey; }", catches: "marks" },
  "marks shared by all projects": { file: "components/codemap/CodemapView.tsx", old: "const markKey = `${MARK_KEY}:${projectIdOf(target) ?? \"\"}:${target.instance ?? \"\"}`;", fresh: "const markKey = MARK_KEY;", catches: "marks" },
  "both on a narrow pane": { file: "components/codemap/CodemapFlow.tsx", old: "const shown: FlowPane = pane === \"both\" && !bothFits ? \"flow\" : pane;", fresh: "const shown: FlowPane = pane;", catches: "panel" },
  "a foreign selection lights the chain": { file: "components/codemap/CodemapCanvas.tsx", old: "const pathSel = solo ? null : shownSel;", fresh: "const pathSel = solo ? null : selection;", catches: "entriesWire" },
  "the switch drops the selection": { file: "components/codemap/CodemapView.tsx", old: "setCenter((c) => ({ seq: c.seq + 1, key: selection }));", fresh: "setSelection(null);", catches: "entriesWire" },
  "unsaved nodes stacked at false": { file: "components/codemap/CodemapCanvas.tsx", old: "(n.saved ? positions[n.key] : undefined) ?? auto[n.key]", fresh: "(n.saved && positions[n.key]) ?? auto[n.key]", catches: "entriesWire" },
  "a NaN fit applied": { file: "components/codemap/CodemapCanvas.tsx", old: "if (Number.isFinite(next.x) && Number.isFinite(next.y) && Number.isFinite(next.k)) setTf(next);", fresh: "setTf(next);", catches: "entriesWire" },
  "the canvas ignores bands": { file: "components/codemap/CodemapCanvas.tsx", old: "if (view.bandOf) {", fresh: "if (false) {", catches: "entriesWire" },
  "the view keeps a vanished level": { file: "components/codemap/CodemapView.tsx", old: "const ok = existingLevel(fg, level);", fresh: "const ok = level;", catches: "fallback" },
  "a read file loads again on every click": { file: "components/codemap/CodemapFlow.tsx", old: "  if (source.key !== wantKey) setSource({ key: wantKey, text: fn ? sourceNow(target, fn.file, graph?.version ?? null) : null, error: null });", fresh: "  if (source.key !== wantKey) setSource({ key: wantKey, text: null, error: null });", catches: "fallback" },
  "texts never kept": { file: "components/codemap/CodemapFlow.tsx", old: "p.then((text) => { TEXTS.set(k, text); }, () => SOURCES.delete(k));", fresh: "p.catch(() => SOURCES.delete(k));", catches: "fallback" },
  "code swaps hard": { file: "components/codemap/CodemapFlow.tsx", old: "<div className=\"cb-cm-swap\" data-codemap-swap=\"code\">", fresh: "<div data-codemap-swap=\"code\">", catches: "fallback" },
  "grey ground fades again": { file: "components/codemap/CodemapFlow.tsx", old: "      <div className=\"flex min-h-0 flex-1\">", fresh: "      <div key={fn.id} className=\"cb-cm-swap flex min-h-0 flex-1\">", catches: "fallback" },
  "fade from nothing": { file: "app/globals.css", old: "from { opacity: 0.35; }", fresh: "from { opacity: 0; }", catches: "fallback" },
  "flow panel remounts per function": { file: "components/codemap/CodemapView.tsx", old: "<CodemapFlow t={t}", fresh: "<CodemapFlow key={flow.join(\">\")} t={t}", catches: "fallback" },
  "old file text shown for another file": { file: "components/codemap/CodemapFlow.tsx", old: "  if (source.key !== wantKey) setSource(", fresh: "  if (false) setSource(", catches: "fallback" },
  "marks carry over": { file: "components/codemap/CodemapFlow.tsx", old: "if (markFor !== id) { setMarkFor(id); setHoverMark(null); setPinned(null); }", fresh: "", catches: "fallback" },
  "width observes a stale root": { file: "components/codemap/CodemapFlow.tsx", old: "}, [root]);", fresh: "}, []);", catches: "fallback" },
  "narrow head keeps the labels": { file: "components/codemap/CodemapView.tsx", old: "<span className=\"hidden @min-[1320px]/cmhead:inline\">{t(\"Rescan\")}</span>", fresh: "{t(\"Rescan\")}", catches: "fallback" },
  "action buttons wrap": { file: "components/codemap/CodemapView.tsx", old: "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`} aria-label={t(\"Rescan\")}", fresh: "inline-flex items-center gap-1.5`} aria-label={t(\"Rescan\")}", catches: "fallback" },
  "open in code without a name": { file: "components/codemap/CodemapFlow.tsx", old: "title={t(\"Open in code\")} aria-label={t(\"Open in code\")} data-codemap-open-code>", fresh: "data-codemap-open-code>", catches: "fallback" },
  "empty code pane while loading": { file: "components/codemap/CodemapFlow.tsx", old: "aria-label={t(\"Loading…\")}><CodeSkeleton /></div>", fresh: "aria-label={t(\"Loading…\")} />", catches: "fallback" },
  "flow loading as text": { file: "components/codemap/CodemapFlow.tsx", old: " data-codemap-flow-loading>", fresh: ">", catches: "fallback" },
  "reduced motion fades the panel": { file: "app/globals.css", old: "  .cb-cm-swap, .cb-cm-pulse { animation: none; }\n", fresh: "", catches: "fallback" },
  "the source error shown raw": { file: "components/codemap/CodemapFlow.tsx", old: "t(\"Could not read the file.\")", fresh: "source.error", catches: "fallback" },
};

test("(2) wiring: + menu, stage, jump to the position, editor command, polling", () => {
  for (const [name, check] of Object.entries(SOURCE_CHECKS)) {
    try { check(WIRES); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  }
});

test("(2) counter-tests on the wiring: every sabotage is caught", () => {
  const missed = [];
  for (const [name, s] of Object.entries(SOURCE_SABOTAGES)) {
    assert.equal(WIRES[s.file].split(s.old).length - 1, 1, `sabotage "${name}" is stale`);
    let red = false;
    try { SOURCE_CHECKS[s.catches]({ ...WIRES, [s.file]: WIRES[s.file].replace(s.old, s.fresh) }); } catch { red = true; }
    if (!red) missed.push(name);
  }
  assert.deepEqual(missed, []);
});

// ── (3) German pairs ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(3) every t(\"...\") key of the code map has its German pair", () => {
  const de = read("lib", "i18n-de.ts");
  const dir = path.join(webDir, "src", "components", "codemap");
  const texts = fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
  const keys = new Set();
  for (const s of texts) for (const m of s.matchAll(/\bt\("((?:[^"\\]|\\.)+)"/g)) keys.add(JSON.parse(`"${m[1]}"`));
  keys.add("Show on Code Map");
  // The status line's sentences come from lib/codemap-sync.ts (computed keys): every one has its pair too.
  for (const k of Object.values(REAL.sync.REASON_TEXT)) keys.add(k);
  for (const m of SRC.sync.matchAll(/key: "((?:[^"\\]|\\.)+)"/g)) keys.add(JSON.parse(`"${m[1]}"`));
  keys.add(REAL.sync.UNKNOWN_REASON);
  // the reasons of implicit calls (lib/codemap.ts VIA_TEXT, computed keys)
  for (const k of Object.values(REAL.map.VIA_TEXT)) keys.add(k);
  assert.ok(keys.size > 30, `the anchor found the keys (${keys.size})`);
  const missing = [...keys].filter((k) => !de.includes(`  ${JSON.stringify(k)}: "`));
  assert.deepEqual(missing, [], "German pairs");
  assert.ok(de.includes("  \"Code map\": \"Codekarte\","), "the view is called Codekarte");
  assert.ok(read("components", "code", "codemap-command.ts").includes("title: \"Show on Code Map\","), "the command's title is the key above");
});
