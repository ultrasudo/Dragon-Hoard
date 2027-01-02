import { useState, type ReactNode } from "react";
import { AttachmentField } from "./AttachmentField";
import { canBeToneMapped, namedToneMapped, toneMappedExtensions } from "./hdri";

type Named = { name: string };

// Keep roles on the file objects so removal, replacement and swapping the
// main HDRI never change the attachment order in the upload stream.
export function useToneMapped<T extends Named>(
  enabled: boolean,
  formats: T[],
  saved?: string[],
) {
  const [initial] = useState(
    () =>
      new Map(
        formats.map((file) => [
          file,
          saved?.includes(file.name) ?? namedToneMapped(file.name),
        ]),
      ),
  );
  const [roles, setRoles] = useState(initial);
  const eligible = (file: T) => enabled && canBeToneMapped(file.name);
  const selected = (file: T) =>
    eligible(file) && (roles.get(file) ?? namedToneMapped(file.name));
  const images = formats.filter(eligible);
  const files = images.filter(selected);
  function assign(items: T[], toneMapped: boolean) {
    const next = new Map(roles);
    for (const file of items) next.set(file, toneMapped);
    setRoles(next);
  }
  return {
    images,
    files,
    selected,
    assign,
    names: enabled && images.length ? files.map((f) => f.name) : undefined,
    changed: images.some((file) => selected(file) !== initial.get(file)),
    other: (file: T) => !eligible(file),
  };
}

export function ToneMappedField<T extends Named>({
  tone,
  add,
  error,
  render,
}: {
  tone: ReturnType<typeof useToneMapped<T>>;
  add: (files: File[]) => void;
  error: (message: string) => void;
  render: (file: T) => ReactNode;
}) {
  return (
    <>
      <AttachmentField
        label="Tone-mapped images"
        title="Add tone-mapped"
        accept={toneMappedExtensions.join(",")}
        choose={(files) => {
          if (files.some((f) => !canBeToneMapped(f.name) || !f.size))
            return error(
              "Choose a nonempty JPEG, PNG, WebP, AVIF or TIFF image.",
            );
          add(files);
        }}
        error={error}
      >
        <div>
          <b>Tone-mapped</b>
          <small>
            Drop full-resolution display panoramas here. The original HDRI stays
            available for lighting.
          </small>
        </div>
      </AttachmentField>
      {tone.images.map((file) => (
        <div key={file.name} className="tone-version">
          {render(file)}
          <select
            aria-label={"Image role for " + file.name}
            value={tone.selected(file) ? "tone" : "other"}
            onChange={(event) =>
              tone.assign([file], event.target.value === "tone")
            }
          >
            <option value="tone">Tone-mapped</option>
            <option value="other">Other format</option>
          </select>
        </div>
      ))}
    </>
  );
}
