import { assetKind } from "./formats";
import { checkRelativePaths } from "./relativePaths";

// The main video is always the first lesson. Only additional videos live
// under Lessons. Books use alternate formats for editions and have no lessons.
export interface LearningFiles<T = string> {
  lessons: T[];
  resources: T[];
}
export type LearningUpload<T = File> = LearningFiles<{ file: T; path: string }>;

export function learningItems<T>(files?: LearningFiles<T>): T[] {
  return files ? [...files.lessons, ...files.resources] : [];
}

export function learningNames<T>(files?: LearningUpload<T>) {
  if (!files) return;
  return {
    lessons: files.lessons.map((item) => item.path),
    resources: files.resources.map((item) => item.path),
  };
}

export function checkLearning(
  files: LearningFiles,
  primary: string,
  valid: (part: string) => boolean,
) {
  const kind = assetKind(primary);
  if (
    (kind !== "Books" && kind !== "Video") ||
    !files ||
    Object.keys(files).some((key) => key !== "lessons" && key !== "resources")
  )
    throw new Error("Choose a video tutorial or book.");
  checkRelativePaths(files.resources, valid);
  const lessons = checkRelativePaths(files.lessons, valid);
  if (
    lessons.length &&
    (kind !== "Video" || lessons.some((path) => assetKind(path) !== "Video"))
  )
    throw new Error("Choose video files for lessons.");
}
