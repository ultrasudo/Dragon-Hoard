const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  openSource: (url) => ipcRenderer.invoke("open-source", url),
  choose: () => ipcRenderer.invoke("choose"),
});
