// Where the services on a connected machine listen: at once when they begin, and as long as they run, because a server may open its ports late or open more
// of them. What others in the network can reach is told once per port.
//
//   look(e)            goes on until the service `e` (services.js) has ended · hear(e, bytes): what it says; a port in it is looked at right away
//   portsSaid(text)    the ports a text names as addresses of this machine
//   setWatched(o)      services.js: { runs(e), changed(e), containers(e) → the running containers it brought along, exposed(e, [{ port, program }]) }
//
// WHOSE A PORT IS. The machine names every port its process and the children of it listen on, also those nobody has said or stored; a port somebody else listens
// on, such as a database the service only mentions, is none of its own. With Compose Docker listens in place of the service, so there the ports of the model
// count, and for a command that started containers itself what Docker has published for them.
import { machineOnline, operate } from "./channel.js";

/** `everyMs` for `times` rounds, until it listens where it should; then every `laterMs`. Tests change them. */
export const WATCH = { everyMs: 2_000, times: 90, laterMs: 30_000 };
const SAID = 20; // so many ports of what it says are looked at
const LOCAL = /^(127\.|::1$|localhost$|::ffff:127\.)/;
const COLOR = /\u001b\[[0-9;?]*[A-Za-z]/g; // eslint-disable-line no-control-regex

let watched = null;
export const setWatched = (o) => { watched = o; };

export const portsSaid = (text) => [...new Set([...text.replace(COLOR, "").matchAll(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|\*):(\d{2,5})\b/g)].map((m) => Number(m[1])))].filter((p) => p > 0 && p < 65_536).slice(0, SAID);

export function hear(e, bytes) {
  const text = (e.tail || "") + bytes.toString("latin1");
  e.tail = text.slice(-100); // an address may lie across two pieces
  const news = portsSaid(text).filter((p) => !e.said.has(p)).slice(0, SAID - e.said.size);
  for (const p of news) e.said.add(p);
  if (news.length) e.wake?.();
}

const pause = (e, ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); e.wake = () => { clearTimeout(t); resolve(); }; });
export async function look(e) {
  for (let i = 0; watched.runs(e); i++) {
    const heard = e.said.size;
    let found = false;
    if (machineOnline(e.inst.machineId)) try { found = await round(e); } catch { /* it is away now, or cannot say: asked again */ }
    if (e.said.size === heard && watched.runs(e)) await pause(e, i < WATCH.times && !found ? WATCH.everyMs : WATCH.laterMs);
  }
}

/** → does it listen on all ports it is to listen on? */
async function round(e) {
  const containers = await watched.containers(e);
  const ports = [...new Set([...e.ports, ...e.said])];
  let listeners = [];
  // The key asks for everything of its process; an older service of the machine does not know it and answers about the ports alone.
  if (ports.length || !e.compose) ({ listeners } = await operate(e.inst.machineId, "ports", { ports, ...(e.compose ? {} : { key: e.key }) }));
  if (!watched.runs(e)) return true;
  const published = containers.flatMap((c) => c.ports.map(({ port, open }) => ({ port, open, program: c.name })));
  const mine = [
    ...listeners.filter((l) => e.compose || l.own !== false).map(({ port, address, program }) => ({ port, open: !LOCAL.test(address), program })),
    ...published,
  ];
  const has = (port) => mine.some((l) => l.port === port);
  const listened = has(e.listened) ? e.listened : [e.service.port, ...e.said].find(has) ?? mine[0]?.port ?? e.listened;
  const open = [...new Map(mine.filter((l) => l.open).map(({ port, program }) => [port, { port, program }])).values()].sort((a, b) => a.port - b.port);
  const alike = listened === e.listened && JSON.stringify(open) === JSON.stringify(e.exposed);
  Object.assign(e, { listened, exposed: open });
  if (!alike) watched.changed(e);
  const news = open.filter((o) => !e.told.has(o.port));
  for (const o of news) e.told.add(o.port);
  if (news.length) watched.exposed(e, news);
  return mine.length > 0 && e.ports.every(has);
}
