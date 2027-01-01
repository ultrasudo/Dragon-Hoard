import { useEffect, useState } from "react";
import { readUnrealType, type UnrealType, typeLabel } from "./unrealType";
import { EmbeddedPreview } from "./EmbeddedPreview";
import type { ImportFile } from "./inboxFiles";
import { embeddedImage, packageSource } from "./packageSource";
import { thumbnailData } from "./unrealPackage";
import { FolderOpen, Paperclip } from "lucide-react";
import { Picker } from "./ImportPicker";
import { packageMember, unrealProject } from "./unreal";
import { selectProject, type UnrealFile } from "./unrealImport";

export function UnrealImportFields({
  name,
  file,
  library,
  save,
  members,
  change,
  error,
  skipped,
}: {
  name: string;
  file: ImportFile;
  library: string;
  save: (file: File) => void;
  members: UnrealFile[];
  change: (files: UnrealFile[], skipped: number) => void;
  error: (message: string) => void;
  skipped: number;
}) {
  const project = unrealProject(name);
  const [type, setType] = useState<UnrealType>();
  const [image, setImage] = useState<Blob | null>();
  useEffect(() => {
    if (project) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { read } = packageSource(file, library, signal);
    readUnrealType(file.name, read).then((value) => {
      if (!signal.aborted) setType(value);
    });
    thumbnailData(file.name, read)
      .catch(() => undefined)
      .then((bytes) => {
        if (!signal.aborted) setImage((bytes && embeddedImage(bytes)) || null);
      });
    return () => controller.abort();
  }, [file, project, library]);
  function choose(files: File[]) {
    if (project) {
      try {
        const result = selectProject(files);
        if (result.primary.name !== name)
          return error("Choose the folder containing " + name + ".");
        change(result.members, result.skipped);
      } catch (reason) {
        return error((reason as Error).message);
      }
    } else {
      const next = new Map(members.map((item) => [item.path, item]));
      for (const file of files) {
        if (!packageMember(name, file.name))
          return error(
            "Choose .uexp, .ubulk or .uptnl files matching " + name + ".",
          );
        next.set(file.name, { file, path: file.name });
      }
      change([...next.values()], 0);
    }
    error("");
  }
  return (
    <div className="import-row package-review">
      {image && (
        <EmbeddedPreview image={image} title="Unreal thumbnail" save={save} />
      )}
      <div>
        <b>
          {project ? "Unreal Engine project" : "Unreal Engine asset"}
          {type && " · " + typeLabel(type)}
        </b>
        {!project && (
          <small>
            {image === undefined
              ? "Reading thumbnail…"
              : image
                ? "Embedded thumbnail · Click to enlarge"
                : "No readable embedded thumbnail."}
          </small>
        )}
        <small>
          {project
            ? members.length
              ? members.length +
                (members.length === 1
                  ? " additional file."
                  : " additional files.") +
                " Original paths preserved."
              : "Descriptor only. Choose its folder to include Content, Config, plugins and source."
            : members.length
              ? members.map((item) => item.path).join(", ")
              : "Attach matching .uexp, .ubulk and .uptnl files if provided."}
        </small>
        {skipped > 0 && (
          <small>
            Skipped {skipped} {skipped === 1 ? "file" : "files"} from caches,
            hidden folders or outside the project’s supported folders.
          </small>
        )}
      </div>
      <Picker
        title={project ? "Choose folder" : "Add companions"}
        inputLabel={project ? "Project folder" : "Unreal companions"}
        directory={project}
        multiple
        choose={choose}
        accept={project ? undefined : ".uexp,.ubulk,.uptnl"}
      >
        {project ? <FolderOpen /> : <Paperclip />}
      </Picker>
    </div>
  );
}
