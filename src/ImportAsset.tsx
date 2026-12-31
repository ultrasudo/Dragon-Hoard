import type { InboxBatch, ImportFile } from "./inboxFiles";
import { unrealPackage, unrealProject } from "./unreal";
import { selectProject, type UnrealFile } from "./unrealImport";
import { UnrealImportFields } from "./UnrealImportFields";
import { NetworkImport } from "./NetworkImport";
import { useRef, useState } from "react";
import {
  FolderOpen,
  Layers,
  ImagePlus,
  LibraryBig,
  Link2,
  Paperclip,
  Upload,
  X,
} from "lucide-react";
import { bytes } from "./api";
import {
  assetFolder,
  importBody,
  manifestHeader,
  type SavedLicense,
} from "./assetFiles";
import { previewTypes, videoTypes } from "./artwork";
import { CreditFields } from "./CreditFields";
import { Dialog } from "./Dialog";
import { modelQualities } from "./modelFiles";
import { isModelFile, mediaType } from "./formats";
import { LicensePicker } from "./LicensePicker";
import { Picker } from "./ImportPicker";
import { MaterialFields, VariantFields, useModelImport } from "./ImportModel";
import { ImportPreviews } from "./ImportPreviews";
import {
  imageLimit,
  maxPreviews,
  maxUploadBytes,
  maxVideoBytes,
  videoLimit,
} from "./limits";
import "./import.css";

interface Props {
  library: { id: string; root: string; drive?: unknown };
  imported: (path: string) => void;
}

export function ImportAsset(props: Props) {
  const [project, setProject] = useState<ReturnType<typeof selectProject>>();
  const [invalid, setInvalid] = useState("");
  const [file, setFile] = useState<ImportFile>();
  const [inbox, setInbox] = useState(false);
  const [batch, setBatch] = useState<InboxBatch>();
  function chooseProject(files: File[]) {
    try {
      const next = selectProject(files);
      setInvalid("");
      setProject(next);
      setFile(next.primary);
    } catch (error) {
      setInvalid((error as Error).message);
    }
  }
  return (
    <>
      <Picker
        title="Import asset"
        inputLabel="Asset file"
        toolbarLabel="Import asset"
        choose={([file]) => setFile(file)}
      >
        <Upload />
      </Picker>
      <Picker
        title="Unreal project"
        inputLabel="Unreal project folder"
        toolbarLabel="Import Unreal project"
        directory
        multiple
        choose={chooseProject}
      >
        <FolderOpen />
      </Picker>
      {invalid && (
        <Dialog
          title="Import Unreal project"
          busy={false}
          close={() => setInvalid("")}
        >
          <p role="alert">{invalid}</p>
          <footer>
            <Picker
              title="Choose folder"
              inputLabel="Choose another Unreal project"
              directory
              multiple
              choose={chooseProject}
            >
              <FolderOpen />
            </Picker>
          </footer>
        </Dialog>
      )}
      {!!props.library.drive && window.desktop && (
        <button
          className="new-pack import-button"
          title="Import from link"
          aria-label="Import from link"
          onClick={() => setInbox(true)}
        >
          <Link2 />
          <span>From link</span>
        </button>
      )}
      {inbox && (
        <NetworkImport
          library={props.library.id}
          close={() => setInbox(false)}
          review={(next) => {
            setBatch(next);
            setFile(next.primary);
            setInbox(false);
          }}
        />
      )}
      {file && (
        <ImportDialog
          key={props.library.id}
          {...props}
          file={file}
          batch={batch}
          project={project}
          close={() => {
            setFile(undefined);
            setBatch(undefined);
            setProject(undefined);
          }}
        />
      )}
    </>
  );
}

