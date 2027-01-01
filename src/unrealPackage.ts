// Unreal serializes little-endian package summaries and length-prefixed
// FStrings (negative length for UTF-16, terminator included in either case).
class Reader {
  private view: DataView;
  constructor(
    private data: Uint8Array,
    public offset = 0,
  ) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  int() {
    const value = this.view.getInt32(this.offset, true);
    this.offset += 4;
    return value;
  }
  count(limit = 4096) {
    const count = this.int();
    if (count < 0 || count > limit) throw new RangeError();
    return count;
  }
  skip(length: number) {
    this.offset += length;
    if (this.offset > this.data.length) throw new RangeError();
  }
  string() {
    const units = this.int();
    if (!units) return "";
    const start = this.offset;
    const width = units < 0 ? 2 : 1;
    this.skip(Math.abs(units) * width);
    const end = this.offset - width;
    if (this.data[end] || this.data[this.offset - 1]) throw new RangeError();
    return new TextDecoder(width === 2 ? "utf-16le" : "utf-8").decode(
      this.data.subarray(start, end),
    );
  }
}

// FPackageFileSummary. The object version numbers are serialization
// milestones, independent of the editor's major/minor release numbers.
function summary(bytes: Uint8Array, assumedUE5: number) {
  const r = new Reader(bytes);
  if (r.int() >>> 0 !== 0x9e2a83c1) return; // PACKAGE_FILE_TAG
  const legacy = r.int();
  if (legacy > -6 || legacy < -9) return;
  r.skip(4); // legacy UE3 version
  const version = r.int();
  const version5 = legacy <= -8 ? r.int() : 0;
  const ue4 = version || 522;
  const ue5 =
    version5 ||
    (!version && legacy <= -8 ? (legacy === -9 ? 1016 : assumedUE5) : 0);
  r.skip(4); // licensee version
  const hash = ue5 >= 1016;
  if (hash) r.skip(20);
  let size = hash ? r.int() : 0;
  r.skip(r.count() * 20); // optimized GUID/version pairs
  if (!hash) size = r.int();
  const folder = r.string();
  // Modern cooked packages can retain the original package name even
  // after the user renames the .uasset outside Unreal Editor.
  const savedName =
    ue5 && folder.startsWith("/")
      ? folder.split("/").pop()?.toLowerCase()
      : undefined;
  const filtered = r.int() < 0; // PKG_FilterEditorOnly
  const nameCount = r.int(),
    names = r.int();
  if (names < r.offset || names > size || size <= 0) return;
  if (ue5 >= 1008) r.skip(8); // soft object paths
  if (!filtered && ue4 >= 516) r.string(); // localization ID
  if (ue4 >= 459) r.skip(8); // gatherable text
  const exportCount = r.int(),
    exports = r.int();
  const importCount = r.int(),
    imports = r.int();
  if (ue5 >= 1015) r.skip(16); // Verse cells
  if (ue5 >= 1014) r.skip(4); // metadata
  const depends = r.int();
  const tables = {
    size,
    savedName,
    ue4,
    nameCount,
    names,
    exportCount,
    exports,
    importCount,
    imports,
    depends,
  };
  // Unversioned cooked packages can have several summary layouts. Only
  // trust them after validating the table boundaries and class references.
  if (!version && !version5) return tables;
  if (ue4 >= 384) r.skip(8); // soft package references
  if (ue4 >= 510) r.skip(4); // searchable names
  const thumbnails = r.int();
  if (ue5 >= 1018) r.skip(8); // import type hierarchies
  if (!hash) r.skip(16);
  if (!filtered && ue4 >= 518) r.skip(ue4 < 520 ? 32 : 16);
  r.skip(r.count() * 8); // generations
  for (let i = 0; i < (ue4 >= 444 ? 2 : 1); i++) {
    if (ue4 >= 336) {
      r.skip(10);
      r.string(); // engine branch
    } else r.skip(4);
  }
  r.skip(4); // compression flags
  if (r.int() !== 0) return; // compressed chunks
  r.skip(4); // package source
  for (let i = r.count(); i > 0; i--) r.string();
  if (legacy > -7 && r.int() !== 0) return;
  const registry = r.int();
  if (r.offset > names) return;
  return {
    ...tables,
    thumbnails,
    registry,
    dependencies: !filtered && ue4 >= 521,
  };
}

type Tables = NonNullable<ReturnType<typeof summary>>;
export type ReadRange = (offset: number, length: number) => Promise<Uint8Array>;
type Source = "registry" | "thumbnail" | "export";

function identified(value: string, source: Source) {
  const className = value.split(".").pop()!;
  if (
    /^[A-Za-z_][A-Za-z_0-9]{0,159}$/.test(className) &&
    !["None", "Class", "Package", "Object"].includes(className)
  )
    return { className, source };
}

