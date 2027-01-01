import { directDownload, DownloadError } from "./directDownload";
import { lstat } from "node:fs/promises";
import { ipcMain, shell, type BrowserWindow } from "electron";
import type { Catalog } from "./catalog";
import type { Library } from "./library";
import { CopyError } from "./offlineFiles";
import { localCopies, transfer, type Transfer } from "./transfer";

export function desktopTransfers(
  win: BrowserWindow,
  catalog: Catalog,
  current: () => Library | undefined,
) {
  let active: AbortController | undefined;
  ipcMain.handle("transfer", async (event, id: unknown, action: Transfer) => {
    const library = current();
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      !library?.drive ||
      library.id !== id ||
      active
    )
      return "Drive unavailable or another transfer is running.";
    const controller = new AbortController();
    active = controller;
    try {
      await transfer(catalog, library, action, controller.signal, (value) =>
        event.sender.send("transfer-progress", value),
      );
      return "";
    } catch (error) {
      if (controller.signal.aborted)
        return "Stopped. Completed copies were kept.";
      return error instanceof CopyError
        ? error.message
        : "Transfer failed. Check the drive and local disk space.";
    } finally {
      active = undefined;
    }
  });
  ipcMain.on("stop-transfer", (event) => {
    if (event.senderFrame === win.webContents.mainFrame) active?.abort();
  });
  win.on("closed", () => active?.abort());

  let downloading: AbortController | undefined;
  ipcMain.handle("download-model", async (event, id: unknown, url: unknown) => {
    const library = current();
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      !library?.drive ||
      library.id !== id ||
      typeof url !== "string" ||
      library.synology ||
      downloading
    )
      return "Download unavailable.";
    const controller = new AbortController();
    downloading = controller;
    try {
      if (!(await library.drive.check()))
        return "Reconnect the network drive first.";
      const inbox = library.drive.inbox;
      await inbox.checkFolder();
      await directDownload(inbox.folder, url, controller.signal);
      return "";
    } catch (error) {
      if (controller.signal.aborted) return "Download stopped.";
      return error instanceof DownloadError
        ? error.message
        : "Download failed. Check the link and the network drive.";
    } finally {
      downloading = undefined;
    }
  });
  ipcMain.on("stop-download", (event) => {
    if (event.senderFrame === win.webContents.mainFrame) downloading?.abort();
  });
  win.on("closed", () => downloading?.abort());

  ipcMain.handle("local-copies", async (event, id: unknown, path: unknown) => {
    const library = current();
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      !library?.drive ||
      library.id !== id ||
      typeof path !== "string"
    )
      return [];
    return localCopies(catalog, library, path);
  });

  ipcMain.handle("reveal-copy", async (event, id: unknown, path: unknown) => {
    const library = current();
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      !library?.drive ||
      library.id !== id ||
      typeof path !== "string"
    )
      return false;
    const copies = library.drive.copies;
    if (!path) {
      if (!(await lstat(copies.root)).isDirectory()) return false;
      return (await shell.openPath(copies.root)) === "";
    }
    const file = await copies.find(path);
    if (!file) return false;
    shell.showItemInFolder(file);
    return true;
  });
}
