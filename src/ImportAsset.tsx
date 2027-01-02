import type { DriveStatus } from "./networkDrive";
import type { InboxBatch, ImportFile } from "./inboxFiles";
import { unrealPackage, unrealProject } from "./unreal";
import { selectProject, type UnrealFile } from "./unrealImport";
import { UnrealImportFields } from "./UnrealImportFields";
import { UnityImport, useUnityReview } from "./unity/UnityImport";
import type { UnityLicense } from "./unity/review";
import { NetworkImport } from "./NetworkImport";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FolderOpen, Link2, Upload } from "lucide-react";
import { bytes } from "./api";
import { postAssetFiles, type UploadProgress } from "./upload";
import { UploadBar } from "./UploadBar";
import { assetFolder, importBody, type SavedLicense } from "./assetFiles";
import { AttachmentField, previewProblem } from "./AttachmentField";
import { CreditFields } from "./CreditFields";
import { Dialog } from "./Dialog";
import { modelQualities } from "./modelFiles";
import { isModelFile } from "./formats";
import { LicenseField } from "./LicensePicker";
import { LearningFields } from "./LearningFields";
import { learningItems, type LearningUpload } from "./learning";
import { FileChip, Picker } from "./ImportPicker";
import { MaterialFields, VariantFields, useModelImport } from "./ImportModel";
import { ImportPreviews } from "./ImportPreviews";
import { HdriReview } from "./HdriReview";
import { ToneMappedField, useToneMapped } from "./ToneMappedField";
import { canBeHdri, hdriCandidate } from "./hdri";
import { inspectHdriPack, type HdriPack } from "./hdriPack";
import "./import.css";
import {
  droppedFiles,
  readTextureDrop,
  type TextureDrop,
  type TextureSource,
} from "./textureDrop";
import { ImportMaterials } from "./ImportMaterials";

interface Props {
  library: { id: string; root: string; drive?: DriveStatus };
  imported: (path?: string) => void;
  notice: (message: string) => void;
}