function fromIndex(
  bytes: Uint8Array,
  stem: string,
  source: "thumbnail" | "registry",
  dependencies: boolean,
) {
  const r = new Reader(bytes);
  const registry = source === "registry";
  if (registry && dependencies) r.skip(8);
  const count = r.count();
  let firstObject: { name: string; type: string } | undefined;
  for (let i = 0; i < count; i++) {
    // The thumbnail table stores the same pair in the opposite order.
    const first = r.string(),
      second = r.string();
    const name = registry ? first : second;
    const type = registry ? second : first;
    const tags = registry ? r.count(65536) : 0;
    if (!registry) r.skip(4);
    if (name && (count === 1 || name.split(".").pop()!.toLowerCase() === stem))
      return identified(type, source);
    // Blueprint packages often contain a named object and its generated
    // class. This pair is unambiguous even if the filename has changed.
    if (count === 2) {
      if (!firstObject) firstObject = { name, type };
      else if (
        name === firstObject.name + "_C" &&
        type.endsWith("GeneratedClass")
      )
        return identified(firstObject.type, source);
      else if (
        firstObject.name === name + "_C" &&
        firstObject.type.endsWith("GeneratedClass")
      )
        return identified(type, source);
    }
    for (let j = 0; j < tags; j++) {
      r.string();
      r.string();
    }
  }
}

function exportLayout(t: Tables) {
  const imports = (t.exports - t.imports) / t.importCount;
  const exports = (t.depends - t.exports) / t.exportCount;
  return (
    t.names < t.imports &&
    t.imports < t.exports &&
    t.exports < t.depends &&
    t.depends <= t.size &&
    t.depends <= 256 * 1024 &&
    t.nameCount > 0 &&
    t.nameCount <= 32768 &&
    [28, 32, 36, 40].includes(imports) &&
    Number.isInteger(exports) &&
    exports >= 64 &&
    exports <= 128 &&
    exports % 4 === 0
  );
}

// A material frequently imports textures. Resolve the matching top-level
// export's ClassIndex instead of taking the first known name in the file.
function fromExports(bytes: Uint8Array, t: Tables, stem: string) {
  const r = new Reader(bytes, t.names);
  const names: string[] = [];
  for (let i = 0; i < t.nameCount; i++) {
    names.push(r.string());
    if (t.ue4 >= 504) r.skip(4); // name hashes
  }
  if (r.offset > t.imports) return;
  const assetName = t.savedName || stem;
  const exportSize = (t.depends - t.exports) / t.exportCount;
  const importSize = (t.exports - t.imports) / t.importCount;
  for (let i = 0; i < t.exportCount; i++) {
    r.offset = t.exports + i * exportSize;
    const index = -r.int() - 1;
    if (index < 0 || index >= t.importCount) continue;
    r.skip(t.ue4 >= 508 ? 8 : 4); // super, template
    if (r.int() !== 0) continue; // outer
    const name = names[r.int()]?.toLowerCase();
    if (
      !name ||
      (name !== assetName && name !== assetName + "_c" && t.exportCount !== 1)
    )
      continue;
    r.offset = t.imports + index * importSize + 8;
    if (names[r.int()] !== "Class") continue;
    r.skip(8);
    const type = names[r.int()];
    if (type) return identified(type, "export");
  }
}

export async function packageClass(stem: string, read: ReadRange) {
  const prefix = await read(0, 8192);
  // Unversioned UE5 packages omit the engine version. Try the known
  // cooked layouts, including those before the soft-object-path table.
  for (const version of [1008, 1000, 1014, 1015]) {
    const t = summary(prefix, version);
    if (!t) return;
    if ("registry" in t) {
      for (const source of ["registry", "thumbnail"] as const) {
        const offset = source === "registry" ? t.registry : t.thumbnails;
        if (offset < t.names || offset >= t.size) continue;
        const length = Math.min(t.size - offset, 16384);
        const bytes =
          offset + length <= prefix.length
            ? prefix.subarray(offset, offset + length)
            : await read(offset, length);
        try {
          const result = fromIndex(bytes, stem, source, t.dependencies);
          if (result) return result;
        } catch {
          /* An incomplete index can still have a valid alternate table. */
        }
      }
    }
    if (exportLayout(t)) {
      const bytes =
        prefix.length >= t.depends ? prefix : await read(0, t.depends);
      if (bytes.length >= t.depends) return fromExports(bytes, t, stem);
    }
    if ("registry" in t) return;
  }
}

// Editor packages point to FObjectThumbnail records from the thumbnail
// index. Cooked packages often omit the index altogether.
export async function thumbnailData(path: string, read: ReadRange) {
  const t = summary(await read(0, 8192), 0);
  if (
    !t ||
    !("thumbnails" in t) ||
    t.thumbnails < t.names ||
    t.thumbnails >= t.size
  )
    return;
  const r = new Reader(
    await read(t.thumbnails, Math.min(65536, t.size - t.thumbnails)),
  );
  const count = r.count();
  const stem = path
    .split("/")
    .pop()!
    .replace(/\.[^.]+$/, "")
    .toLowerCase();
  let offset = 0;
  for (let i = 0; i < count; i++) {
    r.string();
    const name = r.string().split(".").pop()!.toLowerCase();
    const position = r.int();
    if (position < t.names || position + 12 > t.size) continue;
    if (count === 1 || name === stem || name === t.savedName) {
      offset = position;
      break;
    }
  }
  if (!offset) return;
  const record = new Reader(await read(offset, 12));
  const width = record.int(),
    height = Math.abs(record.int());
  const length = record.count(2 * 1024 ** 2);
  if (
    width <= 0 ||
    !height ||
    width > 2048 ||
    height > 2048 ||
    !length ||
    offset + 12 + length > t.size
  )
    return;
  const image = await read(offset + 12, length);
  if (image.length === length) return image;
}
