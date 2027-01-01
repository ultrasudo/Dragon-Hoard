import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { metadataSuffix } from "./assetDetails";
import {
  SynologyError,
  connectionError,
  loginError,
  redirectError,
} from "./synologyErrors";
export { SynologyError } from "./synologyErrors";

export interface SynologyLocation {
  address: string;
  folder: string;
  account: string;
}
export interface SynologyAuth {
  password: string;
  otp?: string;
}
export function locationOf(input: SynologyLocation): SynologyLocation {
  let url: URL;
  try {
    url = new URL(input.address.trim());
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      !["/", "/webman", "/webman/", "/webman/index.cgi"].includes(url.pathname)
    )
      throw new Error();
  } catch {
    throw new SynologyError(
      "Enter the direct DSM address starting with https:// or http:// and include the port if needed.",
    );
  }
  const folder = input.folder.trim().replace(/\/+$/, "");
  const account = input.account.trim();
  if (!account) throw new SynologyError("Enter your DSM account name.");
  if (
    !folder.startsWith("/") ||
    /^\/volume\d+\//i.test(folder) ||
    !folder.slice(1).split("/").every(validPart)
  )
    throw new SynologyError(
      "Enter the File Station path starting with the shared folder, such as /Assets/Models.",
    );
  // Keep browser launch parameters and fragments out of saved settings and API calls.
  return { address: url.origin, folder, account };
}

function validPart(part: string) {
  return (
    !!part &&
    !part.startsWith(".") &&
    !/[\\:\x00-\x1f]/.test(part) &&
    part !== "@eaDir" &&
    part !== "#recycle"
  );
}

type Send = (url: string, options: RequestInit) => Promise<Response>;
type Params = Record<string, string>;

interface Item {
  name: string;
  path: string;
  isdir: boolean;
  islink?: boolean;
  additional?: { size: number; time: { mtime: number } };
}
interface Listing {
  files: Item[];
  total: number;
  offset: number;
}

async function limited(response: Response, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  if (!response.body) throw new SynologyError("Empty File Station response.");
  for await (const block of response.body) {
    size += block.length;
    if (size > limit)
      throw new SynologyError("File Station response too large.");
    chunks.push(Buffer.from(block));
  }
  return Buffer.concat(chunks);
}

// DSM may ignore a Range request. Forward only the requested bytes even on
// servers returning 200, stopping the stream as soon as the slice is complete.
async function* slice(response: Response, skip: number, remaining: number) {
  for await (const chunk of response.body!) {
    const start = Math.min(skip, chunk.length);
    skip -= start;
    const count = Math.min(remaining, chunk.length - start);
    if (count) yield chunk.subarray(start, start + count);
    remaining -= count;
    if (!remaining) return;
  }
  if (remaining) throw new SynologyError("The transfer ended early.");
}

export class Synology {
  readonly location: SynologyLocation;
  #sid = "";
  #token = "";
  private authPath = "entry.cgi";
  private version = 6;

  constructor(
    location: SynologyLocation,
    private send: Send = fetch,
  ) {
    this.location = locationOf(location);
  }

  get signedIn() {
    return !!this.#sid;
  }

  private absolute(path: string) {
    if (!path.split("/").every(validPart))
      throw new SynologyError("Invalid File Station path.");
    return this.location.folder + "/" + path;
  }

  private async request(endpoint: string, options: RequestInit) {
    try {
      const response = await this.send(
        this.location.address + "/webapi/" + endpoint,
        {
          ...options,
          // Inspect redirects only on the initial discovery request. Never
          // forward credentials or session tokens to a redirect target.
          redirect: options.method === "GET" ? "manual" : "error",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status >= 300 && response.status < 400)
          throw redirectError(
            this.location.address,
            response.headers.get("location"),
          );
        throw new SynologyError(
          "DSM returned HTTP " +
            response.status +
            ". Check the address and File Station permissions.",
        );
      }
      return response;
    } catch (error) {
      if (
        options.signal?.aborted &&
        options.signal.reason?.name === "TimeoutError"
      )
        throw new SynologyError(
          "DSM timed out. Check the connection and Twingate access to the DSM port.",
        );
      options.signal?.throwIfAborted();
      if (error instanceof SynologyError) throw error;
      throw connectionError(this.location.address, error);
    }
  }

