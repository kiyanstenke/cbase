// Preload of the chip (chip.html), sandboxed: what to draw comes in, how large it is and what was pressed goes out. chip.js checks the sender.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cbaseChip", {
  onShow: (cb) => { ipcRenderer.on("cbase:chip:show", (_ev, what) => cb(what)); },
  size: (n, width, height) => ipcRenderer.send("cbase:chip:size", n, width, height),
  act: (n, what) => ipcRenderer.send("cbase:chip:act", n, what),
});
