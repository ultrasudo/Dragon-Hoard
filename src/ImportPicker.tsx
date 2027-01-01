import { X } from "lucide-react";
import { bytes } from "./api";
import type { SavedLicense } from "./assetFiles";
import type { ImportFile } from "./inboxFiles";
import { useRef } from "react";

export function Picker({
  children,
  title,
  inputLabel,
  choose,
  multiple,
  directory,
  accept,
  toolbarLabel,
  primary,
}: {
  children: React.ReactNode;
  title: string;
  inputLabel: string;
  choose: (files: File[]) => void;
  multiple?: boolean;
  directory?: boolean;
  accept?: string;
  toolbarLabel?: string;
  primary?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        type="file"
        aria-label={inputLabel}
        hidden
        multiple={multiple}
        {...(directory ? { webkitdirectory: "" } : {})}
        accept={accept}
        ref={ref}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length) choose(files);
          event.target.value = "";
        }}
      />
      <button
        type="button"
        className={
          toolbarLabel
            ? primary
              ? "toolbar-action primary"
              : "toolbar-action secondary"
            : "import-pick"
        }
        aria-label={toolbarLabel}
        title={toolbarLabel}
        onClick={() => ref.current?.click()}
      >
        {children}
        {toolbarLabel ? <span>{title}</span> : title}
      </button>
    </>
  );
}

export function FileChip({
  file,
  remove,
}: {
  file: ImportFile | SavedLicense;
  remove: () => void;
}) {
  return (
    <button
      type="button"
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
