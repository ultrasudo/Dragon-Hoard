import { FolderPlus, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Picker } from "./ImportPicker";
import {
  droppedFiles,
  readDroppedFiles,
  type TextureSource,
  type TextureDrop,
} from "./textureDrop";
import { materialBranch } from "./materialLayout";
import { sameFile } from "./materialReimport";
import { dependency, references } from "./substanceImport";
import type { MaterialInput } from "./modelFiles";

type Input<T> = MaterialInput<T | File>;

export function DependencyFields<T extends { name: string }>({
  source,
  items,
  change,
  reading,
  error,
  replace,
  required,
  materialDrop,
}: {
  source: T;
  items: Input<T>[];
  change: (items: Input<T>[]) => void;
  reading: (busy: boolean) => void;
  error: (message: string) => void;
  replace?: (file: T | File, label: string) => ReactNode;
  required?: string[];
  materialDrop?: (drop: TextureDrop) => Promise<void>;
}) {
  const [declared, setDeclared] = useState<string[]>([]);
  const scan = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      scan.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (required || !(source instanceof File) || !/\.sbs$/i.test(source.name))
      return;
    let cancelled = false;
    void references(source)
      .then((refs) => {
        if (!cancelled)
          setDeclared(refs.map((path) => path.replace(/^\.\//, "")));
      })
      .catch(() => {
        if (!cancelled) setDeclared([]);
      });
    return () => {
      cancelled = true;
    };
  }, [source, required]);
  const attached = new Set(items.map((item) => item.path));
  const wanted = (required ?? declared).filter((path) => !attached.has(path));
  async function add(sources: TextureSource[], dropped = false) {
    if (scan.current || !sources.length) return;
    const controller = new AbortController();
    scan.current = controller;
    reading(true);
    try {
      const { files, paths } = await readDroppedFiles(
        sources,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      // A full release dropped over this nested target still belongs to
      // the material batch, never to one graph's dependencies.
      if (
        dropped &&
        materialDrop &&
        files.some(
          (file) =>
            materialBranch(paths.get(file) ?? "") || file.name === source.name,
        )
      ) {
        await materialDrop({ files, paths, skipped: 0 });
        return;
      }
      const next = [...items];
      for (const file of files) {
        const matches = wanted.filter(
          (path) =>
            path.split("/").pop() === file.name &&
            !path
              .split("/")
              .some(
                (part) => !part || part.startsWith(".") || part.includes(":"),
              ),
        );
        const path =
          paths.get(file) ?? (matches.length === 1 ? matches[0] : file.name);
        const prior = next.find((item) => item.path === path)?.file;
        if (
          prior instanceof File &&
          (await sameFile(prior, file, controller.signal))
        )
          continue;
        next.push(dependency(file, path));
      }
      if (!controller.signal.aborted) change(next);
    } catch (reason) {
      if (!controller.signal.aborted) error((reason as Error).message);
    } finally {
      if (!controller.signal.aborted) reading(false);
      scan.current = null;
    }
  }
  return (
    <section
      className="substance-inputs"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(event) => {
        event.stopPropagation();
        event.preventDefault();
        if (!event.currentTarget.closest("fieldset:disabled"))
          void add(droppedFiles(event.dataTransfer), true);
      }}
    >
      <b>Dependencies ({items.length})</b>
      <small>
        Drop linked files or folders here. Paths are relative to {source.name}{" "}
        and stay with every resolution.
      </small>
      <div className="material-actions">
        <Picker
          title="Add files"
          inputLabel="Dependency files"
          choose={add}
          multiple
        >
          <Plus />
        </Picker>
        <Picker
          title="Add folder"
          inputLabel="Dependency folder"
          choose={add}
          directory
          multiple
        >
          <FolderPlus />
        </Picker>
      </div>
      {wanted.length > 0 && (
        <small className="missing-inputs" role="status">
          Unresolved links · {wanted.slice(0, 5).join(", ")}
          {wanted.length > 5 && " and " + (wanted.length - 5) + " more"}
        </small>
      )}
      <div className="material-list">
        {items.map((item, i) => (
          <div className="material-item" key={i}>
            <span title={item.path}>{item.path}</span>
            {replace?.(item.file, "dependency " + item.path)}
            <button
              type="button"
              title={"Remove " + item.path}
              aria-label={"Remove dependency " + item.path}
              onClick={() => change(items.filter((row) => row !== item))}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
