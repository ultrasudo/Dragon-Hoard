import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PassThrough, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { extension } from "../formats";
import { validLibraryName } from "../library";
import { unrealProject } from "../unreal";

export class ArchiveError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const platform =
  process.platform === "win32"
    ? "win"
    : process.platform === "darwin"
      ? "mac"
      : process.platform;
const binaries = import.meta.url.endsWith(".ts")
  ? join(import.meta.dirname, "../../node_modules/7z-bin/bin")
  : join(import.meta.dirname, "7zip");
export const sevenZip = join(
  binaries,
  platform,
  process.arch,
  platform === "win" ? "7z.exe" : "7zz",
);

const unreadable =
  "Cannot read this archive. Check for a damaged, password-protected or split archive.";
const changed = "The archive changed. Reopen it before extracting.";
const maxListing = 64 * 1024 ** 2;
const maxEntries = 100000;
const maxExpanded = 128 * 1024 ** 3;

async function run<T>(
  file: string,
  type: string,
  mode: "list" | "extract",
  signal: AbortSignal,
  read: (output: Readable) => Promise<T>,
) {
  signal.throwIfAborted();
  const args = mode === "list" ? ["l", "-slt", "-sccUTF-8"] : ["x", "-so"];
  // No shell, user-provided switches, password prompts or native file writes.
  const child = spawn(
    sevenZip,
    [...args, "-t" + type, "-bd", "-spd", "-p-", "--", file],
    {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const exit = new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", resolve);
  });
  const stop = () => {
    child.kill("SIGKILL");
  };
  signal.addEventListener("abort", stop, { once: true });
  // Start consuming stdout immediately. A short-lived child can exit and
  // Node can drain its pipes while we are still creating the first folder.
  const output = new PassThrough();
  const pump = pipeline(child.stdout, output).catch(() => false);
  try {
    const result = await read(output);
    const code = await exit;
    signal.throwIfAborted();
    if (code === null)
      throw new ArchiveError(
        "Could not start 7-Zip. Rebuild Dragon Hoard for this platform.",
        500,
      );
    if (code !== 0 || (await pump) === false)
      throw new ArchiveError(unreadable);
    return result;
  } finally {
    signal.removeEventListener("abort", stop);
    if (child.exitCode === null) stop();
    output.destroy();
    await Promise.all([exit, pump]);
  }
}

interface Member {
  path: string;
  size: number;
  crc?: number;
  skip: boolean;
}

// Interpret only regular files and directories. Directory entries may be
// implicit. Never materialize an archive's links or platform attributes.
function parseListing(text: string) {
  const children = new Set<string>();
  const files = new Set<string>();
  const members: Member[] = [];
  let total = 0,
    count = 0;
  for (const block of text.replace(/[\r\n]+$/, "").split(/\r?\n\r?\n/)) {
    if (++count > maxEntries)
      throw new ArchiveError("This archive has more than 100,000 entries.");
    const fields = new Map<string, string>();
    for (const line of block.split(/\r?\n/)) {
      const sep = line.indexOf(" = ");
      const key = line.slice(0, sep);
      if (sep < 1 || fields.has(key)) throw new ArchiveError(unreadable);
      fields.set(key, line.slice(sep + 3));
    }
    const path = fields.get("Path")?.replaceAll("\\", "/") ?? "";
    const parts = path.split("/");
    if (
      !path ||
      path.length > 4096 ||
      parts.length > 128 ||
      parts.some(
        (part) =>
          !part || part === "." || part === ".." || /[:\x00-\x1f]/.test(part),
      )
    )
      throw new ArchiveError("The archive contains an unsafe path.");
    const attr = fields.get("Attributes") ?? "";
    const directory =
      fields.get("Folder") === "+" || /^D|\bd[rwx-]{9}/.test(attr);
    if (
      fields.get("Encrypted") === "+" ||
      fields.get("Split Before") === "+" ||
      fields.get("Split After") === "+"
    )
      throw new ArchiveError(
        "Encrypted and split archives cannot be extracted.",
      );
    if (
      fields.get("Symbolic Link") ||
      fields.get("Hard Link") ||
      fields.get("Copy Link") ||
      fields.get("Alternate Stream") === "+" ||
      /(?:^|\s)[lbcpst][rwxStTs-]{9}|^[A-Z]*L/.test(attr)
    )
      throw new ArchiveError(
        "Links and special files are not supported in archives.",
      );
    const rawSize = fields.get("Size");
    if (!rawSize || !/^\d+$/.test(rawSize)) throw new ArchiveError(unreadable);
    const size = Number(rawSize);
    total += size;
    if (total > maxExpanded)
      throw new ArchiveError(
        "The archive exceeds the 128 GiB expanded size limit.",
      );
    const skip = parts.some(
      (part) =>
        part.startsWith(".") ||
        part === "__MACOSX" ||
        part.toLowerCase().endsWith(".dragon-hoard.json"),
    );
    if (!skip && !parts.every(validLibraryName))
      throw new ArchiveError(
        "The archive contains a filename that cannot be stored in the library.",
      );
    let key = "";
    for (const [index, part] of parts.entries()) {
      key += "/" + part.normalize().toLowerCase();
      if (files.has(key))
        throw new ArchiveError("The archive contains conflicting paths.");
      if (directory || index + 1 < parts.length) children.add(key);
    }
    if (directory) {
      if (size) throw new ArchiveError(unreadable);
      continue;
    }
    if (children.has(key))
      throw new ArchiveError("The archive contains conflicting paths.");
    files.add(key);
    const crc = fields.get("CRC");
    if (crc && !/^[a-f0-9]{8}$/i.test(crc)) throw new ArchiveError(unreadable);
    members.push({
      path,
      size,
      crc: crc ? parseInt(crc, 16) : undefined,
      skip,
    });
  }
  return members;
}

