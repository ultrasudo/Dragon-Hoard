import { desktopTransfers } from "./desktopTransfers";
import { parseLayout } from "./layout";
import { sourceLink } from "./assetDetails";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { Catalog } from "./catalog";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  session,
  shell,
} from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { once } from "node:events";
import {
  Synology,
  SynologyError,
  type SynologyLocation,
  type SynologyAuth,
} from "./synology";
import { Library } from "./library";
import { synologyTransport } from "./synologyTransport";
import { createApp } from "./http";
import {
  installedVersion,
  updateNotes,
  type DesktopUpdate,
} from "./updateNotes";

async function start() {
  // Use Chromium's system networking without sharing the gallery's session,
  // cookies or local authorization header with the NAS.
  function synologyClient(location: SynologyLocation) {
    const network = session.fromPartition("synology", { cache: false });
    return new Synology(location, synologyTransport(network));
  }
  const lastLibrary = join(app.getPath("userData"), "last-library.txt");
  const cache = join(app.getPath("userData"), "Network");
  // Existing last-library.txt files contain a plain local path.
  const saved = await readFile(lastLibrary, "utf8").catch(() => "");
  const root = process.env.HOARD_NETWORK_ROOT
    ? "network:" + process.env.HOARD_NETWORK_ROOT
    : (process.env.HOARD_ROOT ?? saved);
  let library: Library | undefined;
  try {
    if (root.startsWith("network:"))
      library = Library.network(root.slice("network:".length), cache);
    else if (root.startsWith("synology:"))
      library = Library.synology(
        synologyClient(JSON.parse(root.slice("synology:".length))),
        cache,
      );
    else if (root) library = await Library.open(root);
  } catch {
    console.warn("Could not restore the last library.");
  }
  const authorization = "Bearer " + randomUUID();
  const catalog = new Catalog(join(app.getPath("userData"), "catalog.sqlite"));
  const server = createApp(() => library, authorization, catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Local server unavailable");
  const origin = "http://127.0.0.1:" + address.port;
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 540,
    backgroundColor: "#131517",
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
    },
  });
  win.webContents.session.webRequest.onBeforeSendHeaders(
    (details, callback) => {
      if (new URL(details.url).origin === origin)
        details.requestHeaders.Authorization = authorization;
      callback({ requestHeaders: details.requestHeaders });
    },
  );
  desktopTransfers(win, catalog, () => library);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  // The loopback server uses a random port, so browser storage changes on restart.
  const preferences = join(app.getPath("userData"), "layout.json");
  let pending: Promise<void> = Promise.resolve();
  ipcMain.handle("layout", async (event) => {
    if (event.senderFrame !== win.webContents.mainFrame)
      throw new Error("Invalid request");
    const data = await readFile(preferences, "utf8").catch(() => "null");
    return parseLayout(JSON.parse(data));
  });
  ipcMain.handle("save-layout", (event, value: unknown) => {
    if (event.senderFrame !== win.webContents.mainFrame)
      throw new Error("Invalid request");
    const text = JSON.stringify(parseLayout(value));
    const save = pending.then(() => writeFile(preferences, text));
    pending = save.catch(() => {});
    return save;
  });
  ipcMain.handle("open-source", async (event, value: unknown) => {
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      typeof value !== "string"
    )
      throw new Error("Invalid request");
    const link = sourceLink(value);
    if (!link) throw new Error("Expected an HTTP or HTTPS source");
    await shell.openExternal(link);
  });
  ipcMain.handle("copy-brave-folder", (event) => {
    if (event.senderFrame !== win.webContents.mainFrame)
      throw new Error("Invalid request");
    clipboard.writeText(join(import.meta.dirname, "brave-fab"));
  });
  async function switchLibrary(next: Library, remember: string) {
    const previous = library;
    library = next;
    void previous?.synology?.logout();
    await writeFile(lastLibrary, remember).catch(() =>
      console.warn("Could not remember library"),
    );
  }
  ipcMain.handle(
    "connect-synology",
    async (event, location: SynologyLocation, auth: SynologyAuth) => {
      if (event.senderFrame !== win.webContents.mainFrame)
        throw new Error("Invalid request");
      let client: Synology | undefined;
      try {
        client = synologyClient(location);
        await client.login(auth);
        const next = Library.synology(client, cache);
        await switchLibrary(
          next,
          "synology:" + JSON.stringify(client.location),
        );
        return "";
      } catch (error) {
        await client?.logout();
        return error instanceof SynologyError
          ? error.message
          : "Could not connect to File Station. Check Twingate and your DSM address.";
      }
    },
  );
  ipcMain.handle("disconnect-synology", async (event, id: unknown) => {
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      !library?.synology ||
      id !== library.id
    )
      throw new Error("Invalid request");
    library.drive!.online = false;
    await library.synology.logout();
  });
  ipcMain.handle("choose", async (event, network: unknown) => {
    if (event.senderFrame !== win.webContents.mainFrame) return false;
    const { filePaths } = await dialog.showOpenDialog(win, {
      title:
        network === true
          ? "Choose a folder on a mounted network drive"
          : "Choose a local library",
      properties: ["openDirectory"],
    });
    if (!filePaths.length) return false;
    const folder = await Library.open(filePaths[0]);
    await switchLibrary(
      network === true ? Library.network(folder.directory, cache) : folder,
      (network === true ? "network:" : "") + folder.directory,
    );
    return true;
  });
  app.on("window-all-closed", async () => {
    server.close();
    await library?.synology?.logout();
    app.quit();
  });
  await win.loadURL(origin);
  await watchForUpdate(win);
}

async function watchForUpdate(win: BrowserWindow) {
  const cwd = join(import.meta.dirname, "..");
  const version = await installedVersion(
    cwd,
    join(app.getPath("userData"), "last-version.txt"),
    process.env.HOARD_UPDATED_FROM,
  );
  if (win.isDestroyed()) return;
  const notify = (update: DesktopUpdate) =>
    win.webContents.send("update-ready", update);
  if (version?.notes) notify({ status: "installed", notes: version.notes });

  // Only the launcher supplies this per-run path. The renderer can approve
  // an outstanding restart, never select a command or checkout.
  const request = process.env.HOARD_UPDATE_SIGNAL;
  if (!request) return;
  let pending: DesktopUpdate | undefined;
  const timer = setInterval(async () => {
    if (win.isDestroyed() || !existsSync(request)) return;
    clearInterval(timer);
    const target = await readFile(request, "utf8").catch(() => "");
    const notes = await updateNotes(
      cwd,
      version?.revision ?? "",
      target.trim(),
    );
    if (win.isDestroyed()) return;
    pending = { status: "available", notes };
    notify(pending);
  }, 1000);
  win.webContents.on("did-finish-load", () => {
    if (pending) notify(pending);
  });
  win.once("closed", () => clearInterval(timer));
  ipcMain.handle("restart-for-update", async (event) => {
    if (
      !pending ||
      event.senderFrame !== win.webContents.mainFrame ||
      !existsSync(request)
    )
      throw new Error("No update is pending.");
    await writeFile(request + ".approved", "yes", { flag: "wx" });
    win.close();
  });
}
app
  .whenReady()
  .then(start)
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
