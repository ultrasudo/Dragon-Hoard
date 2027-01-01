import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { Dialog } from "./Dialog";
import { FileChip, Picker } from "./ImportPicker";
import {
  attach,
  AttachmentOptions,
  MaterialAttachments,
} from "./MaterialAttachments";
import { MapField, QualityField } from "./MapFields";
import { CreditFields } from "./CreditFields";
import { LicenseField } from "./LicensePicker";
import { UploadBar } from "./UploadBar";
import { postAssetFiles, type UploadProgress } from "./upload";
import { importBody, type SavedLicense } from "./assetFiles";
import type { TextureRow } from "./materialImport";
import {
  droppedFiles,
  readTextureDrop,
  type TextureDrop,
  type TextureSource,
} from "./textureDrop";
import { bytes } from "./api";
import { substanceFormat } from "./formats";
import { reservedDependencyPath } from "./modelFiles";
import { DependencyFields } from "./DependencyFields";
import { groupUpload, type MaterialGroup as Group } from "./substanceImport";
import { addMaterialDrop, checkMaterial } from "./materialReimport";
import "./materials.css";

function TextureName({ row }: { row: TextureRow }) {
  const folder = row.path.slice(0, row.path.lastIndexOf("/") + 1);
  const size =
    row.dimensions && row.dimensions.width + " × " + row.dimensions.height;
  const details = [folder, size].filter(Boolean).join(" · ");
  return (
    <div title={row.path}>
      <span>{row.file.name}</span>
      {details && <small>{details}</small>}
    </div>
  );
}

function groupFiles({ rows, project, formats = [], previews = [] }: Group) {
  return [
    ...(project
      ? [
          project.primary,
          ...project.formats,
          ...project.dependencies.map((m) => m.file),
        ]
      : []),
    ...rows.map((row) => row.file),
    ...formats,
    ...previews,
  ];
}
const keyOf = (name: string) => name.trim().normalize().toLowerCase();

function problem(groups: Group[]) {
  const names = new Set<string>();
  for (const group of groups) {
    const { name, rows, project } = group;
    if (!name.trim() || /[/\\]/.test(name))
      return "Give each material a folder name.";
    if (names.has(keyOf(name)))
      return "Use different material names or merge their maps.";
    names.add(keyOf(name));
    if (group.formats?.length) {
      const { destination, formats } = groupUpload(group);
      const used = [destination, ...formats.map((f) => f.name)].map(keyOf);
      if (new Set(used).size !== used.length)
        return "Remove duplicate formats from " + name + ".";
    }
    const files = new Set<string>();
    const dependencies = new Set<string>();
    for (const item of project?.dependencies ?? []) {
      const path = keyOf(item.path);
      if (reservedDependencyPath(path))
        return item.path + " conflicts with an asset attachment folder.";
      if (dependencies.has(path))
        return item.path + " appears twice in dependencies.";
      dependencies.add(path);
    }
    for (const row of rows) {
      if (dependencies.has(keyOf(row.path)))
        return row.path + " is already a dependency. Remove the extra copy.";
      const key =
        (project?.materialSet ? "" : row.quality + "/") + keyOf(row.path);
      if (files.has(key))
        return (
          row.path +
          " appears twice at " +
          row.quality +
          ". Remove a copy or change its quality."
        );
      files.add(key);
    }
  }
}

