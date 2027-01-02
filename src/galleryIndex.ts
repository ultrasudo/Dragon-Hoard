import { hasLocalFiles } from "./offlineGroup";
import type { ArchiveSummary } from "./archives/reader";
import { previewTypes } from "./artwork";
import { assetKind, canHide, mediaType, type Kind } from "./formats";
import type { Entry } from "./library";
import { pageSize } from "./limits";
import type { PackIndex } from "./packs";

interface Row {
  entry: Entry;
  archive?: ArchiveSummary;
  packId?: string;
  tags: string[];
  kind: Kind;
  previewOnly: boolean;
  local?: boolean;
  text: string;
}

function galleryKind(entry: Entry, archive?: ArchiveSummary): Kind {
  if (entry.hdri || entry.files?.hdri) return "HDRIs";
  const primary = assetKind(entry.name);
  if (primary === "Video" && entry.files?.learning) return "Tutorials";
  const model = entry.files?.model;
  if (model?.primaryMap || model?.materialSet || primary === "Materials")
    return "Materials";
  if (
    archive?.projects ||
    model?.variants.some(
      (v) => v.name === entry.name && v.format === "Unreal project",
    )
  )
    return "Unreal projects";
  if (archive?.assets || archive?.maps) return "Unreal assets";
  if (model && !primary.startsWith("Unreal")) return "3D models";
  return primary;
}

// Counts describe the whole scope, independent of the current search.
// Keep only the last filter so paging and typing can reuse its matches.
class Scope {
  private rows: Row[] = [];
  private kinds = new Map<Kind, number>();
  private tags = new Map<string, number>();
  private last?: { query: string; tag: string; kind: string; rows: Row[] };

  add(row: Row) {
    this.rows.push(row);
    this.kinds.set(row.kind, (this.kinds.get(row.kind) ?? 0) + 1);
    for (const tag of row.tags)
      this.tags.set(tag, (this.tags.get(tag) ?? 0) + 1);
  }

  page(params: URLSearchParams) {
    const query = params.get("q")?.trim().normalize().toLowerCase() ?? "";
    const kind = params.get("kind") ?? "";
    const tag = params.get("tag")?.normalize().toLowerCase() ?? "";
    const offset = Math.max(0, Math.trunc(Number(params.get("offset"))) || 0);
    const previous = this.last;
    let rows = this.rows;
    if (query || kind || tag) {
      const narrower =
        previous &&
        previous.kind === kind &&
        previous.tag === tag &&
        query.includes(previous.query);
      if (narrower) rows = previous.rows;
      if (!narrower || previous.query !== query) {
        rows = query.includes("\0")
          ? []
          : rows.filter(
              (row) =>
                (!kind || row.kind === kind) &&
                (!tag || row.tags.includes(tag)) &&
                (!query || row.text.includes(query)),
            );
        this.last = { query, kind, tag, rows };
      }
    }
    return {
      total: this.rows.length,
      kinds: [...this.kinds].sort(),
      tags: [...this.tags].sort(),
      matched: rows.length,
      rows: rows.slice(offset, offset + pageSize),
    };
  }
}

class Views {
  readonly assets = new Scope();
  readonly hidden = new Scope();
  readonly local = new Scope();
  readonly artwork = new Scope();

  add(row: Row, artwork: boolean, local: boolean) {
    (row.previewOnly ? this.hidden : this.assets).add(row);
    if (artwork) this.artwork.add(row);
    if (local && !row.previewOnly) this.local.add(row);
  }
}

export class GalleryIndex {
  private all = new Views();
  private licenses = new Scope();
  private byPack = new Map<string, Views>();
  readonly packs;
  readonly previewOnlyCount: number;

  constructor(
    entries: Entry[],
    index: PackIndex,
    hidden: Set<string>,
    tagsByPath: Map<string, string[]>,
    credits: Map<string, string>,
    readonly copies?: Set<string>,
    archives?: Map<string, ArchiveSummary>,
  ) {
    this.packs = index.packs;
    for (const pack of this.packs) this.byPack.set(pack.id, new Views());
    let count = 0;
    for (const entry of entries) {
      const previewOnly = hidden.has(entry.path);
      if (previewOnly) count++;
      const pack = index.include(entry, previewOnly);
      const tags = tagsByPath.get(entry.path) ?? [];
      const model = entry.files?.model;
      const archive = archives?.get(entry.path);
      const kind = galleryKind(entry, archive);
      // A NUL separates fields so a literal search cannot straddle two values.
      const credit = credits.get(entry.path);
      const text =
        !pack &&
        !credit &&
        !tags.length &&
        !entry.files &&
        !entry.unrealFiles &&
        !archive
          ? entry.path.normalize().toLowerCase()
          : [
              entry.path,
              entry.hdri?.owner,
              entry.files?.hdri ? "hdri" : undefined,
              entry.files?.toneMapped?.length
                ? "tone-mapped tonemapped"
                : undefined,
              ...(entry.hdri
                ? ["hdri", ...Object.values(entry.hdri.resolutions)]
                : []),
              archive?.project,
              pack?.name,
              credit,
              ...tags,
              ...(entry.files?.formats ?? []),
              ...(entry.files?.learning?.lessons ?? []),
              ...(entry.files?.learning?.resources ?? []),
              ...(entry.unrealFiles ?? []),
              ...(model?.variants.map(
                (v) => v.format + " " + (v.projection ?? v.quality),
              ) ?? []),
              model?.primaryMap?.name,
              model?.primaryMap?.map,
              ...(model?.materials.map((m) => m.path + " " + (m.map ?? "")) ??
                []),
            ]
              .join("\0")
              .normalize()
              .toLowerCase();
      const row: Row = {
        entry,
        archive,
        packId: pack?.id,
        tags,
        kind,
        previewOnly,
        text,
      };
      const artwork =
        canHide(kind) && previewTypes.includes(mediaType(entry.name));
      const local = !!copies && hasLocalFiles(entry, copies);
      if (copies) row.local = local;
      const document = entry.files?.licenseFile;
      if (document && !entry.hdri?.inheritedLicense)
        this.licenses.add({
          ...row,
          text: text + "\0" + document.normalize().toLowerCase(),
        });
      this.all.add(row, artwork, local);
      if (pack) this.byPack.get(pack.id)!.add(row, artwork, local);
    }
    this.previewOnlyCount = count;
  }

  page(params: URLSearchParams) {
    if (params.get("view") === "licenses") return this.licenses.page(params);
    const pack = params.get("pack");
    const views = pack ? (this.byPack.get(pack) ?? new Views()) : this.all;
    const scope = params.has("artwork")
      ? views.artwork
      : params.get("view") === "preview-only"
        ? views.hidden
        : params.get("view") === "local"
          ? views.local
          : views.assets;
    return scope.page(params);
  }
}
