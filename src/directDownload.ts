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
  // Users can add tools manually. Direct links must not stage launchers.
  if (
    !supportedDownload(name) ||
    /\.(exe|msi|msp|app|appimage|dmg|pkg|deb|rpm|apk|com|bat|cmd|ps1|psm1|scr|lnk|url|webloc|desktop|reg|hta|vbs|vbe|wsf|wsh|jse|cpl|pif|sh|command)$/i.test(
      name,
    )
  )
    throw new DownloadError(
      "Choose a direct asset link. Use manual import for installers or launchers.",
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
    const type =
      response.headers.get("content-type")?.split(";")[0].trim() ?? "";
    if (response.status !== 200 || !response.body || /html/i.test(type))
      throw new DownloadError(
        "This link did not return a file. Sign in or download through your browser.",
      );
    const name = filename(response, url);
    if (
      (/json/i.test(type) &&
        !/\.(json|jsonc|jsonl|geojson|gltf|uproject|uplugin|asmdef|asmref|inputactions|tmj|tsj|world|yy|yyp|ipynb)$/i.test(
          name,
        )) ||
      (/xml/i.test(type) &&
        !/\.(xml|svg|svgz|tsx|tmx|dae|csproj|plist|x3d|gmx|fnt|mtlx|atlas)$/i.test(
          name,
        ))
    )
      throw new DownloadError(
        "The response format does not match the asset filename.",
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
