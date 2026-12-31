import { bytes } from "./api";
import type { UploadProgress } from "./upload";

export function UploadBar({
  progress,
  finishing = "Saving to library…",
}: {
  progress: UploadProgress;
  finishing?: string;
}) {
  const { loaded, total } = progress;
  const uploading = loaded < total;
  return (
    <div className="upload-progress">
      <div>
        <span role="status">{uploading ? "Uploading" : finishing}</span>
        {uploading && (
          <span>
            {bytes(loaded)} of {bytes(total)}
          </span>
        )}
        {total > 0 && (
          <strong>
            {uploading
              ? Math.floor((loaded / total) * 100) + "%"
              : "100% uploaded"}
          </strong>
        )}
      </div>
      <progress
        aria-label={uploading ? "Upload progress" : finishing}
        value={uploading ? loaded : undefined}
        max={total || 1}
      />
    </div>
  );
}
