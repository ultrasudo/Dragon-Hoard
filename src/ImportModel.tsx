import type { ImportFile } from "./inboxFiles";
import { FolderPlus, Plus, X } from "lucide-react";
import { useState } from "react";
import { bytes } from "./api";
import { assetKind, extension, isArchive } from "./formats";
import { Picker } from "./ImportPicker";
import {
  archiveFormats,
  isModel,
  materialQualities,
  materialQuality,
  modelQualities,
  planVariants,
  suggestVariant,
  type MaterialQuality,
  type ModelUpload,
  type Variant,
} from "./modelFiles";

type Materials = ModelUpload["materials"];

export function modelCandidate(name: string) {
  return isArchive(name) || assetKind(name) === "3D models";
}

export function useModelImport(
  primary: ImportFile,
  formats: ImportFile[],
  destination: string,
  initial: Materials = [],
) {
  const [newQuality, setNewQuality] = useState<Variant["quality"] | "Auto">(
    "Auto",
  );
  const [materials, setMaterials] = useState<Materials>(initial);
  const [edits, setEdits] = useState(new Map<ImportFile, Variant>());
  const variants = [];
  const other = [];
  for (const file of [primary, ...formats]) {
    const variant = edits.get(file) ?? suggestVariant(file.name);
    if (modelCandidate(file.name)) variants.push({ file, variant });
    else if (file !== primary) other.push(file);
  }
  const active = variants.some(({ variant }) => isModel(variant));
  const plan = planVariants(variants, primary, destination);
  const upload = active
    ? {
        variants: [...plan.variants.values()],
        materials,
      }
    : undefined;
  function edit(files: ImportFile[], patch: Partial<Variant>) {
    const next = new Map(edits);
    for (const file of files)
      next.set(file, {
        ...(next.get(file) ?? suggestVariant(file.name)),
        ...patch,
      });
    setEdits(next);
  }
  return {
    primary,
    variants,
    other,
    upload,
    formats: formats.map((file) => {
      const name = plan.variants.get(file)?.name;
      return active && name && name !== file.name ? { name, file } : file;
    }),
    conflict:
      plan.conflict ||
      (!active && plan.repeated
        ? "Select the 3D format inside these archives to use model qualities."
        : ""),
    newQuality,
    setNewQuality,
    edit,
    materials,
    setMaterials,
    changed: active && (edits.has(primary) || isArchive(primary.name)),
  };
}

