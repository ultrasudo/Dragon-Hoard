import { createTarDecoder, type ParsedTarEntry } from "modern-tar";
import { maxUploadBytes } from "../limits";
import { embeddedImage, type packageSource } from "../packageSource";
import { validLibraryName } from "../libraryName";
import { maxAttempts, rank } from "./coverRank";
import {
  maxExpanded,
  memberPath,
  UnityIndex,
  UnityError,
  type UnityItem,
} from "./manifest";

type Source = ReturnType<typeof packageSource>;
export interface UnityLicense {
  path: string;
  label: string;
  file?: File;
}
export interface UnityReview {
  items: UnityItem[];
  previews: Map<string, Blob>;
  cover?: Blob;
  licenses: UnityLicense[];
  suggested?: UnityLicense;
}

async function walk(
  source: Source,
  signal: AbortSignal,
  visit: (entry: ParsedTarEntry) => Promise<void>,
) {
  let total = 0,
    count = 0;
  const stream = (await source.stream())
    .pipeThrough(new DecompressionStream("gzip"), { signal })
    .pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          total += chunk.length;
          if (total > maxExpanded)
            throw new UnityError("Package exceeds 16 GiB when unpacked.");
          controller.enqueue(chunk);
        },
      }),
    )
    .pipeThrough(createTarDecoder({ strict: true }));
  for await (const entry of stream) {
    signal.throwIfAborted();
    if (++count > 250000) throw new UnityError("Too many archive entries.");
    if (entry.header.type === "file") await visit(entry);
    else if (entry.header.type !== "directory")
      throw new UnityError("Cannot preview links or special files.");
    if (!entry.body.locked) await entry.body.cancel();
  }
}

function licenseName(name: string) {
  const title = name
    .toLowerCase()
    .replace(/\.(txt|pdf|md|rtf|markdown)$/, "")
    .replace(/[ _.-]+/g, " ")
    .replace(/^(?:unity )?(?:asset store )?/, "");
  return /^(?:(?:licen[cs]e|eula|copying)(?: (?:agreement|terms|mit|apache|unity|cc0))?|terms of use)$/.test(
    title,
  );
}
const dependency =
  /(?:^|\/)(?:third[ _-]?party|vendor|plugins?|dependencies|node_modules|external)(?:\/|$)/i;
const basename = (path: string) => path.split("/").pop()!;

function license(
  path: string,
  data: Uint8Array<ArrayBuffer>,
): UnityLicense | undefined {
  const name = basename(path);
  const text = new TextDecoder().decode(data.subarray(0, 65536)).trim();
  if (/^package\.json$/i.test(name)) {
    try {
      const value = JSON.parse(text).license;
      if (
        typeof value === "string" &&
        /^[A-Za-z0-9 .()+_-]{1,120}$/.test(value) &&
        value !== "UNLICENSED"
      )
        return { path, label: value };
    } catch {
      /* An optional manifest need not have a license. */
    }
    return;
  }
  if (!text || !validLibraryName(name)) return;
  const spdx =
    /^SPDX-License-Identifier:\s*([A-Za-z0-9 .()+_-]{1,120})$/im.exec(
      text,
    )?.[1];
  const title =
    /^(MIT License|Apache License\s+Version 2\.0|Creative Commons Zero v1\.0 Universal|Mozilla Public License Version 2\.0|BSD [23]-Clause License)\b/i.exec(
      text,
    )?.[1];
  return {
    path,
    label: spdx?.trim() || title?.replace(/\s+/g, " ") || "See " + name,
    file: new File([data], name),
  };
}

function suggest(licenses: UnityLicense[]) {
  // Avoid assigning a bundled dependency's license to the whole package.
  const relevant = licenses.filter((l) => !dependency.test(l.path));
  const top = relevant.filter((l) => !l.path.includes("/"));
  const choices = top.length ? top : relevant;
  const documents = choices.filter((l) => l.file);
  if (documents.length === 1) return documents[0];
  if (choices.length === 1) return choices[0];
}