  private async result<T>(response: Response, login = false): Promise<T> {
    let reply: { success: boolean; data: T; error?: { code: number } };
    try {
      reply = JSON.parse(
        (await limited(response, 8 * 1024 * 1024)).toString("utf8"),
      );
    } catch {
      throw new SynologyError(
        "DSM did not return a File Station response. Check the DSM address.",
      );
    }
    if (reply?.success === true) return reply.data;
    const code =
      typeof reply?.error?.code === "number" ? reply.error.code : undefined;
    if (login) throw loginError(code);
    if ([106, 107, 119].includes(code ?? 0)) {
      this.#sid = this.#token = "";
      throw new SynologyError("DSM session expired. Sign in again.");
    }
    if ([105, 115, 407].includes(code ?? 0))
      throw new SynologyError(
        "File Station denied access. Check the account’s shared folder permissions.",
        403,
      );
    if (code === 408)
      throw new SynologyError(
        "File Station could not find this file or shared folder.",
      );
    if (code === 414 || code === 1805)
      throw new SynologyError("This file already exists on the NAS.", 409);
    throw new SynologyError(
      "File Station refused this request. Check the shared folder and account permissions (DSM " +
        (code ?? "unknown") +
        ").",
    );
  }

  private async post(
    api: string,
    method: string,
    params: Params,
    signal?: AbortSignal,
    headers?: HeadersInit,
  ) {
    const auth = api === "SYNO.API.Auth";
    if (method !== "login" && !this.signedIn)
      throw new SynologyError("Sign in to DSM first.");
    const body = new URLSearchParams({
      api,
      method,
      version: auth ? String(this.version) : "2",
      ...params,
    });
    if (this.#sid) body.set("_sid", this.#sid);
    if (this.#token) body.set("SynoToken", this.#token);
    return this.request(auth ? this.authPath : "entry.cgi", {
      method: "POST",
      body,
      signal,
      headers,
    });
  }

  async login(auth: SynologyAuth) {
    if (typeof auth.password !== "string" || !auth.password)
      throw new SynologyError("Enter your DSM password.");
    const signal = AbortSignal.timeout(20000);
    const info = await this.result<
      Record<string, { path: string; maxVersion: number }>
    >(
      await this.request(
        "query.cgi?api=SYNO.API.Info&version=1&method=query&query=SYNO.API.Auth,SYNO.FileStation.List",
        { method: "GET", signal },
      ),
    );
    if (!info?.["SYNO.FileStation.List"] || !info["SYNO.API.Auth"])
      throw new SynologyError(
        "File Station is unavailable at this DSM address.",
      );
    const endpoint = info["SYNO.API.Auth"];
    this.authPath = endpoint.path === "auth.cgi" ? "auth.cgi" : "entry.cgi";
    this.version = Math.min(6, endpoint.maxVersion);
    const data = await this.result<{ sid: string; synotoken?: string }>(
      await this.post(
        "SYNO.API.Auth",
        "login",
        {
          account: this.location.account,
          passwd: auth.password,
          session: "FileStation",
          format: "sid",
          enable_syno_token: "yes",
          ...(auth.otp ? { otp_code: auth.otp.trim() } : {}),
        },
        signal,
      ),
      true,
    );
    if (!data?.sid) throw new SynologyError("DSM did not open a session.");
    this.#sid = data.sid;
    this.#token = data.synotoken ?? "";
    try {
      await this.list("", 0, 1, signal);
    } catch (error) {
      await this.logout();
      throw error;
    }
  }

  async logout() {
    if (!this.signedIn) return;
    const pending = this.post(
      "SYNO.API.Auth",
      "logout",
      { session: "FileStation" },
      AbortSignal.timeout(3000),
    );
    this.#sid = this.#token = "";
    await pending.then((res) => res.body?.cancel()).catch(() => {});
  }

  async available() {
    if (!this.signedIn) return false;
    try {
      await this.list("", 0, 1, AbortSignal.timeout(8000));
      return true;
    } catch {
      return false;
    }
  }

  private async list(
    path: string,
    offset: number,
    limit: number,
    signal: AbortSignal,
  ) {
    const folder = path ? this.absolute(path) : this.location.folder;
    const data = await this.result<Listing>(
      await this.post(
        "SYNO.FileStation.List",
        "list",
        {
          folder_path: JSON.stringify(folder),
          offset: String(offset),
          limit: String(limit),
        },
        signal,
      ),
    );
    if (
      !Array.isArray(data?.files) ||
      !Number.isSafeInteger(data.total) ||
      data.offset !== offset
    )
      throw new SynologyError(
        "File Station returned an incomplete folder listing.",
      );
    return data;
  }

  async children(path: string, signal?: AbortSignal) {
    const folder = path ? this.absolute(path) : this.location.folder;
    const children = [];
    let offset = 0;
    for (;;) {
      const page = await this.list(
        path,
        offset,
        500,
        signal
          ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
          : AbortSignal.timeout(30000),
      );
      for (const item of page.files) {
        if (
          !validPart(item.name) ||
          item.islink ||
          item.path !== folder + "/" + item.name ||
          item.name.includes("/")
        )
          continue;
        children.push({
          name: item.name,
          isDirectory: () => item.isdir === true,
          isFile: () => item.isdir === false,
        });
      }
      offset += page.files.length;
      if (offset >= page.total) return children;
      if (!page.files.length)
        throw new SynologyError("Incomplete folder listing.");
    }
  }

  async stat(path: string, signal = AbortSignal.timeout(15000)) {
    const absolute = this.absolute(path);
    const result = await this.result<Listing>(
      await this.post(
        "SYNO.FileStation.List",
        "getinfo",
        {
          path: JSON.stringify([absolute]),
          additional: '["size","time"]',
        },
        signal,
      ),
    );
    const file = result?.files?.[0];
    const size = Number(file?.additional?.size);
    const mtimeMs = Number(file?.additional?.time?.mtime) * 1000;
    if (
      file?.path !== absolute ||
      file.isdir !== false ||
      file.islink ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      !Number.isFinite(mtimeMs)
    )
      throw new SynologyError(
        "File unavailable. Check File Station permissions.",
      );
    return { size, mtimeMs };
  }

  private async download(
    path: string,
    signal: AbortSignal,
    range?: { start: number; end: number },
  ) {
    const response = await this.post(
      "SYNO.FileStation.Download",
      "download",
      {
        path: JSON.stringify([this.absolute(path)]),
        mode: JSON.stringify("download"),
      },
      signal,
      range ? { Range: "bytes=" + range.start + "-" + range.end } : undefined,
    );
    if (
      response.headers.get("content-type")?.includes("application/json") &&
      !response.headers.has("content-disposition")
    ) {
      await this.result(response);
      throw new SynologyError("File unavailable.");
    }
    return response;
  }

  async open(
    path: string,
    signal: AbortSignal,
    range?: { start: number; end: number; requireSeek?: boolean },
  ) {
    const response = await this.download(path, signal, range);
    if (
      response.status === 206 &&
      (!range ||
        !response.headers
          .get("content-range")
          ?.startsWith("bytes " + range.start + "-" + range.end + "/"))
    ) {
      await response.body?.cancel();
      throw new SynologyError("Unexpected download range.");
    }
    // Metadata probes must not stream through a large payload when DSM
    // ignores a seek. Streaming media can still use the sequential fallback.
    if (range?.requireSeek && range.start && response.status !== 206) {
      await response.body?.cancel();
      throw new SynologyError(
        "File Station did not honor the requested offset.",
      );
    }
    if (!response.body) throw new SynologyError("Empty download.");
    if (range)
      return Readable.from(
        slice(
          response,
          response.status === 206 ? 0 : range.start,
          range.end - range.start + 1,
        ),
      );
    return Readable.from(response.body, { objectMode: false });
  }

  private async upload(
    local: string | Blob,
    folder: string,
    name: string,
    signal: AbortSignal,
    replace = false,
  ) {
    if (!this.signedIn) throw new SynologyError("Sign in to DSM first.");
    const body = new FormData();
    body.set("api", "SYNO.FileStation.Upload");
    body.set("version", "2");
    body.set("method", "upload");
    body.set("_sid", this.#sid);
    if (this.#token) body.set("SynoToken", this.#token);
    body.set("path", folder);
    body.set("create_parents", "true");
    // DSM requires the file to be last. Omitting overwrite makes collisions
    // fail rather than silently skipping the file or replacing it.
    if (replace) body.set("overwrite", "true");
    body.set(
      "file",
      typeof local === "string" ? await openAsBlob(local) : local,
      name,
    );
    const response = await this.request("entry.cgi", {
      method: "POST",
      signal,
      body,
      headers: { Cookie: "id=" + encodeURIComponent(this.#sid) },
    });
    await this.result(response);
  }

  async previewBytes(path: string, limit: number, signal: AbortSignal) {
    if ((await this.stat(path, signal)).size > limit)
      throw new SynologyError("Preview is too large.");
    return limited(await this.download(path, signal), limit);
  }

  async writePreview(
    path: string,
    image: Uint8Array,
    replace: boolean,
    signal: AbortSignal,
  ) {
    const absolute = this.absolute(path);
    const split = absolute.lastIndexOf("/");
    await this.upload(
      new Blob([Uint8Array.from(image)]),
      absolute.slice(0, split),
      absolute.slice(split + 1),
      signal,
      replace,
    );
  }

  private async uploadFolder(
    local: string,
    folder: string,
    signal: AbortSignal,
  ) {
    for (const entry of await readdir(local, { withFileTypes: true })) {
      signal.throwIfAborted();
      if (!validPart(entry.name))
        throw new SynologyError("Invalid import filename.");
      const file = join(local, entry.name);
      if (entry.isDirectory())
        await this.uploadFolder(file, folder + "/" + entry.name, signal);
      else if (entry.isFile())
        await this.upload(file, folder, entry.name, signal);
      else throw new SynologyError("Only files and folders can be uploaded.");
    }
  }

  // Only publish a new name. DSM's rename rejects a concurrent collision.
  // Cleanup is confined to the random staging path, even after a lost response.
  async publish(
    local: string,
    name: string,
    grouped: boolean,
    signal: AbortSignal,
  ) {
    if (!validPart(name) || name.includes("/"))
      throw new SynologyError("Invalid import name.");
    const temporary = ".hoard-upload-" + randomUUID();
    const path = this.location.folder + "/" + temporary;
    const source = { path: JSON.stringify([path]) };
    const checkName = async () => {
      const names = new Set(
        [name, name + metadataSuffix].map((value) =>
          value.normalize().toLowerCase(),
        ),
      );
      for (const item of await this.children("", signal)) {
        if (names.has(item.name.normalize().toLowerCase()))
          throw new SynologyError(
            "This name or its metadata already exists on the NAS.",
            409,
          );
      }
    };
    await checkName();
    try {
      if (grouped) await this.uploadFolder(local, path, signal);
      else await this.upload(local, this.location.folder, temporary, signal);
      await checkName();
      const result = await this.result<{ files: Item[] }>(
        await this.post(
          "SYNO.FileStation.Rename",
          "rename",
          { ...source, name: JSON.stringify([name]) },
          signal,
        ),
      );
      if (result?.files?.[0]?.path !== this.absolute(name))
        throw new SynologyError(
          "File Station did not confirm the new name. Rescan the library before retrying.",
        );
    } catch (error) {
      await this.post(
        "SYNO.FileStation.Delete",
        "delete",
        { ...source, recursive: "true" },
        AbortSignal.timeout(5000),
      )
        .then((response) => this.result(response))
        .catch(() => {});
      throw error;
    }
  }

  async sidecar(path: string, limit: number) {
    return limited(
      await this.download(path + metadataSuffix, AbortSignal.timeout(20000)),
      limit,
    );
  }

  async thumbnail(path: string, signal: AbortSignal) {
    const response = await this.post(
      "SYNO.FileStation.Thumb",
      "get",
      {
        path: JSON.stringify(this.absolute(path)),
        size: JSON.stringify("large"),
      },
      signal,
    );
    return limited(response, 8 * 1024 * 1024);
  }
}