export function VariantFields({
  model,
  remove,
}: {
  model: ReturnType<typeof useModelImport>;
  remove: (file: ImportFile) => void;
}) {
  const { primary, variants, edit } = model;
  const unmarked = variants.filter(
    ({ variant }) =>
      isArchive(variant.name) &&
      variant.format === extension(variant.name).toUpperCase(),
  );
  return (
    <div className="model-variants">
      {unmarked.length > 1 && (
        <label className="archive-batch">
          Format for {unmarked.length} unmarked archives
          <select
            value=""
            onChange={(event) =>
              edit(
                unmarked.map((row) => row.file),
                { format: event.target.value },
              )
            }
          >
            <option value="" disabled>
              Choose format
            </option>
            {archiveFormats.map((format) => (
              <option key={format}>{format}</option>
            ))}
          </select>
        </label>
      )}
      <div className="variant-head" aria-hidden="true">
        <span>Model file</span>
        <span>Format</span>
        <span>Quality</span>
      </div>
      <div className="variant-list">
        {variants.map(({ file, variant }, index) => (
          <div className="variant-row" key={index + "-" + file.name}>
            <div title={file.name}>
              <span>{file.name}</span>
              <small>
                {file === primary && "Main · "}
                {bytes(file.size)}
              </small>
            </div>
            {isArchive(file.name) ? (
              <select
                aria-label={"Format of " + file.name}
                value={variant.format}
                onChange={(e) => edit([file], { format: e.target.value })}
              >
                <option>{extension(file.name).toUpperCase()}</option>
                {archiveFormats.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            ) : (
              <span>{variant.format}</span>
            )}
            <select
              aria-label={"Quality of " + file.name}
              value={variant.quality}
              onChange={(e) =>
                edit([file], { quality: e.target.value as Variant["quality"] })
              }
            >
              {modelQualities.map((q) => (
                <option key={q}>{q}</option>
              ))}
            </select>
            {file !== primary && (
              <button
                aria-label={"Remove " + file.name}
                onClick={() => remove(file)}
              >
                <X />
              </button>
            )}
          </div>
        ))}
      </div>
      {!model.upload && (
        <small>
          Dragon Hoard checks for Unreal projects and assets after import.
          Choose a format if you already know what’s inside.
        </small>
      )}
    </div>
  );
}

export function MaterialFields({
  files,
  change,
  error,
}: {
  files: Materials;
  change: (next: Materials) => void;
  error: (message: string) => void;
}) {
  const [quality, setQuality] = useState<MaterialQuality | "Auto">("Auto");
  function update(next: Materials) {
    const paths = next.map(
      (m) => m.quality + "/" + m.path.normalize().toLowerCase(),
    );
    if (new Set(paths).size !== paths.length)
      return error(
        "Two materials have the same path at this quality. Choose another quality or remove one.",
      );
    change(next);
    error("");
  }
  function add(selected: File[]) {
    const next: Materials = [];
    for (const file of selected) {
      const path = file.webkitRelativePath || file.name;
      if (path.split("/").some((part) => part.startsWith("."))) continue;
      next.push({
        path,
        file,
        quality: quality === "Auto" ? materialQuality(path) : quality,
      });
    }
    if (!next.length) return error("Choose a folder with material files.");
    update([...files, ...next]);
  }
  const groups = new Map<MaterialQuality, Materials>();
  for (const item of files) {
    const group = groups.get(item.quality) ?? [];
    group.push(item);
    groups.set(item.quality, group);
  }
  return (
    <section className="materials">
      <b>Materials &amp; textures</b>
      <small>
        Add files or folders per quality. Shared files go with every set.
      </small>
      <div className="material-actions">
        <select
          aria-label="Quality for new materials"
          value={quality}
          onChange={(e) => setQuality(e.target.value as typeof quality)}
        >
          <option value="Auto">Auto quality</option>
          {materialQualities.map((q) => (
            <option key={q}>{q}</option>
          ))}
        </select>
        <Picker
          inputLabel="Material files"
          title="Add files"
          multiple
          choose={add}
        >
          <Plus />
        </Picker>
        <Picker
          inputLabel="Material folder"
          title="Add folder"
          directory
          multiple
          choose={add}
        >
          <FolderPlus />
        </Picker>
      </div>
      {[...groups].map(([level, items]) => (
        <div className="material-group" key={level}>
          <div className="material-row">
            <select
              aria-label={"Change " + level + " material quality"}
              value={level}
              onChange={(event) =>
                update(
                  files.map((m) =>
                    m.quality === level
                      ? { ...m, quality: event.target.value as MaterialQuality }
                      : m,
                  ),
                )
              }
            >
              {materialQualities.map((q) => (
                <option key={q}>{q}</option>
              ))}
            </select>
            <span>
              {items.length} {items.length === 1 ? "file" : "files"} ·{" "}
              {bytes(items.reduce((sum, m) => sum + m.file.size, 0))}
            </span>
            <button
              aria-label={"Remove " + level + " materials"}
              onClick={() => update(files.filter((m) => m.quality !== level))}
            >
              <X />
            </button>
          </div>
          <div className="material-list">
            {items.map((m) => (
              <button
                key={m.path}
                title={m.path}
                aria-label={"Remove " + level + " " + m.path}
                onClick={() => update(files.filter((other) => other !== m))}
              >
                <span>{m.path}</span>
                <X />
              </button>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}