export async function archiveVersion(file: string) {
  const stat = await lstat(file, { bigint: true });
  if (!stat.isFile()) throw new ArchiveError("Archive unavailable.", 404);
  return createHash("sha256")
    .update(
      [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join("/"),
    )
    .digest("hex");
}

export async function inspectArchive(file: string, signal: AbortSignal) {
  const version = await archiveVersion(file);
  let type = extension(file);
  if (type === "rar") {
    const handle = await open(file, "r");
    try {
      const { buffer } = await handle.read(Buffer.alloc(8), 0, 8, 0);
      if (buffer[6] === 1) type = "rar5";
    } finally {
      await handle.close();
    }
  } else if (type !== "zip" && type !== "7z")
    throw new ArchiveError("Choose a RAR, 7Z or ZIP file.");
  const listing = await run(
    file,
    type,
    "list",
    AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    async (output) => {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of output) {
        size += chunk.length;
        if (size > maxListing)
          throw new ArchiveError("The archive file list is too large.");
        chunks.push(chunk);
      }
      return new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks),
      );
    },
  );
  if (version !== (await archiveVersion(file)))
    throw new ArchiveError(changed, 409);
  const separator = /^----------\r?\n/m.exec(listing);
  if (!separator) throw new ArchiveError(unreadable);
  const header = listing.slice(0, separator.index);
  if (/^Multivolume = \+|^Volumes = (?!1\r?$)\d+/m.test(header))
    throw new ArchiveError(
      "Split archives cannot be extracted. Use a single archive.",
    );
  const members = parseListing(
    listing.slice(separator.index + separator[0].length),
  );
  const included = members.filter((m) => !m.skip);
  if (!included.length)
    throw new ArchiveError("No importable files in this archive.");
  const projects = included.filter((m) => unrealProject(m.path));
  const summary = {
    version,
    count: included.length,
    skipped: members.length - included.length,
    bytes: included.reduce((sum, m) => sum + m.size, 0),
    projects: projects.length,
    project: projects[0]?.path,
    assets: included.filter((m) => /\.uasset$/i.test(m.path)).length,
    maps: included.filter((m) => /\.umap$/i.test(m.path)).length,
  };
  return { version, type, members, summary };
}

export type ArchiveSummary = Awaited<
  ReturnType<typeof inspectArchive>
>["summary"];

// 7-Zip streams files in archive order. Split the stream at verified sizes,
// checking each available CRC before publishing anything, even for solid RARs.
export async function unpackArchive(
  file: string,
  stage: string,
  version: string,
  signal: AbortSignal,
) {
  const manifest = await inspectArchive(file, signal);
  if (manifest.version !== version) throw new ArchiveError(changed, 409);
  await run(file, manifest.type, "extract", signal, async (output) => {
    const stream = output[Symbol.asyncIterator]();
    let pending: Buffer = Buffer.alloc(0);
    async function* take(member: Member) {
      let remaining = member.size,
        crc = 0;
      while (remaining > 0) {
        signal.throwIfAborted();
        if (!pending.length) {
          const next = await stream.next();
          if (next.done) throw new ArchiveError(unreadable);
          pending = next.value;
        }
        const chunk = pending.subarray(0, remaining);
        pending = pending.subarray(chunk.length);
        remaining -= chunk.length;
        crc = crc32(chunk, crc);
        if (!member.skip) yield chunk;
      }
      if (member.crc !== undefined && member.crc !== crc)
        throw new ArchiveError("An archive file failed its checksum.");
    }
    const folders = new Set<string>();
    for (const member of manifest.members) {
      signal.throwIfAborted();
      if (member.skip) {
        await take(member).next();
        continue;
      }
      const dest = join(stage, member.path);
      const dir = dirname(dest);
      if (!folders.has(dir)) {
        await mkdir(dir, { recursive: true });
        folders.add(dir);
      }
      const handle = await open(dest, "wx");
      try {
        await handle.writeFile(take(member));
      } finally {
        await handle.close();
      }
    }
    if (pending.length || !(await stream.next()).done)
      throw new ArchiveError(unreadable);
  });
  if (version !== (await archiveVersion(file)))
    throw new ArchiveError(changed, 409);
  return manifest.members.filter((item) => !item.skip);
}