export function ImportMaterials({
  files,
  packType,
  library,
  close,
  imported,
  notice,
}: {
  files: TextureDrop;
  packType?: ReactNode;
  library: string;
  close: () => void;
  imported: (path?: string) => void;
  notice: (message: string) => void;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [unassigned, setUnassigned] = useState<File[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress>();
  const [duplicates, setDuplicates] = useState(0);
  const [checking, setChecking] = useState("");
  const [error, setError] = useState("");
  const [credits, setCredits] = useState({
    creator: "",
    source: "",
    license: "",
  });
  const [license, setLicense] = useState<File | SavedLicense>();
  const [saved, setSaved] = useState<string[]>([]);
  const pending = useRef<AbortController | null>(null);
  const busy = !!progress;
  const count = groups.reduce((n, group) => n + groupFiles(group).length, 0);
  const conflict =
    problem(groups) ||
    (unassigned.length
      ? "Choose a material for each extra file or remove it."
      : "");
  async function add(batch: TextureSource[] | TextureDrop) {
    if (pending.current || (Array.isArray(batch) && !batch.length)) return;
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setReading(true);
    try {
      const input = Array.isArray(batch)
        ? await readTextureDrop(batch, controller.signal)
        : batch;
      const result = await addMaterialDrop(groups, input, controller.signal);
      if (controller.signal.aborted) return;
      setSkipped((n) => n + result.skipped);
      setDuplicates((n) => n + result.duplicates);
      setUnassigned((extra) => [...extra, ...result.unassigned]);
      setGroups(result.groups);
    } catch (reason) {
      if (!controller.signal.aborted) setError((reason as Error).message);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setReading(false);
      }
    }
  }
  useEffect(() => {
    void add(files);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [files]);

  function move(row: TextureRow, choice?: string) {
    const owner = groups.find((group) => group.rows.includes(row));
    if (
      owner &&
      owner.rows.length === 1 &&
      !owner.project &&
      (owner.formats?.length || owner.previews?.length)
    )
      return setError(
        "Remove this material’s attachments before removing its last map.",
      );
    setError("");
    const next = groups.map((group) => ({
      ...group,
      rows: group.rows.filter((item) => item !== row),
    }));
    if (choice) {
      const [type, index] = choice.split("/");
      if (type === "previews" || type === "formats") {
        const target = Number(index);
        const updated = attach(next[target], [row.file], type);
        if (typeof updated === "string") return setError(updated);
        next[target] = updated;
      } else if (Number(choice) === groups.length) {
        next.push({ name: row.path.replace(/\.[^.]+$/, ""), rows: [row] });
      } else next[Number(choice)].rows.push(row);
    }
    setGroups(next.filter((group) => group.rows.length || group.project));
  }
  function finish(paths: string[], skippedFiles = duplicates) {
    if (skippedFiles) {
      const summary = paths.length
        ? paths.length +
          " material" +
          (paths.length === 1 ? "" : "s") +
          " saved. "
        : "";
      notice(
        summary +
          "Skipped " +
          skippedFiles +
          " duplicate file" +
          (skippedFiles === 1 ? "" : "s") +
          ".",
      );
    }
    if (paths.length) imported(paths.length === 1 ? paths[0] : undefined);
    close();
  }
  function newMaterial(group: Group) {
    const { primary, destination, formats, model } = groupUpload(group);
    return {
      url: "/api/import?" + new URLSearchParams({ name: destination }),
      bundle: importBody(
        credits,
        primary,
        formats,
        group.previews ?? [],
        license,
        model,
      ),
    };
  }
  async function submit() {
    if (pending.current || !count || conflict) return;
    const controller = new AbortController();
    pending.current = controller;
    const done = [...saved];
    let reused = duplicates;
    setError("");
    setProgress({ loaded: 0, total: 0 });
    let current = "";
    try {
      // Compare against one catalog snapshot before any write invalidates it.
      const batch = [];
      for (const group of groups) {
        current = group.name.trim();
        setChecking("Checking " + current + " for duplicates…");
        const plan = await checkMaterial(group, library, controller.signal);
        batch.push({ group, plan });
      }
      setChecking("");
      let review = "";
      for (const { group, plan } of batch) {
        controller.signal.throwIfAborted();
        current = group.name.trim();
        if (plan.kind === "conflict") {
          review ||= current + " · " + plan.message;
          continue;
        }
        if (plan.kind !== "unchanged") {
          const { bundle, url } =
            plan.kind === "append" ? plan : newMaterial(group);
          const response = await postAssetFiles(url, library, bundle.body, {
            manifestSize: bundle.size,
            signal: controller.signal,
            onProgress: setProgress,
          });
          if (!response.ok) {
            const message =
              (await response.text()) || "Could not save material.";
            if (response.status === 409) {
              review ||= current + " · " + message;
              continue;
            }
            throw new Error(message);
          }
          done.push(
            plan.kind === "append" ? plan.path : (await response.json()).path,
          );
          setSaved([...done]);
        }
        reused += plan.duplicates;
        setDuplicates(reused);
        setGroups((previous) => previous.filter((g) => g !== group));
      }
      if (review) setError(review);
      else finish(done, reused);
    } catch (reason) {
      setError(
        current +
          " · " +
          (controller.signal.aborted
            ? "Import stopped. Check the library before retrying."
            : (reason as Error).message),
      );
    } finally {
      pending.current = null;
      setProgress(undefined);
      setChecking("");
    }
  }
  return (
    <Dialog
      title="Import materials"
      subtitle="Identical files are skipped. New files are added to matching materials."
      busy={busy}
      close={() => finish(saved)}
    >
      <div
        className="import-content texture-batch"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!reading && !busy) void add(droppedFiles(event.dataTransfer));
        }}
      >
        <fieldset disabled={busy || reading}>
          {!saved.length && packType}
          {unassigned.map((file, index) => (
            <div className="import-row" key={index}>
              <FileChip
                file={file}
                remove={() =>
                  setUnassigned(unassigned.filter((_, i) => i !== index))
                }
              />
              <select
                aria-label={"Attach " + file.name + " to material"}
                value=""
                onChange={(event) => {
                  const target = Number(event.target.value);
                  const updated = attach(groups[target], [file], "formats");
                  if (typeof updated === "string") return setError(updated);
                  setError("");
                  setGroups(
                    groups.map((group, i) => (i === target ? updated : group)),
                  );
                  setUnassigned(unassigned.filter((_, i) => i !== index));
                }}
              >
                <option disabled value="">
                  Attach as other format…
                </option>
                {groups.map((group, i) => (
                  <option value={i} key={i}>
                    {group.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          {skipped > 0 && (
            <small role="status">
              Skipped {skipped} non-texture {skipped === 1 ? "file" : "files"}{" "}
              in the dropped folders.
            </small>
          )}
          {groups.map((group, index) => {
            const { name, rows, project } = group;
            const members = groupFiles(group);
            function update(item: TextureRow, change: Partial<TextureRow>) {
              setGroups(
                groups.map((group, i) =>
                  i === index
                    ? {
                        ...group,
                        rows: rows.map((row) =>
                          row === item ? { ...row, ...change } : row,
                        ),
                      }
                    : group,
                ),
              );
            }
            return (
              <section className="texture-set" key={index}>
                <div className="texture-title">
                  <input
                    aria-label={"Material name " + (index + 1)}
                    value={name}
                    onChange={(e) =>
                      setGroups(
                        groups.map((g, i) =>
                          i === index ? { ...g, name: e.target.value } : g,
                        ),
                      )
                    }
                  />
                  <small>
                    {members.length} {members.length === 1 ? "file" : "files"} ·{" "}
                    {bytes(members.reduce((sum, file) => sum + file.size, 0))}
                  </small>
                  <button
                    className="remove-file"
                    title="Remove material from this import"
                    aria-label={"Remove material " + name}
                    onClick={() =>
                      setGroups(groups.filter((other) => other !== group))
                    }
                  >
                    <X />
                  </button>
                </div>
                {project && (
                  <>
                    <div className="substance-files">
                      <b>
                        {project.formats.length
                          ? "Source files"
                          : "Source file"}
                      </b>
                      <span>
                        {[project.primary, ...project.formats]
                          .map((file) => file.name)
                          .join(" · ")}
                      </span>
                    </div>
                    {substanceFormat(project.primary.name) && (
                      <DependencyFields<File>
                        source={project.primary}
                        materialDrop={add}
                        required={project.required}
                        items={project.dependencies}
                        change={(dependencies) => {
                          setError("");
                          setGroups(
                            groups.map((other) =>
                              other === group
                                ? {
                                    ...group,
                                    project: { ...project, dependencies },
                                  }
                                : other,
                            ),
                          );
                        }}
                        error={setError}
                        reading={setReading}
                      />
                    )}
                  </>
                )}
                {rows.length > 0 && (
                  <div className="texture-head">
                    <h3>Texture maps</h3>
                    <span>Map type</span>
                    <span>Quality</span>
                    <span>Move to</span>
                  </div>
                )}
                {rows.map((row, j) => (
                  <div className="texture-row" key={j}>
                    <TextureName row={row} />
                    <MapField
                      name={row.path}
                      value={row.map}
                      change={(map) => update(row, { map })}
                    />
                    <QualityField
                      name={row.path}
                      value={row.quality}
                      change={(quality) => update(row, { quality })}
                    />
                    <select
                      aria-label={"Move " + row.path}
                      title="Move to another material, previews or other formats"
                      value=""
                      onChange={(event) => move(row, event.target.value)}
                    >
                      <option value="" disabled>
                        Move…
                      </option>
                      {groups.map(
                        (group, i) =>
                          i !== index && (
                            <option value={i} key={i}>
                              {group.name}
                            </option>
                          ),
                      )}
                      <option value={groups.length}>New material</option>
                      <AttachmentOptions groups={groups} row={row} />
                    </select>
                    <button
                      className="remove-file"
                      title={"Remove " + row.path}
                      aria-label={"Remove " + row.path}
                      onClick={() => move(row)}
                    >
                      <X />
                    </button>
                  </div>
                ))}
                <MaterialAttachments
                  group={group}
                  change={(next) => {
                    setError("");
                    setGroups(groups.map((g) => (g === group ? next : g)));
                  }}
                  error={setError}
                />
              </section>
            );
          })}
          <div className="import-row">
            <span>
              {reading
                ? "Checking files…"
                : "Drop maps, Substance files or folders here"}
            </span>
            <Picker
              title="Add maps"
              inputLabel="Add texture maps"
              choose={add}
              multiple
            >
              <Plus />
            </Picker>
          </div>
          <details>
            <summary>Creator, source and license for new materials</summary>
            <div className="import-credits">
              <CreditFields
                fields={credits}
                change={setCredits}
                disabled={busy}
                onError={setError}
              />
              <LicenseField
                library={library}
                file={license}
                choose={(file) => {
                  setLicense(file);
                  if (file && "asset" in file && !credits.license)
                    setCredits({ ...credits, license: file.license });
                }}
              />
            </div>
          </details>
        </fieldset>
      </div>
      {(conflict || error) && <p role="alert">{conflict || error}</p>}
      {progress && (
        <UploadBar progress={progress} finishing={checking || undefined} />
      )}
      <footer>
        <small role="status">
          {saved.length > 0 && saved.length + " saved · "}
          {duplicates > 0 && duplicates + " skipped · "}
          {count} {count === 1 ? "file" : "files"}
        </small>
        <button
          className="cancel"
          onClick={() => (busy ? pending.current?.abort() : finish(saved))}
        >
          {busy ? "Stop" : saved.length ? "Close" : "Cancel"}
        </button>
        <button
          className="primary"
          disabled={!count || !!conflict || busy || reading}
          onClick={submit}
        >
          {busy
            ? "Importing…"
            : "Import " +
              groups.length +
              " material" +
              (groups.length === 1 ? "" : "s")}
        </button>
      </footer>
    </Dialog>
  );
}
