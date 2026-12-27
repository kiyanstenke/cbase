// Preload of the window for connected machines (page.html), sandboxed. Two functions and nothing of Electron: a question to the main process, which checks
// the sender and knows the list of what may be asked (../machine.js, desk.js), and the news from there.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cbaseMachine", {
  call: (action, args) => ipcRenderer.invoke("cbase:machine:call", action, args),
  onEvent: (cb) => { ipcRenderer.on("cbase:machine:event", (_ev, event, data) => cb(event, data)); },
});