export function ImportAsset(props: Props) {
  const [textures, setTextures] = useState<TextureSource[]>();
  const [dragging, setDragging] = useState(false);
  function chooseFiles(files: TextureSource[]) {
    if (
      files.length === 1 &&
      files[0] instanceof File &&
      !canBeHdri(files[0].name)
    ) {
      setFile(files[0]);
    } else if (
      files.some(
        (file) =>
          file instanceof File &&
          (unrealPackage(file.name) || unrealProject(file.name)),
      )
    ) {
      setInvalid(
        "Import asset accepts one Unreal package at a time. Use Add companions for matching .uexp, .ubulk or .uptnl files.",
      );
    } else if (files.length) {
      setTextures(files);
    }
  }
  useEffect(() => {
    function over(event: DragEvent) {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (!document.querySelector("dialog[open]")) setDragging(true);
    }
    function leave(event: DragEvent) {
      if (!event.relatedTarget) setDragging(false);
    }
    function drop(event: DragEvent) {
      setDragging(false);
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (!document.querySelector("dialog[open]"))
        chooseFiles(droppedFiles(event.dataTransfer));
    }
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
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
        primary
        multiple
        choose={chooseFiles}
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
      {dragging && (
        <div className="texture-drop">
          Drop an asset, HDRI pack or material files
        </div>
      )}
      {textures && (
        <ImageImport
          key={props.library.id}
          {...props}
          sources={textures}
          close={() => setTextures(undefined)}
        />
      )}
      {invalid && (
        <Dialog
          title="Import Unreal files"
          busy={false}
          close={() => setInvalid("")}
        >
          <p role="status">{invalid}</p>
          <p>
            <b>Several .uasset or .umap files</b>
            <br />
            Copy the folder into your library, keeping the original subfolders
            and companion files together. Click{" "}
            <b>{props.library.drive ? "Rescan" : "Refresh library"}</b>, then{" "}
            <b>Add pack → Link folder</b> to group them.
          </p>
          <p>
            <b>Unreal project</b>
            <br />
            Choose the folder containing the .uproject file.
          </p>
          <footer>
            <button className="cancel" onClick={() => setInvalid("")}>
              Done
            </button>
            <Picker
              title="Choose project folder"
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
      {!!props.library.drive &&
        !props.library.drive.synology &&
        window.desktop && (
          <button
            className="toolbar-action secondary"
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

type PackType = "Auto" | "HDRI" | "Material" | "Single asset";

function ImageImport({
  sources,
  close,
  ...props
}: Props & { sources: TextureSource[]; close: () => void }) {
  const [selection, setSelection] = useState<{
    drop: TextureDrop;
    pack?: HdriPack;
  }>();
  const [error, setError] = useState("");
  const [choice, setChoice] = useState<PackType>("Auto");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      const drop = await readTextureDrop(sources, signal);
      const pack = await inspectHdriPack(drop, signal);
      if (!signal.aborted) setSelection({ drop, pack });
    }
    read().catch((reason) => {
      if (!signal.aborted) setError((reason as Error).message);
    });
    return () => controller.abort();
  }, [sources]);

  if (!selection)
    return (
      <Dialog title="Import asset" busy={false} close={close}>
        <p role={error ? "alert" : "status"}>{error || "Checking files…"}</p>
        <footer>
          <button className="cancel" onClick={close}>
            {error ? "Close" : "Cancel"}
          </button>
        </footer>
      </Dialog>
    );

  const { drop, pack } = selection;
  const single = sources.length === 1 && sources[0] instanceof File;
  const detected = pack?.detected
    ? "HDRI"
    : single
      ? "Single asset"
      : "Material";
  const type = choice === "Auto" ? detected : choice;
  const packType = pack && (
    <div className="pack-type">
      <label className="field">
        Pack type
        <select
          value={choice}
          onChange={(event) => setChoice(event.target.value as PackType)}
        >
          <option value="Auto">Auto · {detected}</option>
          <option>HDRI</option>
          <option>Material</option>
          {single && <option>Single asset</option>}
        </select>
      </label>
      <small>Changing type starts over with the original files.</small>
    </div>
  );
  if (type === "Material")
    return (
      <ImportMaterials
        files={drop}
        packType={packType}
        library={props.library.id}
        imported={props.imported}
        notice={props.notice}
        close={close}
      />
    );
  return (
    <ImportDialog
      key={type}
      {...props}
      file={pack?.primary ?? drop.files[0]}
      pack={type === "HDRI" ? pack : undefined}
      packType={packType}
      skipped={
        drop.skipped -
        (pack?.license && !drop.files.includes(pack.license) ? 1 : 0)
      }
      close={close}
    />
  );
}

function ImportDialog({
  library,
  imported,
  file: original,
  pack,
  packType,
  skipped: skippedFiles = 0,
  batch,
  project,
  close,
}: Props & {
  file: ImportFile;
  pack?: HdriPack;
  packType?: ReactNode;
  skipped?: number;
  batch?: InboxBatch;
  project?: ReturnType<typeof selectProject>;
  close: () => void;
}) {
  const [file, setFile] = useState(original);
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
  const [formats, setFormats] = useState<ImportFile[]>(
    pack?.formats ?? batch?.formats ?? [],
  );
  const [previews, setPreviews] = useState<File[]>(pack?.previews ?? []);
  const [learning, setLearning] = useState<LearningUpload>();
  const [licenseFile, setLicenseFile] = useState<
    File | SavedLicense | undefined
  >(pack?.license);
  const [packageLicense, setPackageLicense] = useState<UnityLicense>();
  const suggestedLicense = useRef(false);
  const licenseEdited = useRef(false);
  function applyLicense(value: UnityLicense) {
    setPackageLicense(value);
    setLicenseFile(value.file);
    if (!credits.license.trim() || suggestedLicense.current) {
      setCredits({ ...credits, license: value.label });
      suggestedLicense.current = true;
    }
  }
  const inspection = useUnityReview(file, library.id, (license) => {
    if (!licenseEdited.current && !licenseFile && !credits.license.trim())
      applyLicense(license);
  });
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<UploadProgress>();
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const destination = name.trim();
  const model = useModelImport(file, formats, destination, batch?.materials);
  const environment = !!pack || (!model.upload && hdriCandidate(file.name));
  const tone = useToneMapped(
    environment,
    formats,
    pack?.toneMapped.map((f) => f.name),
  );
  const otherFormats = model.other.filter(tone.other);
  const grouped = !!(
    pack ||
    batch ||
    members.length ||
    unrealProject(file.name) ||
    model.changed ||
    model.materials.length ||
    licenseFile ||
    learning ||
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
    ...learningItems(learning).map((item) => item.file),
    ...(licenseFile instanceof File ? [licenseFile] : []),
  ];

  function choosePrimary(next: ImportFile) {
    if (next === file) return;
    setFormats(formats.map((other) => (other === next ? file : other)));
    setFile(next);
    setName(next.name);
    setError("");
  }

  function chooseLicense(selected?: File | SavedLicense) {
    licenseEdited.current = true;
    setPackageLicense(undefined);
    const suggested = selected && "asset" in selected ? selected.license : "";
    if (suggestedLicense.current || !credits.license.trim()) {
      setCredits({ ...credits, license: suggested });
      suggestedLicense.current = !!suggested;
    }
    setLicenseFile(selected);
    setError("");
  }

  function add(
    files: File[],
    type: "formats" | "previews",
    toneMapped = false,
  ) {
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
      if (toneMapped) tone.assign(files, true);
      setFormats(next);
    } else {
      const problem = previewProblem([...previews, ...files]);
      if (problem) return setError(problem);
      setPreviews([...previews, ...files]);
    }
    setError("");
  }

  async function submit() {
    if (!destination || pending.current || model.conflict || inspection.loading)
      return;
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
            learning,
            pack || tone.files.length ? true : undefined,
            pack || tone.files.length ? tone.names : undefined,
          )
        : undefined;
      const body = bundle?.body ?? file;
      if (!(body instanceof Blob))
        throw new Error("Reselect the network downloads.");
      const res = await postAssetFiles(
        "/api/import?" + new URLSearchParams({ name: destination }),
        library.id,
        body,
        {
          manifestSize: bundle?.size,
          signal: controller.signal,
          onProgress: setProgress,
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
      setProgress(undefined);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={pack ? "Import HDRI" : "Import asset"}
      subtitle={file.name + " · " + bytes(file.size)}
      busy={busy}
      close={close}
    >
      <div className="import-content">
        <fieldset disabled={busy || model.readingTextures}>
          {packType}
          {skippedFiles > 0 && (
            <small role="status">
              Skipped {skippedFiles} non-image{" "}
              {skippedFiles === 1 ? "file" : "files"} in the dropped folders.
            </small>
          )}
          <label className="field">
            File name
            <input
              value={name}
              readOnly={unreal}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <LearningFields
            name={file.name}
            value={learning}
            change={setLearning}
            error={setError}
          />
          <HdriReview
            files={[file, ...formats].filter(
              (f) =>
                !tone.files.includes(f) &&
                (pack ? canBeHdri(f.name) : hdriCandidate(f.name)),
            )}
            choosePrimary={pack && choosePrimary}
            library={library.id}
            save={(image) => add([image], "previews")}
          />
          {environment && (
            <>
              <ToneMappedField
                tone={tone}
                add={(files) => add(files, "formats", true)}
                error={setError}
                render={(item) => (
                  <FileChip
                    file={item}
                    remove={() => setFormats(formats.filter((f) => f !== item))}
                  />
                )}
              />
              <HdriReview
                toneMapped
                files={tone.files}
                library={library.id}
                save={(image) => add([image], "previews")}
              />
            </>
          )}
          {inspection.unity && (
            <UnityImport
              name={file.name}
              inspection={inspection}
              selected={packageLicense}
              choose={applyLicense}
              save={(image) => add([image], "previews")}
            />
          )}
          {unreal && (
            <UnrealImportFields
              name={file.name}
              file={file}
              library={library.id}
              save={(image) => add([image], "previews")}
              members={members}
              skipped={skipped}
              change={(next, count) => {
                setMembers(next);
                setSkipped(count);
              }}
              error={setError}
            />
          )}
          <AttachmentField
            className="model-add"
            title={
              model.upload && !model.substance ? "Add models" : "Add formats"
            }
            choose={(files) => add(files, "formats")}
            error={setError}
          >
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
                  ? "Drop source files and published archives here."
                  : model.upload
                    ? "Drop mesh files for each quality or format."
                    : "Drop alternate files here to keep them on this card."}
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
          </AttachmentField>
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
          {otherFormats.length > 0 && (
            <div className="import-files">
              {otherFormats.map((item) => (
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
          <HdriReview
            files={model.materials.filter((m) => m.hdri).map((m) => m.file)}
            library={library.id}
          />
          <div className="import-credits">
            <CreditFields
              fields={credits}
              change={(next) => {
                if (next.license !== credits.license) {
                  licenseEdited.current = true;
                  suggestedLicense.current = false;
                  if (!packageLicense?.file) setPackageLicense(undefined);
                }
                setCredits(next);
              }}
              disabled={busy}
              onError={setError}
            />
            <LicenseField
              library={library.id}
              file={licenseFile}
              choose={chooseLicense}
            />
          </div>
          <AttachmentField
            previews
            choose={(files) => add(files, "previews")}
            error={setError}
          >
            <div>
              <b>
                Previews{previews.length ? " (" + previews.length + ")" : ""}
              </b>
              <small>Drop PNG, JPEG, WebP, MP4 or WebM</small>
            </div>
          </AttachmentField>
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
      {progress && (
        <UploadBar
          progress={
            library.drive?.synology && progress.loaded === progress.total
              ? { loaded: 0, total: 0 }
              : progress
          }
          finishing={
            library.drive?.synology
              ? "Uploading to Synology…"
              : batch
                ? "Moving files on the network drive…"
                : "Finishing import…"
          }
        />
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
            busy ||
            inspection.loading ||
            model.readingTextures ||
            !destination ||
            !!model.conflict
          }
          onClick={submit}
        >
          {busy ? "Importing…" : batch ? "Move to library" : "Import"}
        </button>
      </footer>
    </Dialog>
  );
}
