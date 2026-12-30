import { unrealProject } from "./unreal";
import { constants } from "node:fs";
import { copyFile, link, lstat, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { sourceLink } from "./assetDetails";
import { supportedDownload } from "./inbox";
import { occupied } from "./library";

export class DownloadError extends Error {}

function filename(res: Response, url: string) {
  const disposition = res.headers.get("content-disposition") ?? "";
  const encoded = disposition.match(/;\s*filename\*=UTF-8'[^']*'([^;]+)/i);
  const plain = disposition.match(/;\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
  const path = new URL(res.url || url).pathname;
  const name = encoded
    ? decodeURIComponent(encoded[1].trim())
    : plain
      ? (plain[1] ?? plain[2]).trim()
      : decodeURIComponent(path.split("/").pop()!);
  if (!supportedDownload(name))
    throw new DownloadError(
      "Expected a model, Unreal file, ZIP, RAR, 7Z or material file. For store pages use the browser.",
    );
  return name;
}

// This operation is available only through the desktop main process. Signed
// URLs and responses stay out of the library metadata and local file cache.
export async function directDownload(
  folder: string,
  input: string,
  signal: AbortSignal,
) {
  const url = sourceLink(input);
  if (!url) throw new DownloadError("Use a direct HTTP or HTTPS file link.");
  const controller = new AbortController();
  try {
    const response = await fetch(url, {
      credentials: "omit",
      signal: AbortSignal.any([signal, controller.signal]),
    });
    if (
      response.status !== 200 ||
      !response.body ||
      /(?:html|xml)/i.test(response.headers.get("content-type") ?? "")
    )
      throw new DownloadError(
        "This link did not return a file. Sign in or download through your browser.",
      );
    const name = filename(response, url);
    if (
      /json/i.test(response.headers.get("content-type") ?? "") &&
      !unrealProject(name)
    )
      throw new DownloadError(
        "This link returned JSON instead of an asset file.",
      );
    if (!(await lstat(folder)).isDirectory())
      throw new DownloadError("The downloads folder changed.");
    const dest = join(folder, name);
    const part = dest + ".part";
    if ((await occupied(dest)) || (await occupied(part)))
      throw new DownloadError(name + " is already in the downloads folder.");
    const handle = await open(part, "wx");
    try {
      try {
        await handle.writeFile(response.body, { signal });
        if (!(await handle.stat()).size)
          throw new DownloadError("The downloaded file was empty.");
        await handle.sync();
      } finally {
        await handle.close();
      }
      signal.throwIfAborted();
      try {
        await link(part, dest);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") throw error;
        // Some mounted shares do not support hard links.
        await copyFile(part, dest, constants.COPYFILE_EXCL);
      }
      return name;
    } finally {
      await unlink(part);
    }
  } finally {
    controller.abort();
  }
}
