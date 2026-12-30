import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import { fileUrl } from "./api";
import type { RequestTransfer } from "./OfflineControls";
import type { Asset } from "./catalog";
import { materialsFor, modelQualities, variantFor } from "./modelFiles";

export function ModelChoices({
  entry,
  path,
  choose,
}: {
  entry: Asset;
  path: string;
  choose: (path: string) => void;
}) {
  const model = entry.files?.model;
  const choices = [entry.path, ...(entry.files?.formats ?? [])].map((file) => {
    const variant = variantFor(model, entry.path, file);
    return { ...variant, path: file };
  });
  const current = choices.find((c) => c.path === path)!;
  const formats = [...new Set(choices.map((c) => c.format))];
  const levels = choices
    .filter((c) => c.format === current.format)
    .sort(
      (a, b) =>
        modelQualities.indexOf(a.quality) - modelQualities.indexOf(b.quality),
    );
  function best(format: string) {
    if (format === current.format) return current;
    const matches = choices.filter((c) => c.format === format);
    return matches.find((c) => c.quality === current.quality) ?? matches[0];
  }
  return (
    <>
      {formats.length > 1 && (
        <label className="field asset-formats">
          File format
          <select
            aria-label="File format"
            value={path}
            onChange={(e) => choose(e.target.value)}
          >
            {formats.map((format) => (
              <option key={format} value={best(format).path}>
                {format || "Other"}
              </option>
            ))}
          </select>
        </label>
      )}
      {levels.length > 1 ? (
        <label className="field asset-formats">
          Model quality
          <select
            aria-label="Model quality"
            value={path}
            onChange={(e) => choose(e.target.value)}
          >
            {levels.map((choice) => (
              <option key={choice.path} value={choice.path}>
                {choice.quality} · {choice.name}
                {choice.path === entry.path ? " (main)" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : (
        current.quality !== "Default" && (
          <p>
            {current.format} · {current.quality}
          </p>
        )
      )}
    </>
  );
}

export function useMaterialSelection(
  entry: Asset,
  path: string,
  offline: boolean,
) {
  const asset = entry.path;
  const model = entry.files?.model;
  const { quality } = variantFor(model, asset, path);
  const sets = new Set(model?.materials.map((m) => m.quality));
  if (sets.size > 1) sets.delete("Shared");
  const levels = [...sets];
  const [selected, select] = useState("");
  const local = new Set(entry.localFiles);
  const ready = (level: string) =>
    !model || materialsFor(asset, model, level).every((m) => local.has(m.path));
  const options = offline ? levels.filter(ready) : levels;
  const level =
    options.find((q) => q === selected) ??
    options.find((q) => q === quality) ??
    options[0];
  const files = useMemo(
    () => (model && level ? materialsFor(asset, model, level) : []),
    [asset, model, level],
  );
  const cached = local.has(path) && ready(level);
  return { options, levels, selected, select, level, files, cached };
}

export function ModelMaterials({
  selection,
  asset,
  library,
  path,
  offline,
  request,
}: {
  selection: ReturnType<typeof useMaterialSelection>;
  asset: string;
  library: string;
  path: string;
  offline: boolean;
  request?: RequestTransfer;
}) {
  const { options, levels, selected, select, level, files, cached } = selection;
  const keep = request && (
    <section className="offline-actions">
      <button
        disabled={offline}
        onClick={() =>
          request({
            kind: "variant",
            path: asset,
            variant: path,
            quality: level,
          })
        }
      >
        <Download />
        {cached ? "Update local selection" : "Keep selection offline"}
      </button>
    </section>
  );
  if (!level) return keep;
  const available = !offline || cached;
  const url =
    "/api/model?" +
    new URLSearchParams({ library, asset, variant: path, quality: level });
  return (
    <>
      <section className="model-materials">
        <label className="field asset-formats">
          Material quality
          <select
            aria-label="Material quality"
            value={level}
            onChange={(e) => select(e.target.value)}
          >
            {options.map((q) => (
              <option key={q}>{q}</option>
            ))}
          </select>
        </label>
        {selected && levels.length > 1 && (
          <button className="match-quality" onClick={() => select("")}>
            Match model quality
          </button>
        )}
        <details>
          <summary>
            {files.length} material {files.length === 1 ? "file" : "files"}
          </summary>
          {files.map((file) =>
            available ? (
              <a
                key={file.path}
                className="asset-license"
                download
                href={fileUrl(file.path) + "&download"}
              >
                <Download />
                {file.name}
                {file.quality !== level && " (shared)"}
              </a>
            ) : (
              <p key={file.path}>
                {file.name}
                {file.quality !== level && " (shared)"}
              </p>
            ),
          )}
        </details>
        {available && (
          <a className="asset-license" href={url} download>
            <Download /> Model + materials (ZIP)
          </a>
        )}
      </section>
      {keep}
    </>
  );
}
