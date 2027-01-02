import { useEffect, useState } from "react";
import { Paperclip, RefreshCw, RotateCcw, Trash2, X } from "lucide-react";
import { bytes } from "./api";
import { manifestLimit } from "./assetFiles";
import { postAssetFiles, type UploadProgress } from "./upload";
import { UploadBar } from "./UploadBar";
import { Dialog } from "./Dialog";
import { AttachmentField } from "./AttachmentField";
import { HdriReview } from "./HdriReview";
import { ToneMappedField, useToneMapped } from "./ToneMappedField";
import { canBeHdri, hdriCandidate } from "./hdri";
import {
  fileEditorTitle,
  editBody,
  type FileChanges,
  type FileInventory,
  type StoredFile,
} from "./fileEdits";
import { extension } from "./formats";
import { MaterialFields, useModelImport, VariantFields } from "./ImportModel";
import { Picker } from "./ImportPicker";
import { LearningFields } from "./LearningFields";
import { learningItems, learningNames, type LearningUpload } from "./learning";
import { materialMetadata, suggestVariant, type Variant } from "./modelFiles";

type Item = StoredFile | File;

export interface FileAction {
  path: string;
  library: string;
  remove: boolean;
}

interface Props extends FileAction {
  close: () => void;
  done: (trash?: string) => void;
}

export function EditFiles({ path, library, remove, close, done }: Props) {
  const [current, setCurrent] = useState<FileInventory>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<UploadProgress>();
  const url = "/api/asset-files?" + new URLSearchParams({ path });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const res = await fetch(url, {
        headers: { "X-Hoard-Library": library },
        signal: controller.signal,
      });
      if (!res.ok)
        throw new Error((await res.text()) || "Could not open this asset.");
      setCurrent(await res.json());
    }
    load().catch((error) => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [url, library]);

  async function save(files?: FileChanges, items?: Item[]) {
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      const { size, body } = editBody(current.version, files, items);
      if (size > manifestLimit(current.items[0].name))
        throw new Error("Too many filenames for one edit.");
      const response = await postAssetFiles(
        url + "&action=" + (remove ? "delete" : "save"),
        library,
        body,
        {
          manifestSize: size,
          onProgress: body.size > size ? setProgress : undefined,
        },
      );
      if (!response.ok)
        throw new Error((await response.text()) || "Could not save changes.");
      done((await response.json()).trash);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Check the connection and reopen this asset.",
      );
    } finally {
      setProgress(undefined);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={remove ? "Delete asset" : fileEditorTitle(path)}
      subtitle={path}
      close={close}
      busy={busy}
    >
      {!current ? (
        <>
          <p role={error ? "alert" : "status"}>
            {error || "Reading asset files…"}
          </p>
          <footer>
            <button className="cancel" onClick={close}>
              Cancel
            </button>
          </footer>
        </>
      ) : remove ? (
        <>
          <div className="import-content">
            <p>
              Remove <strong>{current.items[0].name}</strong> from this library?
              The files below will move to a hidden trash folder on the same
              drive.
            </p>
            <details className="delete-list">
              <summary>
                {current.affected.length}{" "}
                {current.affected.length === 1 ? "file" : "files"} to move
              </summary>
              {current.affected.map((file) => (
                <small key={file}>{file}</small>
              ))}
            </details>
            <p>
              Catalog-only previews, tags and pack assignments will be removed.
              Local offline copies stay on this computer.
            </p>
          </div>
          {error && <p role="alert">{error}</p>}
          <footer>
            <button className="cancel" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              className="confirm-delete"
              disabled={busy}
              onClick={() => save()}
            >
              <Trash2 />
              {busy ? "Moving…" : "Move to trash"}
            </button>
          </footer>
        </>
      ) : (
        <FileForm
          current={current}
          busy={busy}
          progress={progress}
          error={error}
          setError={setError}
          save={save}
          close={close}
        />
      )}
    </Dialog>
  );
}

