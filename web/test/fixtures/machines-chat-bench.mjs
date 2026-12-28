// The coding chats of chat-bench.mjs behind a gateway, with the machines of machines-world.mjs: where a chat works, as a person sees and changes it.
//   at(check, { own, copies, chats, projects, shell, more })   → a case for `cases`; check(s, w, h): the pane, the world, and what is done and looked at
import { run } from "./chat-bench.mjs";
import { copyOf, grant, machinesWorld, ownMachine, SHOP } from "./machines-world.mjs";

export const PLACE = "components/machines/chatPlace.tsx", MOVE = "components/machines/MoveChat.tsx", NOTICE = "components/machines/MachineNotice.tsx", PROGRAM = "components/machines/MachineProgram.tsx", FOLDER = "components/machines/FolderChoice.tsx", MENU = "components/chat/ChatInstanceChoice.tsx", STORE = "lib/machines-store.ts";
export const allowed = (more = {}) => ownMachine({ grants: [grant("workspace", "w1", "Shop")], ...more });

/** The chat pane with a world of machines. `check(s, w, h)`. */
export const at = (check, { own = [allowed()], copies = [], chats = { A: { projectId: "p1" } }, projects = SHOP.projects, shell, more = () => {} } = {}) => async (replace) => {
  const w = machinesWorld({ own, copies });
  await run((s, b) => {
    const q = (sel) => b.doc.querySelector(sel), see = (sel) => b.until(() => q(sel), sel);
    return check(s, w, {
      b, q, see, press: async (sel) => { await b.until(() => q(sel) && !q(sel).disabled, `${sel} can be pressed`); b.click(q(sel)); },
      menu: async () => b.click(await see("[data-chat-instance]")), gone: (sel) => b.until(() => !q(sel), `${sel} is gone`),
      label: () => q("[data-chat-instance]").textContent, event: (e) => b.stream("/api/events").emit(e), notice: () => q("[data-machine-notice]")?.textContent ?? "",
      sent: (method, re) => w.seen.filter((x) => x.method === method && re.test(x.path)),
    });
  }, { chats, projects, gateway: true, prepare: (b) => { w.serve(b); if (shell) b.w.cbaseShell = { machine: shell(w) }; more(b, w); } })(replace);
};
export const inCopy = (more = {}) => ({ chats: { A: { projectId: "p1", instance: "machine-c1" } }, copies: [copyOf("c1", "m1", { chatId: "A", chats: [{ id: "A", title: "Chat A" }], ...more })] });
/** The projects of the shop, the first of them with a copy beside its main instance. */
export const withCopy = () => SHOP.projects.map((p) => (p.id === "p1" ? { ...p, instance: { converted: true, identifier: "p1/main", state: "ready", copies: [{ identifier: "p1/copy-dev", state: "ready", copyState: "ready" }] } } : p));
/** An app that connects this machine as m1 when `connect` is through; `then(w)`: what the servers know after that. */
export const appThatConnects = (then, { wait = Promise.resolve() } = {}) => (w) => {
  let id = null;
  return { status: async () => ({ id, server: "http://localhost" }), connect: async () => { await wait; id = "m1"; then(w); }, allow: async () => {} };
};
