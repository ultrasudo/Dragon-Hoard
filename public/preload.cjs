const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  choose: () => ipcRenderer.invoke("choose"),
});