function initialFiles({ items, files }: FileInventory) {
  const [primary, ...others] = items;
  const formats = others.splice(0, files.formats.length);
  const license = files.licenseFile ? others.shift() : undefined;
  const materials =
    files.model?.materials.map((m, i) => ({
      ...m,
      file: others[i],
      dimensions: m.hdri === true ? undefined : m.hdri,
    })) ?? [];
  const variants = new Map<Item, Variant>();
  for (const row of files.model?.variants ?? []) {
    const file =
      row.name === primary.name
        ? primary
        : formats[files.formats.indexOf(row.name)];
    if (file) variants.set(file, { ...row, name: file.name });
  }
  let offset = materials.length;
  const attach = (path: string) => ({ path, file: others[offset++] });
  const learning = files.learning && {
    lessons: files.learning.lessons.map(attach),
    resources: files.learning.resources.map(attach),
  };
  return { primary, formats, license, materials, variants, learning };
}

function FileForm({
  current,
  busy,
  progress,
  error,
  setError,
  save,
  close,
}: {
  current: FileInventory;
  busy: boolean;
  progress?: UploadProgress;
  error: string;
  setError: (message: string) => void;
  save: (files: FileChanges, items: Item[]) => void;
  close: () => void;
}) {
  const [initial] = useState(() => initialFiles(current));
  const { primary } = initial;
  const [formats, setFormats] = useState<Item[]>(initial.formats);
  const [license, setLicense] = useState<Item | undefined>(initial.license);
  const [learning, setLearning] = useState<LearningUpload<Item> | undefined>(
    initial.learning,
  );
  const [replacements, setReplacements] = useState(new Map<StoredFile, File>());
  const model = useModelImport<Item>(
    primary,
    formats,
    primary.name,
    initial.materials,
    initial.variants,
    current.files.model,
  );
  const environment =
    !!current.files.hdri || (!model.upload && hdriCandidate(primary.name));
  const tone = useToneMapped(environment, formats, current.files.toneMapped);
  const pendingFiles = (item: Item) =>
    item instanceof File ? [item] : (replacements.get(item) ?? []);
  const selected = [
    primary,
    ...formats,
    ...(license ? [license] : []),
    ...model.materials.map((m) => m.file),
    ...learningItems(learning).map((item) => item.file),
  ];
  const items = selected.map((item) =>
    item instanceof File ? item : (replacements.get(item) ?? item),
  );
  const uploads = items.filter((item): item is File => item instanceof File);
  const removed = current.items.filter((item) => !selected.includes(item));
  const changed =
    tone.changed ||
    model.primaryMap?.quality !== current.files.model?.primaryMap?.quality ||
    model.primaryMap?.map !== current.files.model?.primaryMap?.map ||
    !!learning !== !!initial.learning ||
    uploads.length ||
    removed.length ||
    model.materials.some(
      (m, i) =>
        m.quality !== initial.materials[i]?.quality ||
        m.map !== initial.materials[i]?.map ||
        m.hdri !== initial.materials[i]?.hdri,
    ) ||
    model.variants.some(({ file, variant }) => {
      const original = initial.variants.get(file) ?? suggestVariant(file.name);
      return (
        original.format !== variant.format ||
        original.projection !== variant.projection ||
        original.quality !== variant.quality
      );
    });
  const problem =
    model.conflict ||
    (!model.upload && model.materials.length
      ? "Select a model format or remove its materials."
      : "");

  function submit() {
    save(
      {
        formats: model.formats.map((f) => f.name),
        toneMapped:
          current.files.hdri || tone.files.length ? tone.names : undefined,
        licenseFile: license?.name,
        learning: learningNames(learning),
        model: model.upload && {
          ...model.upload,
          materials: model.materials.map(materialMetadata),
        },
      },
      items,
    );
  }

  function replace(file: Item, label: string) {
    if (file instanceof File) return <small className="file-change">New</small>;
    const next = replacements.get(file);
    const choose = (replacement?: File) => {
      if (replacement && extension(file.name) !== extension(replacement.name)) {
        setError(
          "Choose the same file type to replace " +
            file.name +
            ", or add another format.",
        );
        return;
      }
      const updated = new Map(replacements);
      if (replacement) updated.set(file, replacement);
      else updated.delete(file);
      setReplacements(updated);
      setError("");
    };
    return (
      <div className="replace-file">
        {next ? (
          <button
            className="file-change"
            aria-label={"Undo replacement of " + label}
            onClick={() => choose()}
            title={"Undo replacement with " + next.name}
          >
            <RotateCcw />
            <span>{next.name}</span>
          </button>
        ) : (
          <>
            {file.missing && <small className="danger">Missing</small>}
            <Picker
              title="Replace"
              inputLabel={"Replace " + label}
              choose={(files) => choose(files[0])}
            >
              <RefreshCw />
            </Picker>
          </>
        )}
      </div>
    );
  }
  function remove(item: Item) {
    setFormats(formats.filter((f) => f !== item));
    setError("");
  }
  function addFormats(files: File[], toneMapped = false) {
    const next = [...formats, ...files];
    if (environment) {
      const names = [primary, ...next].map((file) =>
        file.name.normalize().toLowerCase(),
      );
      if (new Set(names).size !== names.length)
        return setError(
          "This file is already attached. Change its image role or choose Replace.",
        );
    }
    if (toneMapped) tone.assign(files, true);
    setFormats(next);
    setError("");
  }
  function row(item: Item, discard?: () => void) {
    return (
      <div className="edit-file" key={item.name}>
        <span title={item.name}>
          {item.name}
          <small>{bytes(item.size)}</small>
        </span>
        {replace(item, item.name)}
        {discard && (
          <button aria-label={"Remove " + item.name} onClick={discard}>
            <X />
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="import-content">
        <fieldset disabled={busy || model.readingTextures}>
          <p>
            Replacements keep the original filenames so linked files still work.
          </p>
          {!model.variants.some((v) => v.file === primary) && (
            <>
              <b>Main file</b>
              {row(primary)}
              <LearningFields
                name={primary.name}
                value={learning}
                change={setLearning}
                error={setError}
                replace={replace}
              />
            </>
          )}
          {environment && (
            <>
              <ToneMappedField
                tone={tone}
                add={(files) => addFormats(files, true)}
                error={setError}
                render={(file) => row(file, () => remove(file))}
              />
              <HdriReview toneMapped files={tone.files.flatMap(pendingFiles)} />
            </>
          )}
          <AttachmentField choose={addFormats} error={setError}>
            <div>
              <b>
                {model.substance
                  ? "Substance material"
                  : model.upload && !model.standalone
                    ? "Models & formats"
                    : "Other formats"}
              </b>
              <small>Drop alternate files here</small>
            </div>
          </AttachmentField>
          {!!model.variants.length && (
            <VariantFields
              model={model}
              remove={remove}
              replace={replace}
              error={setError}
              addRaw={(file) => {
                model.edit([file], { quality: "Raw" });
                setFormats([...formats, file]);
              }}
            />
          )}
          {model.other
            .filter(tone.other)
            .map((file) => row(file, () => remove(file)))}
          {(model.upload || model.materials.length > 0) && (
            <MaterialFields model={model} error={setError} replace={replace} />
          )}
          <HdriReview
            files={[
              ...[primary, ...formats].filter(
                (f) =>
                  !tone.files.includes(f) &&
                  (current.files.hdri
                    ? canBeHdri(f.name)
                    : hdriCandidate(f.name)),
              ),
              ...model.materials.filter((m) => m.hdri).map((m) => m.file),
            ].flatMap(pendingFiles)}
          />
          <div className="import-row">
            <b>License file</b>
            {!license && (
              <Picker
                title="Attach file"
                inputLabel="License file"
                choose={(files) => setLicense(files[0])}
              >
                <Paperclip />
              </Picker>
            )}
          </div>
          {license && row(license, () => setLicense(undefined))}
        </fieldset>
        <small>
          Removed and replaced files move to a hidden trash folder in the
          library. Your credits, tags and previews stay on this asset.
        </small>
      </div>
      {(error || problem) && <p role="alert">{problem || error}</p>}
      {progress && <UploadBar progress={progress} />}
      <footer>
        <small role="status">
          {!busy && uploads.length
            ? bytes(uploads.reduce((n, f) => n + f.size, 0)) + " to upload"
            : ""}
          {!busy && removed.length
            ? (uploads.length ? " · " : "") + removed.length + " to remove"
            : ""}
        </small>
        <button disabled={busy} className="cancel" onClick={close}>
          Cancel
        </button>
        <button
          disabled={busy || model.readingTextures || !changed || !!problem}
          className="primary"
          onClick={submit}
        >
          {busy ? "Saving…" : "Save changes"}
        </button>
      </footer>
    </>
  );
}
