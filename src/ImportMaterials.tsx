import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Dialog } from "./Dialog";
import { Picker } from "./ImportPicker";
import { MapField, QualityField } from "./MapFields";
import { CreditFields } from "./CreditFields";
import { LicenseField } from "./LicensePicker";
import { UploadBar } from "./UploadBar";
import { postAssetFiles, type UploadProgress } from "./upload";
import { importBody, type SavedLicense } from "./assetFiles";
import {
  compareTextures,
  materialUpload,
  sortTextures,
  type TextureRow,
} from "./materialImport";
import {
  droppedFiles,
  readTextureDrop,
  type TextureSource,
} from "./textureDrop";
import { bytes } from "./api";
import "./materials.css";

type Group = { name: string; rows: TextureRow[] };
const keyOf = (name: string) => name.trim().normalize().toLowerCase();

function problem(groups: Group[]) {
  const names = new Set<string>();
  for (const { name, rows } of groups) {
    if (!name.trim() || /[/\\]/.test(name))
      return "Give each material a folder name.";
    if (names.has(keyOf(name)))
      return "Use different material names or merge their maps.";
    names.add(keyOf(name));
    const files = new Set<string>();
    for (const row of rows) {
      const key = row.quality + "/" + keyOf(row.path);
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
  library,
  close,
  imported,
}: {
  files: TextureSource[];
  library: string;
  close: () => void;
  imported: (path?: string) => void;
}) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress>();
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
  const count = groups.reduce((n, group) => n + group.rows.length, 0);
  const conflict = problem(groups);
  async function add(batch: TextureSource[]) {
    if (pending.current || !batch.length) return;
    const controller = new AbortController();
    pending.current = controller;
    setError("");
    setReading(true);
    try {
      const input = await readTextureDrop(batch, controller.signal);
      const rows = await sortTextures(
        input.files,
        controller.signal,
        input.paths,
      );
      if (controller.signal.aborted) return;
      setSkipped((n) => n + input.skipped);
      setGroups((previous) => {
        const next = previous.map((group) => ({
          ...group,
          rows: [...group.rows],
        }));
        const byName = new Map(next.map((group) => [keyOf(group.name), group]));
        for (const row of rows) {
          const key = keyOf(row.group);
          let group = byName.get(key);
          if (!group) {
            group = { name: row.group, rows: [] };
            byName.set(key, group);
            next.push(group);
          }
          group.rows.push(row);
        }
        for (const group of next) group.rows.sort(compareTextures);
        return next;
      });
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

  function move(row: TextureRow, to?: number) {
    const next = groups.map((group, index) => ({
      ...group,
      rows:
        index === to
          ? [...group.rows, row]
          : group.rows.filter((item) => item !== row),
    }));
    if (to === groups.length)
      next.push({ name: row.path.replace(/\.[^.]+$/, ""), rows: [row] });
    setGroups(next.filter((group) => group.rows.length));
  }
  function finish(paths: string[]) {
    if (paths.length) imported(paths.length === 1 ? paths[0] : undefined);
    close();
  }
  async function submit() {
    if (pending.current || !count || conflict) return;
    const controller = new AbortController();
    pending.current = controller;
    const done = [...saved];
    setError("");
    let current = "";
    try {
      for (const { name, rows } of groups) {
        current = name.trim();
        const { primary, model } = materialUpload(current, rows);
        const bundle = importBody(credits, primary, [], [], license, model);
        const response = await postAssetFiles(
          "/api/import?" + new URLSearchParams({ name: primary.name }),
          library,
          bundle.body,
          {
            manifestSize: bundle.size,
            signal: controller.signal,
            onProgress: setProgress,
          },
        );
        if (!response.ok)
          throw new Error(
            (await response.text()) || "Could not save material.",
          );
        done.push((await response.json()).path);
        setSaved([...done]);
        setGroups((previous) => previous.slice(1));
      }
      finish(done);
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
    }
  }
  return (
    <Dialog
      title="Import materials"
      subtitle="One card per material. Shared maps go with every resolution."
      busy={busy}
      close={() => finish(saved)}
    >
      <div
        className="import-content texture-batch"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void add(droppedFiles(event.dataTransfer));
        }}
      >
        <fieldset disabled={busy || reading}>
          {skipped > 0 && (
            <small role="status">
              Skipped {skipped} non-texture {skipped === 1 ? "file" : "files"}{" "}
              in the dropped folders.
            </small>
          )}
          {groups.map(({ name, rows }, index) => {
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
                    {rows.length} {rows.length === 1 ? "map" : "maps"} ·{" "}
                    {bytes(rows.reduce((sum, row) => sum + row.file.size, 0))}
                  </small>
                </div>
                {rows.map((row, j) => (
                  <div className="texture-row" key={j}>
                    <div title={row.path}>
                      <span>{row.path}</span>
                      {row.dimensions && (
                        <small>
                          {row.dimensions.width} × {row.dimensions.height}
                        </small>
                      )}
                    </div>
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
                      title="Move to another material"
                      value=""
                      onChange={(event) =>
                        move(row, Number(event.target.value))
                      }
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
                    </select>
                    <button
                      aria-label={"Remove " + row.path}
                      onClick={() => move(row)}
                    >
                      <X />
                    </button>
                  </div>
                ))}
              </section>
            );
          })}
          <div className="import-row">
            <span>
              {reading
                ? "Reading texture dimensions…"
                : "Drop more maps or folders here"}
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
            <summary>Creator, source and license for this batch</summary>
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
      {progress && <UploadBar progress={progress} />}
      <footer>
        <small role="status">
          {saved.length > 0 && saved.length + " saved · "}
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
