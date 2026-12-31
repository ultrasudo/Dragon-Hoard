import type { ReactNode } from "react";
import { FolderPlus, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { bytes } from "./api";
import { isModelFile, extension, isArchive, substanceFormat } from "./formats";
import { Picker } from "./ImportPicker";
import { prepareMaterials } from "./textureSize";
import { canBeHdri, separateHdriSizes } from "./hdri";
import {
  archiveFormats,
  isModel,
  materialQualities,
  modelQualities,
  planVariants,
  projections,
  suggestVariant,
  type MaterialQuality,
  type MaterialInput,
  type Variant,
} from "./modelFiles";

type FileInfo = Pick<File, "name" | "size">;
type Materials<T> = MaterialInput<T | File>[];
type Replace<T> = (file: T, label: string) => ReactNode;

export function useModelImport<T extends FileInfo>(
  primary: T,
  formats: T[],
  destination: string,
  initial: Materials<T> = [],
  initialVariants = new Map<T, Variant>(),
) {
  const [newQuality, setNewQuality] = useState<Variant["quality"] | "Auto">(
    "Auto",
  );
  const [materials, setMaterials] = useState<Materials<T>>(initial);
  const [readingTextures, setReadingTextures] = useState(false);
  const [edits, setEdits] = useState(initialVariants);
  const substance = !!substanceFormat(primary.name);
  const isVariant = (name: string) =>
    substance ? !!substanceFormat(name) : isModelFile(name);
  const variants = [];
  const other = [];
  for (const file of [primary, ...formats]) {
    const variant = edits.get(file) ?? suggestVariant(file.name);
    if (isVariant(file.name)) variants.push({ file, variant });
    else if (file !== primary) other.push(file);
  }
  const active = substance || variants.some(({ variant }) => isModel(variant));
  const plan = planVariants(variants, primary, destination);
  const upload = active
    ? {
        variants: [...plan.variants.values()],
        materials,
      }
    : undefined;
  function edit(files: T[], patch: Partial<Variant>) {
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
    substance,
    isVariant,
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
    readingTextures,
    setReadingTextures,
    changed:
      substance || (active && (edits.has(primary) || isArchive(primary.name))),
  };
}

export function VariantFields<T extends FileInfo>({
  model,
  remove,
  replace,
  addRaw,
  error,
}: {
  model: ReturnType<typeof useModelImport<T>>;
  remove: (file: T) => void;
  replace?: Replace<T>;
  addRaw: (file: File) => void;
  error: (message: string) => void;
}) {
  const { primary, variants, edit, substance } = model;
  const unmarked = variants.filter(
    ({ variant }) =>
      isArchive(variant.name) &&
      variant.format === extension(variant.name).toUpperCase(),
  );
  return (
    <div className={substance ? "model-variants substance" : "model-variants"}>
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
        <span>{substance ? "Material file" : "Model file"}</span>
        <span>Format</span>
        <span>{substance ? "Projection" : "Quality"}</span>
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
              {replace?.(file, file.name)}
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
              <span title={substanceFormat(file.name)}>{variant.format}</span>
            )}
            {substance ? (
              <select
                aria-label={"Projection of " + file.name}
                value={variant.projection ?? ""}
                onChange={(e) =>
                  edit([file], {
                    projection: projections.find((p) => p === e.target.value),
                  })
                }
              >
                <option value="">Unspecified</option>
                {projections.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            ) : (
              <select
                aria-label={"Quality of " + file.name}
                value={variant.quality}
                onChange={(e) =>
                  edit([file], {
                    quality: e.target.value as Variant["quality"],
                  })
                }
              >
                {modelQualities.map((q) => (
                  <option key={q}>{q}</option>
                ))}
              </select>
            )}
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
      {model.upload && !substance && (
        <div className="raw-file">
          <Picker
            title="Add raw file"
            inputLabel="Raw model file"
            choose={([file]) => {
              if (!isModelFile(file.name))
                return error("Choose a model or archive for the raw file.");
              error("");
              addRaw(file);
            }}
          >
            <Plus />
          </Picker>
          <small>Keep the source model alongside its quality levels.</small>
        </div>
      )}
      {!model.upload && (
        <small>
          Dragon Hoard checks for Unreal projects and assets after import.
          Choose a format if you already know what’s inside.
        </small>
      )}
    </div>
  );
}

export function MaterialFields<T extends FileInfo>({
  model,
  error,
  replace,
}: {
  model: ReturnType<typeof useModelImport<T>>;
  replace?: Replace<T | File>;
  error: (message: string) => void;
}) {
  const {
    materials: files,
    setMaterials,
    readingTextures,
    setReadingTextures,
  } = model;
  const [quality, setQuality] = useState<MaterialQuality | "Auto">("Auto");
  const scan = useRef<AbortController | null>(null);
  useEffect(() => () => scan.current?.abort(), []);
  function update(proposed: Materials<T>) {
    const next = separateHdriSizes(proposed);
    const paths = next.map(
      (m) => m.quality + "/" + m.path.normalize().toLowerCase(),
    );
    if (new Set(paths).size !== paths.length)
      return error(
        "Two materials have the same path at this quality. Choose another quality or remove one.",
      );
    setMaterials(next);
    error("");
  }
  async function add(selected: File[]) {
    if (scan.current) return;
    const controller = new AbortController();
    scan.current = controller;
    setReadingTextures(true);
    try {
      const next = await prepareMaterials(selected, quality, controller.signal);
      if (controller.signal.aborted) return;
      if (!next.length) return error("Choose a folder with material files.");
      update([...files, ...next]);
    } finally {
      scan.current = null;
      setReadingTextures(false);
    }
  }
  const groups = new Map<MaterialQuality, Materials<T>>();
  for (const item of files) {
    const group = groups.get(item.quality) ?? [];
    group.push(item);
    groups.set(item.quality, group);
  }
  return (
    <section className="materials">
      <b>
        {model.substance ? "Exported texture maps" : "Materials & textures"}
      </b>
      <small role="status">
        {readingTextures
          ? "Reading texture dimensions…"
          : "Auto quality uses image dimensions first. Shared files go with every set."}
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
                      ? {
                          ...m,
                          quality: event.target.value as MaterialQuality,
                          hdri: undefined,
                        }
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
              <div className="material-item" key={m.path}>
                <span title={m.path}>{m.path}</span>
                {m.dimensions && (
                  <small>
                    {m.dimensions.width} × {m.dimensions.height}
                  </small>
                )}
                {canBeHdri(m.path) && (
                  <label
                    className="hdri-link"
                    title="Share this file with every quality and show it on an HDRI card"
                  >
                    <input
                      type="checkbox"
                      aria-label={"HDRI card for " + m.path}
                      checked={!!m.hdri}
                      onChange={(event) => {
                        const hdri = event.target.checked
                          ? (m.dimensions ?? true)
                          : undefined;
                        update(
                          files.map((item) =>
                            item === m
                              ? { ...m, quality: "Shared", hdri }
                              : item,
                          ),
                        );
                      }}
                    />
                    HDRI card
                  </label>
                )}
                {replace?.(m.file, level + " " + m.path)}
                <button
                  title={"Remove " + m.path}
                  aria-label={"Remove " + level + " " + m.path}
                  onClick={() => update(files.filter((other) => other !== m))}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}
      {files.some((m) => m.hdri) && (
        <small>
          HDRIs stay in Shared and appear in the library for individual
          download.
        </small>
      )}
    </section>
  );
}
