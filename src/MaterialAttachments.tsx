import { FileChip } from "./ImportPicker";
import { AttachmentField, previewProblem } from "./AttachmentField";
import { ImportPreviews } from "./ImportPreviews";
import type { MaterialGroup as Group } from "./substanceImport";
import type { TextureRow } from "./materialImport";

type Attachment = "formats" | "previews";
export function attach(
  group: Group,
  files: File[],
  type: Attachment,
): Group | string {
  const next = [...(group[type] ?? []), ...files];
  if (
    new Set(next.map((f) => f.name.trim().normalize().toLowerCase())).size !==
    next.length
  )
    return "Two files have the same name. Rename one or remove it.";
  if (type === "previews") {
    const problem = previewProblem(next);
    if (problem) return problem;
  }
  return { ...group, [type]: next };
}

export function AttachmentOptions({
  groups,
  row,
}: {
  groups: Group[];
  row: TextureRow;
}) {
  const options = (type: Attachment) =>
    groups.map((group, i) => {
      if (!group.project && group.rows.length === 1 && group.rows[0] === row)
        return null;
      return (
        <option key={i} value={type + "/" + i}>
          {group.name}
        </option>
      );
    });
  if (groups.length === 1 && !groups[0].project && groups[0].rows.length === 1)
    return null;
  return (
    <>
      {!previewProblem([row.file]) && (
        <optgroup label="Use as preview">{options("previews")}</optgroup>
      )}
      <optgroup label="Attach as other format">{options("formats")}</optgroup>
    </>
  );
}

export function MaterialAttachments({
  group,
  change,
  error,
}: {
  group: Group;
  change: (next: Group) => void;
  error: (message: string) => void;
}) {
  const { formats = [], previews = [] } = group;
  function add(files: File[], type: Attachment) {
    const next = attach(group, files, type);
    if (typeof next === "string") return error(next);
    change(next);
  }
  return (
    <>
      <div className="material-attachments">
        <AttachmentField
          choose={(files) => add(files, "formats")}
          error={error}
        />
        <AttachmentField
          previews
          choose={(files) => add(files, "previews")}
          error={error}
        />
      </div>
      {!!formats.length && (
        <div className="import-files">
          {formats.map((file) => (
            <FileChip
              key={file.name}
              file={file}
              remove={() =>
                change({
                  ...group,
                  formats: formats.filter((item) => item !== file),
                })
              }
            />
          ))}
        </div>
      )}
      <ImportPreviews
        files={previews}
        change={(files) => change({ ...group, previews: files })}
      />
    </>
  );
}
