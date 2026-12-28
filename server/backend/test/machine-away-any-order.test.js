// At most one place of a copy is worked in at any time, whatever happens in whatever order (machines/away.js, "AT MOST ONE PLACE"). Three chats of one copy live through a random but
// repeatable row of events: the machine goes and comes, minutes pass, messages, stops, the archive and back, the word of a person for either place, a new start of the
// watch. Every turn makes a commit in the folder it works in. The whole time somebody looks who works where, and in the end every one of these commits is still there.
//
// CBASE_TEST_SEED=<number> runs one row alone. SABOTAGE of machines/away.js (seen red): quiet() → true: "the copy was changed under a turn". With `closed` never set a row does not come to its end.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import test from "node:test";
import { AGAIN_MS, awayAgain, onTheMove, watchAway } from "../electron/server/machines/away.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, alive, withAway } from "./machine-away-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git } from "./machine-code-bench.mjs";

const EVENTS = 40;
/** mulberry32 */
const numbers = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };

/** Looks between any two steps of this process who works where → { stop(), seen: [what was wrong], both(): how often somebody worked there, and here } */
function watch(b, history) {
  const seen = [], count = [0, 0];
  let over = false;
  const at = () => { try { return execFileSync("git", ["-C", b.dir, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
  const state = () => `${fs.readFileSync(`${b.dir}/.git/HEAD`, "utf8")} ${fs.statSync(`${b.dir}/.git/logs/HEAD`).size}`;
  let last = state(), wrong = "";
  const look = () => {
    if (over) return;
    const { away } = b.copy().about, folder = away?.folder && real(away.folder);
    // Of there what this server knows: a process that was given up may still be alive, and is ended before anything else happens. Of here every CLI that lives in the folder.
    const there = store.listActiveRuns().filter((r) => r.machineCopy === b.copyId && running.has(r.chatId)).map((r) => r.chatId.slice(0, 4));
    const here = folder ? b.server.orders().filter((o) => real(o.cwd) === folder && alive(o.pid)).map((o) => `order ${o.n}`) : [];
    if (there.length) count[0]++;
    if (here.length) count[1]++;
    const say = (what) => { if (wrong !== what) seen.push(`${what}, after ${history.length}: ${history.at(-1)}`); wrong = what; };
    if (there.length && here.length) say(`turns in both places: ${there} | ${here}`);
    else wrong = "";
    // The folder there changes only while nobody works in either place. The turns of this test commit in the folder they are in, and say so.
    const now = state();
    if (now !== last && !b.madeThere.has(at()) && (there.length || here.length)) seen.push(`the copy was changed under a turn: ${there} | ${here}, after ${history.length}: ${history.at(-1)}`);
    last = now;
    setImmediate(() => setTimeout(look, 0));
  };
  look();
  return { seen, count, stop: () => { over = true; } };
}

async function live(b, seed) {
  const next = numbers(seed), one = (list) => list[Math.floor(next() * list.length)];
  const chats = [b.here.id, (await b.beside("codex")).id, (await b.beside("claude")).id];
  const history = [], commits = new Set(), worked = new Set(), opened = new Set();
  b.madeThere = new Set();
  const looks = watch(b, history);
  let made = 0;
  /** Every order that stands at its gate does its work: one commit in the folder it is in. */
  const work = () => {
    for (const [side, name] of [[b, "there"], [b.server, "here"]]) for (const o of side.orders()) {
      const key = `${name} ${o.n}`;
      if (worked.has(key) || opened.has(key) || !alive(o.pid)) continue;
      worked.add(key);
      const dir = name === "there" ? b.dir : o.cwd;
      if (name === "there" ? !fs.existsSync(dir) : !fs.existsSync(`${dir}/.git`)) continue;
      const file = `work-${++made}.txt`;
      const oid = commit(dir, file, `${key}\n`);
      commits.add(oid);
      if (name === "there") b.madeThere.add(oid);
    }
  };
  const orders = () => b.orders().length + b.server.orders().length;
  const open = (all = false) => { for (const [side, name] of [[b, "there"], [b.server, "here"]]) for (const o of side.orders()) { const key = `${name} ${o.n}`; if (!opened.has(key) && (all || next() < 0.7)) { work(); opened.add(key); side.open(o.n); } } };
  const ask = async (...a) => { const r = await b.ask(...a); assert.ok(r.status < 500, `${a[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r; };
  const events = {
    goes: () => machineOnline(MACHINE) && b.goes(), comes: () => !machineOnline(MACHINE) && b.comes(),
    away: () => b.clock.pass(AWAY_MS), back: () => b.clock.pass(BACK_MS), later: () => b.clock.pass(AGAIN_MS),
    say: () => ask("POST", `/api/chats/${one(chats)}/message`, { text: `Message ${history.length}` }),
    // … and it is taken up, or waits for something: only then the next event.
    talk: async () => {
      const id = one(chats), ran = running.has(id), before = orders();
      await ask("POST", `/api/chats/${id}/message`, { text: `Message ${history.length}` });
      if (!ran) await waitForTruthy(() => !running.has(id) || orders() > before, "it has begun, or waits");
    },
    open: () => open(), work: () => work(),
    stop: () => ask("POST", `/api/chats/${one(chats)}/stop`, {}),
    archive: () => ask("PUT", `/api/chats/${one(chats)}/archive`, { archived: true }),
    restore: async () => { for (const c of chats) if (store.getChat(c).archivedAt) await ask("PUT", `/api/chats/${c}/archive`, { archived: false }); },
    server: () => (b.copy().about.away ? ask("POST", `/api/chats/${one(chats)}/place`, { place: "server" }) : null),
    machine: () => { const c = one(chats); return b.at(c) === null && b.copy().about.away ? ask("POST", `/api/chats/${c}/place`, { place: MACHINE }) : null; },
    restart: () => { watchAway()(); b.ends.push(watchAway()); awayAgain(); },
  };
  const often = [...Object.keys(events), "goes", "goes", "comes", "comes", "away", "away", "back", "back", "open", "open", "talk", "talk", "talk", "talk", "restore"];
  for (let n = 0; n < EVENTS; n++) {
    const name = one(often);
    history.push(name);
    await events[name]();
    if (next() < 0.5) await b.quiet(); else for (let i = Math.floor(next() * 40); i > 0; i--) await new Promise((r) => setImmediate(r));
    work();
  }
  // To the end: everybody finishes, the machine is there, and it is chosen, so that also who went too often goes back.
  if (!machineOnline(MACHINE)) await b.comes();
  await events.restore();
  const idle = () => { open(true); return !running.size && !onTheMove(b.copyId); };
  await waitForTruthy(idle, "nobody works any more");
  const goes = () => (b.copy().about.away?.chats || []).filter((c) => !store.chatWorktree(c)?.stays);
  while (goes().length) {
    if (b.copy().about.away.paused) await events.machine.call(null); // may meet one that is not of them: then once more
    for (const c of goes()) if (b.copy().about.away?.paused) await ask("POST", `/api/chats/${c}/place`, { place: MACHINE });
    b.clock.pass(AGAIN_MS + BACK_MS);
    await waitForTruthy(() => idle() && (!goes().length || b.clock.waits().some((ms) => ms > 0 && ms <= AGAIN_MS)), "the way back has come to its end");
  }
  looks.stop();
  const story = `seed ${seed}: ${history.join(" ")}`;
  assert.deepEqual(looks.seen, [], story);
  // Nothing anybody has made is lost: it is on a branch of the copy, or of the project here.
  const kept = new Set([b.dir, b.project].flatMap((dir) => git(dir, "rev-list", "--all").split("\n")));
  assert.deepEqual([...commits].filter((oid) => !kept.has(oid)), [], story);
  return { made, story, count: looks.count };
}

const seeds = process.env.CBASE_TEST_SEED ? [Number(process.env.CBASE_TEST_SEED)] : [1, 2, 3, 4, 5, 6];
for (const seed of seeds) test(`three chats of one copy through a random row of events, seed ${seed}: one place at a time, and no work is lost`, () => withAway(async (b) => {
  b.ends = [];
  try {
    const { made, story, count } = await live(b, seed);
    console.log(`# ${made} commits, seen at work there ${count[0]} times, here ${count[1]}; ${story}`);
  } finally { for (const end of b.ends) end(); }
}));
