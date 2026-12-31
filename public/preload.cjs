const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  onUpdate: (notify) => {
    const listener = () => notify();
    ipcRenderer.on("update-ready", listener);
    return () => ipcRenderer.removeListener("update-ready", listener);
  },
  restartForUpdate: () => ipcRenderer.invoke("restart-for-update"),
  downloadModel: (id, url) => ipcRenderer.invoke("download-model", id, url),
  stopDownload: () => ipcRenderer.send("stop-download"),
  openSource: (url) => ipcRenderer.invoke("open-source", url),
  copyBraveFolder: () => ipcRenderer.invoke("copy-brave-folder"),
  transfer: async (id, action, report) => {
    const listener = (_event, value) => report(value);
    ipcRenderer.on("transfer-progress", listener);
    try {
      return await ipcRenderer.invoke("transfer", id, action);
    } finally {
      ipcRenderer.removeListener("transfer-progress", listener);
    }
  },
  stopTransfer: () => ipcRenderer.send("stop-transfer"),
  reveal: (id, path) => ipcRenderer.invoke("reveal-copy", id, path),
  layout: () => ipcRenderer.invoke("layout"),
  saveLayout: (value) => ipcRenderer.invoke("save-layout", value),
  choose: (network) => ipcRenderer.invoke("choose", network),
});
