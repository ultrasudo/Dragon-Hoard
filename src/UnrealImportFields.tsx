import { useEffect, useState } from "react";
import { readUnrealType, type UnrealType, typeLabel } from "./unrealType";
import { FolderOpen, Paperclip } from "lucide-react";
import { Picker } from "./ImportPicker";
import { packageMember, unrealProject } from "./unreal";
import { selectProject, type UnrealFile } from "./unrealImport";

export function UnrealImportFields({
  name,
  file,
  members,
  change,
  error,
  skipped,
}: {
  name: string;
  file?: File;
  members: UnrealFile[];
  change: (files: UnrealFile[], skipped: number) => void;
  error: (message: string) => void;
  skipped: number;
}) {
  const project = unrealProject(name);
  const [type, setType] = useState<UnrealType>();
  useEffect(() => {
    if (project || !file) return;
    let active = true;
    readUnrealType(
      file.name,
      async (offset, length) =>
        new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
    ).then((value) => {
      if (active) setType(value);
    });
    return () => {
      active = false;
    };
  }, [file, project]);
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
    <div className="import-row">
      <div>
        <b>
          {project ? "Unreal Engine project" : "Unreal Engine asset"}
          {type && " · " + typeLabel(type)}
        </b>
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