// Decompress directly from the selected file. Discard mesh, texture and
// script payloads. Some exporters put the GUID's pathname after its asset.
export async function inspectUnity(
  source: Source,
  signal: AbortSignal,
): Promise<UnityReview> {
  const index = new UnityIndex();
  const previews = new Map<string, Blob>();
  const licenses: UnityLicense[] = [];
  let previewBudget = 16 * 1024 ** 2,
    licenseBudget = 8 * 1024 ** 2;
  let cover: Blob | undefined,
    best = Infinity,
    attempts = 0;
  const stem = source.name.toLowerCase().replace(/\.unitypackage$/, "");
  const pending = new Map<string, UnityItem>();
  const wantLicense = (path: string) =>
    licenseName(basename(path)) || /^package\.json$/i.test(basename(path));
  async function asset(
    path: string,
    { header, body }: ParsedTarEntry,
    root = false,
  ) {
    const size = header.size;
    if (!size) return;
    if (wantLicense(path) && size <= licenseBudget && licenses.length < 16) {
      licenseBudget -= size;
      const doc = license(
        path,
        new Uint8Array(await new Response(body).arrayBuffer()),
      );
      if (doc) licenses.push(doc);
      return;
    }
    const priority = rank(basename(path), stem) + (root ? 0 : 20);
    if (priority >= best || size > maxUploadBytes || attempts >= maxAttempts)
      return;
    attempts++;
    const image = embeddedImage(
      new Uint8Array(await new Response(body).arrayBuffer()),
      6144,
    );
    if (image) {
      cover = image;
      best = priority;
    }
  }
  await walk(source, signal, async (entry) => {
    const { header, body } = entry;
    const match = memberPath.exec(header.name);
    if (!match) {
      const path = header.name
        .replace(/^\.\//, "")
        .replace(/^(?:package|metadata|assetstore)\//i, "");
      if (
        !path.includes("/") &&
        (validLibraryName(path) || Number.isFinite(rank(path, stem)))
      )
        await asset(path, entry, true);
      return;
    }
    const { item, part, guid } = index.add(match);
    if (part === "pathname") {
      if (header.size > 4096)
        throw new UnityError("Package path limit exceeded.");
      index.pathname(
        item,
        new Uint8Array(await new Response(body).arrayBuffer()),
      );
    } else if (part === "asset.meta") item.meta = true;
    else if (part === "asset") {
      item.folder = false;
      item.size = header.size;
      if (item.path) await asset(item.path, entry);
      else pending.set(guid, item);
    } else if (
      header.size <= Math.min(previewBudget, 1024 ** 2) &&
      previews.size < 512
    ) {
      previewBudget -= header.size;
      const image = embeddedImage(
        new Uint8Array(await new Response(body).arrayBuffer()),
      );
      if (image) {
        previews.set(guid, image);
        item.preview = true;
      }
    }
  });
  const items = index.finish();
  for (const [guid, item] of pending) {
    const priority = rank(basename(item.path), stem) + 20;
    if (priority < best && previews.has(guid)) {
      cover = previews.get(guid);
      best = priority;
    }
    if (!wantLicense(item.path) && priority >= best) pending.delete(guid);
  }
  if (pending.size)
    await walk(source, signal, async (entry) => {
      const match = memberPath.exec(entry.header.name);
      if (match?.[2] !== "asset") return;
      const item = pending.get(match[1].toLowerCase());
      if (item) await asset(item.path, entry);
    });
  const first = items.find((item) => !item.folder);
  const root = first?.path.match(/^Assets\/[^/]+(?=\/)/i)?.[0];
  if (
    !cover &&
    root &&
    items.every((item) => item.folder || item.path.startsWith(root + "/"))
  ) {
    const folder = items.find((item) => item.folder && item.path === root);
    if (folder) cover = previews.get(folder.guid);
  }
  cover ??=
    previews.get(items.find((i) => i.preview && !i.folder)?.guid ?? "") ??
    previews.values().next().value;
  return { items, previews, cover, licenses, suggested: suggest(licenses) };
}
