import { useEffect, useState } from "react";
import { Film, Star, X } from "lucide-react";
import { extension, mediaType } from "./formats";
import { videoTypes } from "./artwork";

function LocalImage({ file }: { file: File }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const source = URL.createObjectURL(file);
    setUrl(source);
    return () => URL.revokeObjectURL(source);
  }, [file]);
  return <img src={url} loading="lazy" alt={file.name} />;
}

export function ImportPreviews({
  files,
  change,
}: {
  files: File[];
  change: (files: File[]) => void;
}) {
  if (!files.length) return null;
  const cover = files.find(
    (file) => !videoTypes.includes(mediaType(file.name)),
  );
  return (
    <div className="import-previews">
      {files.map((file) => {
        const video = videoTypes.includes(mediaType(file.name));
        const rest = files.filter((item) => item !== file);
        return (
          <div className="import-tile" key={file.name} title={file.name}>
            {video ? (
              <div className="import-clip">
                <Film />
                {extension(file.name).toUpperCase()}
              </div>
            ) : (
              <LocalImage file={file} />
            )}
            {!video && (
              <button
                className="import-star"
                aria-pressed={file === cover}
                aria-label={"Use " + file.name + " as cover"}
                title={file === cover ? "Cover image" : "Set as cover"}
                onClick={() => change([file, ...rest])}
              >
                <Star />
                {file === cover && "Cover"}
              </button>
            )}
            <button
              className="import-remove"
              aria-label={"Remove " + file.name}
              onClick={() => change(rest)}
            >
              <X />
            </button>
          </div>
        );
      })}
    </div>
  );
}
