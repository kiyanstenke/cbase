// The settings of the open workspace and its deletion (components/WorkspaceSettings.tsx, the gear of the rail, lib/workspace-gone.ts), the
// Coding page and the notices MOUNTED (fixtures/component-bench.mjs):
//   · the gear stands in the rail with an open workspace, also where its overview cannot be read; it opens name and contents, and renames
//   · the deletion names what goes, waits for the typed name, and sends the files only when ticked; what exists only here is read first,
//     in the folder and not only in the projects, and what could not be read is said; a folder that stays says why
//   · what was read is what is deleted: read again with every change of a chat, nothing goes before the newest question is answered, the mark
//     of the reading goes with the request, and a refusal shows what it is now
//   · what the deletion ends itself is said before; what stayed on the server is said afterwards, until it is closed
//   · what holds it up is named, leads to its chat, and is read again when a run ends; a refusal is shown and the state read again; an answer
//     that got lost is no failure once the workspace is gone
//   · afterwards another workspace is open, or the invitation to create one; any other window leaves by itself and says so, also when it
//     missed the event; a window with another workspace only loses the entry; what was remembered for it is forgotten, nothing else
// The works and the sabotages (in memory, each on its own caught by its work) stand in fixtures/workspace-settings-works.mjs; the sabotages run in
// the three files beside this one.
//
// Run:  node --test web/test/workspace-settings.test.mjs
import { test } from "node:test";
import { CASES, everyPart } from "./fixtures/workspace-settings-works.mjs";

for (const [name, [check]] of Object.entries(CASES)) test(name, () => check());
everyPart(test);