function ImportDialog({
  library,
  imported,
  file,
  batch,
  project,
  close,
}: Props & {
  file: ImportFile;
  batch?: InboxBatch;
  project?: ReturnType<typeof selectProject>;
  close: () => void;
}) {
  const [members, setMembers] = useState<UnrealFile[]>(
    () =>
      project?.members ??
      batch?.companions?.map((file) => ({ file, path: file.name })) ??
      [],
  );
  const [skipped, setSkipped] = useState(project?.skipped ?? 0);
  const unreal = unrealProject(file.name) || unrealPackage(file.name);
  const [name, setName] = useState(file.name);
  const [credits, setCredits] = useState({
    creator: "",
    source: batch?.source ?? "",
    license: "",
  });
  const [formats, setFormats] = useState<ImportFile[]>(batch?.formats ?? []);
  const [previews, setPreviews] = useState<File[]>([]);
  const [licenseFile, setLicenseFile] = useState<File | SavedLicense>();
  const [pickingLicense, setPickingLicense] = useState(false);
  const suggestedLicense = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const destination = name.trim();
  const model = useModelImport(file, formats, destination, batch?.materials);
  const grouped = !!(
    batch ||
    members.length ||
    unrealProject(file.name) ||
    model.changed ||
    model.materials.length ||
    licenseFile ||
    formats.length ||
    previews.length ||
    Object.values(credits).some((value) => value.trim())
  );
  const files = [
    file,
    ...formats,
    ...members.map((item) => item.file),
    ...previews,
    ...model.materials.map((m) => m.file),
    ...(licenseFile instanceof File ? [licenseFile] : []),
  ];

  function chooseLicense(selected?: File | SavedLicense) {
    const suggested = selected && "asset" in selected ? selected.license : "";
    if (suggestedLicense.current || !credits.license.trim()) {
      setCredits({ ...credits, license: suggested });
      suggestedLicense.current = !!suggested;
    }
    setLicenseFile(selected);
    setPickingLicense(false);
    setError("");
  }

  function add(files: File[], type: "formats" | "previews") {
    const next = [...(type === "formats" ? formats : previews), ...files];
    const names = new Set<string>();
    for (const item of next) {
      // The variant list resolves duplicate names by quality or projection.
      if (type === "formats" && model.isVariant(item.name)) continue;
      const key = item.name.normalize().toLowerCase();
      if (names.has(key))
        return setError(
          "Two files have the same name. Rename one or remove it.",
        );
      names.add(key);
    }
    if (type === "formats") {
      if (names.has(destination.normalize().toLowerCase()))
        return setError("The main file is already included.");
      if (model.upload && model.newQuality !== "Auto")
        model.edit(
          files.filter((f) => isModelFile(f.name)),
          { quality: model.newQuality },
        );
      setFormats(next);
    } else {
      if (next.length > maxPreviews)
        return setError("Choose up to " + maxPreviews + " previews.");
      for (const item of files) {
        const mime = mediaType(item.name);
        if (!previewTypes.includes(mime))
          return setError("Choose PNG, JPEG, WebP, MP4 or WebM previews.");
        const video = videoTypes.includes(mime);
        if (!item.size || item.size > (video ? maxVideoBytes : maxUploadBytes))
          return setError(
            item.name +
              " must be nonempty and no larger than " +
              (video ? videoLimit : imageLimit) +
              ".",
          );
      }
      setPreviews([...previews, ...files]);
    }
    setError("");
  }

  async function submit() {
    if (!destination || pending.current || model.conflict) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      if (model.materials.length && !model.upload)
        throw new Error(
          "Choose a 3D model format for the materials or remove them.",
        );
      const bundle = grouped
        ? importBody(
            credits,
            file,
            model.formats,
            previews,
            licenseFile,
            model.upload,
            members,
          )
        : undefined;
      const headers: Record<string, string> = {
        "X-Hoard-Library": library.id,
        "Content-Type": "application/octet-stream",
      };
      if (bundle) headers[manifestHeader] = String(bundle.size);
      const res = await fetch(
        "/api/import?" + new URLSearchParams({ name: destination }),
        {
          method: "POST",
          headers,
          body: bundle?.body ?? (file instanceof File ? file : undefined),
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        setError((await res.text()) || "Could not import this asset.");
        return;
      }
      imported((await res.json()).path);
      close();
    } catch (reason) {
      if (controller.signal.aborted)
        setError(
          "Import stopped. Refresh the library before retrying if the transfer had finished.",
        );
      else
        setError(
          reason instanceof Error && !(reason instanceof TypeError)
            ? reason.message
            : "Could not complete the transfer. Check your connection and refresh the library.",
        );
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Import asset"
      subtitle={file.name + " · " + bytes(file.size)}
      busy={busy}
      close={close}
    >
      <div className="import-content">
        <fieldset disabled={busy || model.readingTextures}>
          <label className="field">
            File name
            <input
              value={name}
              readOnly={unreal}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {unreal && (
            <UnrealImportFields
              name={file.name}
              members={members}
              skipped={skipped}
              change={(next, count) => {
                setMembers(next);
                setSkipped(count);
              }}
              error={setError}
            />
          )}
          <div className="import-row model-add">
            <div>
              <b>
                {model.substance
                  ? "Substance material"
                  : model.upload
                    ? "Model quality"
                    : "Other formats"}
              </b>
              <small>
                {model.substance
                  ? "Keep the source (.sbs) and published archive (.sbsar) together."
                  : model.upload
                    ? "Add mesh files for each quality or format."
                    : "Keep alternate files on the same asset card."}
              </small>
            </div>
            {model.upload && !model.substance && (
              <select
                aria-label="Quality for new models"
                value={model.newQuality}
                onChange={(event) =>
                  model.setNewQuality(
                    event.target.value as typeof model.newQuality,
                  )
                }
              >
                <option value="Auto">Auto quality</option>
                {modelQualities
                  .filter((q) => q !== "Default")
                  .map((q) => (
                    <option key={q}>{q}</option>
                  ))}
              </select>
            )}
            <Picker
              title={
                model.upload && !model.substance ? "Add models" : "Add formats"
              }
              inputLabel="Other formats"
              multiple
              choose={(files) => add(files, "formats")}
            >
              <Layers />
            </Picker>
          </div>
          {model.variants.length > 0 && (
            <VariantFields
              model={model}
              error={setError}
              addRaw={(file) => {
                model.edit([file], { quality: "Raw" });
                setFormats([...formats, file]);
              }}
              remove={(item) => setFormats(formats.filter((f) => f !== item))}
            />
          )}
          {model.other.length > 0 && (
            <div className="import-files">
              {model.other.map((item) => (
                <FileChip
                  key={item.name}
                  file={item}
                  remove={() =>
                    setFormats(formats.filter((other) => other !== item))
                  }
                />
              ))}
            </div>
          )}
          {(model.upload || model.materials.length > 0) && (
            <MaterialFields model={model} error={setError} />
          )}
          <div className="import-credits">
            <CreditFields
              fields={credits}
              change={(next) => {
                if (next.license !== credits.license)
                  suggestedLicense.current = false;
                setCredits(next);
              }}
              disabled={busy}
              onError={setError}
            />
            <div className="field">
              License file
              <div className="license-picker">
                {licenseFile ? (
                  <FileChip file={licenseFile} remove={() => chooseLicense()} />
                ) : (
                  <>
                    <Picker
                      title="Attach file"
                      inputLabel="License file"
                      choose={(files) => chooseLicense(files[0])}
                    >
                      <Paperclip />
                    </Picker>
                    <button
                      className="import-pick"
                      onClick={() => setPickingLicense(true)}
                    >
                      <LibraryBig /> Use existing
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="import-row">
            <div>
              <b>
                Previews{previews.length ? " (" + previews.length + ")" : ""}
              </b>
              <small>PNG, JPEG, WebP, MP4 or WebM</small>
            </div>
            <Picker
              title="Add previews"
              inputLabel="Preview files"
              accept={previewTypes.join(",")}
              multiple
              choose={(files) => add(files, "previews")}
            >
              <ImagePlus />
            </Picker>
          </div>
          <ImportPreviews files={previews} change={setPreviews} />
        </fieldset>
        {batch && (
          <p>
            Selected downloads move into this asset folder on the network drive.
            You can choose local copies later.
          </p>
        )}
        <div className="import-destination">
          <FolderOpen />
          <div>
            <small>{grouped ? "New asset folder" : "Copy to"}</small>
            {library.root}
            {grouped && " / " + assetFolder(destination)}
          </div>
        </div>
      </div>
      {(model.conflict || error) && (
        <p role="alert">{model.conflict || error}</p>
      )}
      <footer>
        <small role="status">
          {files.length} {files.length === 1 ? "file" : "files"} ·{" "}
          {bytes(files.reduce((sum, item) => sum + item.size, 0))}
        </small>
        <button
          className="cancel"
          onClick={() => (busy ? pending.current?.abort() : close())}
        >
          {busy ? "Stop" : "Cancel"}
        </button>
        <button
          className="primary"
          disabled={
            busy || model.readingTextures || !destination || !!model.conflict
          }
          onClick={submit}
        >
          {busy ? "Importing…" : batch ? "Move to library" : "Import"}
        </button>
      </footer>
      {pickingLicense && (
        <LicensePicker
          library={library.id}
          choose={chooseLicense}
          close={() => setPickingLicense(false)}
        />
      )}
    </Dialog>
  );
}

function FileChip({
  file,
  remove,
}: {
  file: ImportFile | SavedLicense;
  remove: () => void;
}) {
  return (
    <button
      className="import-chip"
      title={
        file.name + " · " + ("asset" in file ? file.asset : bytes(file.size))
      }
      aria-label={"Remove " + file.name}
      onClick={remove}
    >
      <span>{file.name}</span>
      <X />
    </button>
  );
}
