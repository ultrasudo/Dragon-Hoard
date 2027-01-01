import { generatedPath, unrealProject } from "./unreal";
import { renderPattern, viewPattern } from "./artwork";
import type { AssetFiles } from "./assetFiles";
import { NetworkDrive } from "./networkDrive";
import type { Synology } from "./synology";
import { metadataSuffix } from "./assetDetails";
import { createHash } from "node:crypto";
import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, join } from "node:path";

export interface Entry {
  name: string;
  path: string;
  hdri?: {
    owner: string;
    resolutions: Record<string, string>;
    inheritedLicense?: boolean;
  };
  cover?: string;
  renderCover?: string;
  savedViews?: string[];
  files?: AssetFiles;
  unityMetadata?: string[];
  unrealFiles?: string[];
}
export interface Listing {
  root: string;
  entries: Entry[];
  sidecars: Set<string>;
  skipped: number;
}

function allowed(name: string) {
  return (
    name &&
    !name.startsWith(".") &&
    !name.endsWith(metadataSuffix) &&
    name !== "@eaDir" &&
    name !== "#recycle" &&
    !/[\\:\0]/.test(name)
  );
}

export function validLibraryName(name: string) {
  return (
    !!allowed(name) &&
    name.trim() === name &&
    !/[\/<>"|?*\x00-\x1f]|\.$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) &&
    !name.toLowerCase().endsWith(metadataSuffix)
  );
}

export async function occupied(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export class Library {
  readonly id: string;
  readonly drive?: NetworkDrive;
  private constructor(
    readonly directory: string,
    cache?: string,
    readonly synology?: Synology,
  ) {
    const identity = synology
      ? "synology:" + JSON.stringify(synology.location)
      : directory;
    this.id = createHash("sha256").update(identity).digest("hex");
    if (cache)
      this.drive = new NetworkDrive(directory, join(cache, this.id), synology);
  }

  static synology(client: Synology, cache: string) {
    return new Library(join(cache, "SynologyStaging"), cache, client);
  }

  get root() {
    const folder = this.synology?.location.folder ?? this.directory;
    return basename(folder) || folder;
  }

  static network(directory: string, cache: string) {
    return new Library(directory, cache);
  }

  async mediaFile(path: string) {
    const source = await this.mediaSource(path);
    if (typeof source !== "string")
      throw new Error("Keep this asset offline first.");
    return source;
  }

  async mediaSource(path: string) {
    const local = await this.drive?.copies.find(path);
    if (local) return local;
    if (this.drive && !this.drive.online)
      throw new Error("Network drive unavailable");
    return this.synology ?? this.assertFile(path);
  }

  async checkOriginal(path: string, signal: AbortSignal) {
    if (this.synology) await this.synology.stat(path, signal);
    else await this.assertFile(path);
  }
  importTarget(name: string) {
    if (!validLibraryName(name) || /\.preview\.(png|webp|jpe?g)$/i.test(name))
      return;
    return join(this.directory, name);
  }

  async assertFile(path: string) {
    const file = await this.resolve(path);
    if (!(await lstat(file)).isFile()) throw new Error();
    return file;
  }

  static async open(path: string) {
    const root = await realpath(path);
    if (!(await lstat(root)).isDirectory())
      throw new Error("Expected a folder");
    return new Library(root);
  }

  async resolve(path: string) {
    if (this.synology)
      throw new Error("File Station does not expose a mounted path.");
    let file = this.directory;
    if (!path) return file;
    for (const part of path.split("/")) {
      if (!allowed(part)) throw new Error("Invalid name");
      file = join(file, part);
      if ((await lstat(file)).isSymbolicLink())
        throw new Error("Links are excluded");
    }
    return file;
  }

  async scan(): Promise<Listing> {
    type Folder = Entry & { projectRoot?: string };
    const pending: Folder[] = [{ name: "", path: "" }];
    const entries: Entry[] = [];
    const sidecars = new Set<string>();
    let skipped = 0;
    const visit = async (folder: Folder) => {
      const { path: parent, unityMetadata: inherited, projectRoot } = folder;
      try {
        const children = this.synology
          ? await this.synology.children(parent)
          : await readdir(await this.resolve(parent), {
              withFileTypes: true,
            });
        // Unity keeps GUIDs in neighboring .meta files, including for folders.
        // Leave unmatched metadata visible in the library.
        const siblings = new Map(children.map((child) => [child.name, child]));
        const project = children.some(
          (child) =>
            child.isFile() && unrealProject(child.name) && allowed(child.name),
        )
          ? parent
          : projectRoot;
        for (const child of children) {
          if (
            project === undefined &&
            child.isFile() &&
            child.name.endsWith(".meta")
          ) {
            const original = siblings.get(child.name.slice(0, -5));
            if (original?.isFile() || original?.isDirectory()) continue;
          }
          const path = parent ? parent + "/" + child.name : child.name;
          if (child.name.endsWith(metadataSuffix))
            sidecars.add(path.slice(0, -metadataSuffix.length));
          if (!allowed(child.name)) continue;
          const entry: Entry = { name: child.name, path };
          if (
            project === undefined &&
            siblings.get(child.name + ".meta")?.isFile()
          )
            entry.unityMetadata = [...(inherited ?? []), path + ".meta"];
          else if (inherited) entry.unityMetadata = inherited;
          if (child.isDirectory()) {
            if (
              project !== undefined &&
              generatedPath(path.slice(project ? project.length + 1 : 0))
            )
              continue;
            pending.push({ ...entry, projectRoot: project });
          }
          if (child.isFile()) entries.push(entry);
        }
      } catch (error) {
        // A lost connection invalidates the entire scan. An unreadable
        // subfolder on a reachable share can still be reported as skipped.
        if (!parent || (this.synology && !(await this.synology.available())))
          throw error;
        skipped++;
      }
    };
    // Limit in-flight requests even on shares with thousands of directories.
    while (pending.length) {
      if (this.synology) await Promise.all(pending.splice(-4).map(visit));
      else await visit(pending.pop()!);
    }
    const collator = new Intl.Collator(undefined, {
      numeric: true,
      sensitivity: "base",
    });
    entries.sort(
      (a, b) =>
        collator.compare(a.name, b.name) || collator.compare(a.path, b.path),
    );
    return {
      root: this.root,
      entries: attachCovers(entries),
      sidecars,
      skipped,
    };
  }
}

// A matching artist-supplied cover belongs to its asset. Unmatched images
// stay visible, including covers whose originals have been moved.
function attachCovers(entries: Entry[]) {
  const covers = new Map<string, string>();
  const views = new Map<string, string[]>();
  const renders = new Map<string, string[]>();
  for (const { path } of entries) {
    const match = path.match(/^(.+)\.preview\.(png|jpe?g|webp)$/i);
    if (match) covers.set(match[1], path);
    const view = path.match(viewPattern);
    const render = path.match(renderPattern);
    const owner = view?.[1] ?? render?.[1];
    if (owner) {
      const map = view ? views : renders;
      if (!map.has(owner)) map.set(owner, []);
      map.get(owner)!.push(path);
    }
  }
  const used = new Set<string>();
  for (const entry of entries) {
    const saved = views.get(entry.path);
    const frames = renders.get(entry.path);
    if (saved) {
      entry.savedViews = saved;
      for (const path of saved) used.add(path);
    }
    if (frames) {
      entry.renderCover = frames[0];
      for (const path of frames) used.add(path);
    }
    const stem = entry.path.replace(/\.[^./]+$/, "");
    const cover = covers.get(stem);
    if (cover) {
      entry.cover = cover;
      used.add(cover);
    }
  }
  return entries.filter((entry) => !used.has(entry.path));
}
