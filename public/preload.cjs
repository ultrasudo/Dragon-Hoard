const { contextBridge, ipcRenderer } = require("electron");
// The startup notice can arrive before React mounts.
let latestUpdate;
let updateListener;
ipcRenderer.on("update-ready", (_event, update) => {
  latestUpdate = update;
  updateListener?.(update);
});

contextBridge.exposeInMainWorld("desktop", {
  onUpdate: (notify) => {
    updateListener = notify;
    if (latestUpdate) notify(latestUpdate);
    return () => {
      if (updateListener === notify) updateListener = undefined;
    };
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
  localCopies: (id, path) => ipcRenderer.invoke("local-copies", id, path),
  reveal: (id, path) => ipcRenderer.invoke("reveal-copy", id, path),
  layout: () => ipcRenderer.invoke("layout"),
  saveLayout: (value) => ipcRenderer.invoke("save-layout", value),
  connectSynology: (location, auth) =>
    ipcRenderer.invoke("connect-synology", location, auth),
  disconnectSynology: (id) => ipcRenderer.invoke("disconnect-synology", id),
  choose: (network) => ipcRenderer.invoke("choose", network),
});
