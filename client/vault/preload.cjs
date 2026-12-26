// Preload of the vault window (vault.html), sandboxed. Two functions and nothing of Electron: a question to the main process, which checks
// the sender and knows the list of what may be asked (window.js, vault.js), and the news from there.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cbaseVault", {
  call: (action, args) => ipcRenderer.invoke("cbase:vault:call", action, args),
  onEvent: (cb) => { ipcRenderer.on("cbase:vault:event", (_ev, event, data) => cb(event, data)); },
});
