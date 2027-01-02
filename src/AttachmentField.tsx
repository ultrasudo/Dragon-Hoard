import { useState, type ReactNode } from "react";
import { ImagePlus, Layers } from "lucide-react";
import { previewTypes, videoTypes } from "./artwork";
import { mediaType } from "./formats";
import {
  imageLimit,
  maxPreviews,
  maxUploadBytes,
  maxVideoBytes,
  videoLimit,
} from "./limits";
import { Picker } from "./ImportPicker";

export function previewProblem(files: File[]) {
  if (files.length > maxPreviews)
    return "Choose up to " + maxPreviews + " previews.";
  for (const item of files) {
    const mime = mediaType(item.name);
    if (!previewTypes.includes(mime))
      return "Choose PNG, JPEG, WebP, MP4 or WebM previews.";
    const video = videoTypes.includes(mime);
    if (!item.size || item.size > (video ? maxVideoBytes : maxUploadBytes))
      return (
        item.name +
        " must be nonempty and no larger than " +
        (video ? videoLimit : imageLimit) +
        "."
      );
  }
}

// Keep drops inside the chosen field. In a material batch, a dropped PNG could
// otherwise become a texture map or even start a separate material.
export function AttachmentField({
  previews = false,
  label = previews ? "Preview files" : "Other formats",
  accept = previews ? previewTypes.join(",") : undefined,
  title,
  children,
  choose,
  error,
  className = "",
}: {
  previews?: boolean;
  label?: string;
  accept?: string;
  title?: string;
  children?: ReactNode;
  choose: (files: File[]) => void;
  error: (message: string) => void;
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  return (
    <div
      className={"import-row attachment-field " + className}
      role="group"
      aria-label={"Drop " + label.toLowerCase()}
      data-dragging={dragging}
      onDragOver={(event) => {
        event.preventDefault();
        if (
          event.dataTransfer.types.includes("Files") &&
          !event.currentTarget.closest("fieldset:disabled")
        )
          setDragging(true);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        if (event.currentTarget.closest("fieldset:disabled")) return;
        if (
          Array.from(event.dataTransfer.items).some(
            (item) => item.webkitGetAsEntry?.()?.isDirectory,
          )
        )
          return error("Choose individual files for this field.");
        const files = Array.from(event.dataTransfer.files);
        if (files.length) choose(files);
      }}
    >
      {children ?? (
        <div>
          <b>{previews ? "Previews" : "Other formats"}</b>
          <small>
            {previews
              ? "Drop PNG, JPEG, WebP, MP4 or WebM"
              : "Drop alternate files here"}
          </small>
        </div>
      )}
      <Picker
        title={title ?? (previews ? "Add previews" : "Add formats")}
        inputLabel={label}
        accept={accept}
        multiple
        choose={choose}
      >
        {previews ? <ImagePlus /> : <Layers />}
      </Picker>
    </div>
  );
}
