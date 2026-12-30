import { useRef } from "react";

export function Picker({
  children,
  title,
  inputLabel,
  choose,
  multiple,
  directory,
  accept,
}: {
  children: React.ReactNode;
  title: string;
  inputLabel: string;
  choose: (files: File[]) => void;
  multiple?: boolean;
  directory?: boolean;
  accept?: string;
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
      <button className="import-pick" onClick={() => ref.current?.click()}>
        {children}
        {title}
      </button>
    </>
  );
}
