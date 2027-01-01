import { ChevronRight, Folder, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MaterialToolbar } from "./MapFields";
import {
  droppedFiles,
  readDroppedFiles,
  type TextureSource,
  type TextureDrop,
} from "./textureDrop";
import { materialBranch } from "./materialLayout";
import { sameFile } from "./materialReimport";
import { bytes } from "./api";
import { dependency, dependencyStatus, references } from "./substanceImport";
import type { MaterialInput } from "./modelFiles";

type Input<T> = MaterialInput<T | File>;

export function DependencyFields<T extends Pick<File, "name" | "size">>({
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
  const [dragging, setDragging] = useState(false);
  const scan = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      scan.current?.abort();
    },
    [],
  );
  useEffect(() => {
    setDeclared([]);
    if (required || !(source instanceof File) || !/\.sbs$/i.test(source.name))
      return;
    let cancelled = false;
    void references(source)
      .then((refs) => {
        if (!cancelled) setDeclared(refs);
      })
      .catch(() => {
        if (!cancelled) setDeclared([]);
      });
    return () => {
      cancelled = true;
    };
  }, [source, required]);
  const { missing, external } = dependencyStatus(required ?? declared, items);
  const folders = new Map<string, Input<T>[]>();
  for (const item of [...items].sort((a, b) => a.path.localeCompare(b.path))) {
    const folder = item.path.slice(0, item.path.lastIndexOf("/") + 1);
    const files = folders.get(folder) ?? [];
    files.push(item);
    folders.set(folder, files);
  }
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
        const matches = missing.filter(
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
      aria-label={"Dependencies for " + source.name}
      data-dragging={dragging || undefined}
      onDragOver={(event) => {
        event.preventDefault();
        if (event.dataTransfer.types.includes("Files")) setDragging(true);
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        event.stopPropagation();
        event.preventDefault();
        if (!event.currentTarget.closest("fieldset:disabled"))
          void add(droppedFiles(event.dataTransfer), true);
      }}
    >
      <MaterialToolbar
        kind="Dependency"
        title={
          <>
            Dependencies <span>{items.length} attached</span>
          </>
        }
        choose={add}
      />
      <small>
        Drop linked files or folders here. They go with every resolution.
      </small>
      {(missing.length > 0 || external.length > 0) && (
        <div className="missing-inputs" role="status">
          <TriangleAlert aria-hidden="true" />
          <div>
            {missing.length > 0 && (
              <>
                <b>
                  {missing.length} missing{" "}
                  {missing.length === 1 ? "file" : "files"}
                </b>
                <small>
                  Add {missing.length === 1 ? "the file" : "these files"} or
                  drop the folder here.
                </small>
                <ul>
                  {missing.map((path) => (
                    <li key={path}>{path}</li>
                  ))}
                </ul>
              </>
            )}
            {external.length > 0 && (
              <>
                <b>Outside the material folder</b>
                <small>
                  Relink {external.length === 1 ? "this path" : "these paths"}{" "}
                  in Substance Designer.
                </small>
                <ul>
                  {external.map((path) => (
                    <li key={path}>{path}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      )}
      {[...folders].map(([folder, files]) => (
        <details className="dependency-folder" key={folder} open>
          <summary>
            <ChevronRight className="disclosure" aria-hidden="true" />
            <Folder aria-hidden="true" />
            <span>{folder || "Beside " + source.name}</span>
            <small>
              {bytes(files.reduce((sum, item) => sum + item.file.size, 0))}
            </small>
          </summary>
          <div className="material-list">
            {files.map((item, index) => (
              <div className="material-item" key={index}>
                <span title={item.path}>{item.path.slice(folder.length)}</span>
                <small className="dependency-size">
                  {bytes(item.file.size)}
                </small>
                {replace?.(item.file, "dependency " + item.path)}
                <button
                  type="button"
                  className="remove-file"
                  title={"Remove " + item.path}
                  aria-label={"Remove dependency " + item.path}
                  onClick={() => change(items.filter((row) => row !== item))}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}
