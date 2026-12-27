// What the runs on a machine have in common, whoever thinks: a CLI there (run.js, agent.js) or the loop on this server (engine-run.js).
import { T } from "../i18n.js";
import * as store from "../store.js";

/** What goes into the running process `child` names the paths of the machine, and only what lies there. An input that names something else waits
 *  with its sender; `arrived` is called when it could go. */
export function translating(child, files, { away, chatId, arrived = () => {} }) {
  for (const way of ["cbaseInject", "controlCbase"]) {
    const into = child[way];
    if (typeof into !== "function") continue;
    child[way] = (text, o) => {
      if (files.has(text)) return into.call(child, files.named(text), o);
      if (!away()) files.bring(text).then(arrived, (e) => console.warn(`[machine] ${chatId}: files of a message did not arrive: ${e?.message || e}`));
      return false;
    };
  }
}

/** The service there crashed, and it cannot prove whose the processes are that may be left: nothing begins beside them, and nobody should wonder what the
 *  chat waits for. `run`: { chatId, inst } */
export function endUnproved({ chatId, inst }) {
  const name = store.getMachine(inst.machineId)?.name || inst.machineId;
  store.addMessage(chatId, "hint", T`Something this turn started may still be running on ${name}. The chat goes on when it has ended there; Stop ends the wait.`);
}
export const diskFull = ({ chatId }) => { store.addMessage(chatId, "hint", T("The disk of the connected machine is full. The chat waits there and goes on when there is room.")); };
