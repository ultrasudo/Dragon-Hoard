const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  openSource: (url) => ipcRenderer.invoke("open-source", url),
  layout: () => ipcRenderer.invoke("layout"),
  saveLayout: (value) => ipcRenderer.invoke("save-layout", value),
  choose: () => ipcRenderer.invoke("choose"),
});
