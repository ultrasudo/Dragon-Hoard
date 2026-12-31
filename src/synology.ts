import { Readable } from "node:stream";
import { metadataSuffix } from "./assetDetails";

export interface SynologyLocation {
  address: string;
  folder: string;
  account: string;
}
export interface SynologyAuth {
  password: string;
  otp?: string;
}
export class SynologyError extends Error {}

export function locationOf(input: SynologyLocation): SynologyLocation {
  let url: URL;
  try {
    url = new URL(input.address.trim());
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !["/", "/webman/index.cgi"].includes(url.pathname) ||
      url.search
    )
      throw new Error();
  } catch {
    throw new SynologyError(
      "Enter the direct DSM HTTPS address, including its port if needed.",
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
          redirect: "error",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new SynologyError(
          "DSM returned HTTP " +
            response.status +
            ". Check the address and File Station permissions.",
        );
      }
      return response;
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error instanceof SynologyError) throw error;
      throw new SynologyError(
        "Cannot reach DSM securely. Check Twingate, the HTTPS address, port and certificate.",
      );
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
    const code = reply?.error?.code;
    if (login) {
      if (code === 403 || code === 404)
        throw new SynologyError(
          "Enter a current two-factor verification code.",
        );
      throw new SynologyError(
        "DSM sign-in failed. Check your account, password and File Station access.",
      );
    }
    if ([106, 107, 119].includes(code ?? 0)) {
      this.#sid = this.#token = "";
      throw new SynologyError("DSM session expired. Sign in again.");
    }
    if (code === 408)
      throw new SynologyError(
        "File Station could not find this file or shared folder.",
      );
    if (code === 414 || code === 1805)
      throw new SynologyError("This file already exists on the NAS.");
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

  async children(path: string) {
    const folder = path ? this.absolute(path) : this.location.folder;
    const children = [];
    let offset = 0;
    for (;;) {
      const page = await this.list(
        path,
        offset,
        500,
        AbortSignal.timeout(30000),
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
    range?: { start: number; end: number },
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
