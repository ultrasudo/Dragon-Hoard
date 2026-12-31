import { FilePlus, FolderPlus, ListVideo, X } from "lucide-react";
import type { ReactNode } from "react";
import { Picker } from "./ImportPicker";
import { assetKind, categories } from "./formats";
import {
  checkLearning,
  learningItems,
  learningNames,
  type LearningUpload,
} from "./learning";

const lessonsAccept = categories.Video.split(" ")
  .map((ext) => "." + ext)
  .join(",");
const empty = { lessons: [], resources: [] };

export function LearningFields<T>({
  name,
  value,
  change,
  error,
  replace,
}: {
  name: string;
  value?: LearningUpload<T>;
  change: (files?: LearningUpload<T | File>) => void;
  error: (message: string) => void;
  replace?: (item: T, path: string) => ReactNode;
}) {
  const kind = assetKind(name);
  if (kind !== "Video" && kind !== "Books") return null;
  const video = kind === "Video";
  const files = value ?? empty;
  const hasFiles = !!learningItems(files).length;
  function update(next: LearningUpload<T | File>) {
    try {
      checkLearning(
        learningNames(next)!,
        name,
        (part) => !!part && !part.startsWith(".") && !/[\\:]/.test(part),
      );
      change(video || learningItems(next).length ? next : undefined);
      error("");
    } catch (reason) {
      error((reason as Error).message);
    }
  }
  function add(key: "lessons" | "resources", picked: File[]) {
    const added = picked
      .map((file) => ({ file, path: file.webkitRelativePath || file.name }))
      .filter(
        ({ path }) => !path.split("/").some((part) => part.startsWith(".")),
      )
      .sort((a, b) =>
        a.path.localeCompare(b.path, undefined, { numeric: true }),
      );
    if (!added.length)
      return error("Choose visible files or a folder containing them.");
    update({ ...files, [key]: [...files[key], ...added] });
  }
  function list(key: "lessons" | "resources") {
    if (!files[key].length) return null;
    return (
      <div className="learning-items">
        {files[key].map(({ file, path }, index) => (
          <div key={path} className="edit-file">
            <span title={path}>
              {key === "lessons" && index + 2 + ". "}
              {path}
            </span>
            {replace?.(file, path)}
            <button
              type="button"
              aria-label={"Remove " + path}
              onClick={() =>
                update({
                  ...files,
                  [key]: files[key].filter((item) => item.path !== path),
                })
              }
            >
              <X />
            </button>
          </div>
        ))}
      </div>
    );
  }
  return (
    <>
      {video && (
        <div className="import-row">
          <div>
            <label className="tutorial-toggle">
              <input
                type="checkbox"
                checked={!!value}
                disabled={hasFiles}
                onChange={(e) => {
                  change(e.target.checked ? empty : undefined);
                  error("");
                }}
              />
              Video tutorial
            </label>
            <small>
              {value
                ? "The main video plays first. New lessons follow in filename order."
                : "Keep lessons and practice files together."}
            </small>
          </div>
          {value && (
            <Picker
              title="Add lessons"
              inputLabel="Lesson videos"
              multiple
              accept={lessonsAccept}
              choose={(picked) => add("lessons", picked)}
            >
              <ListVideo />
            </Picker>
          )}
        </div>
      )}
      {video && list("lessons")}
      {(!video || value) && (
        <>
          <div className="import-row">
            <div>
              <b>
                Resources
                {files.resources.length
                  ? " (" + files.resources.length + ")"
                  : ""}
              </b>
              <small>Projects, exercises and reference files</small>
            </div>
            <Picker
              title="Add files"
              inputLabel="Resource files"
              multiple
              choose={(picked) => add("resources", picked)}
            >
              <FilePlus />
            </Picker>
            <Picker
              title="Add folder"
              inputLabel="Resource folder"
              multiple
              directory
              choose={(picked) => add("resources", picked)}
            >
              <FolderPlus />
            </Picker>
          </div>
          {list("resources")}
        </>
      )}
    </>
  );
}
