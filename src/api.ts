import type { SynologyLocation, SynologyAuth } from "./synology";
import type { Transfer, Progress } from "./transfer";
import type { Layout } from "./layout";
import type { PreviewTarget } from "./artwork";
import type { DesktopUpdate } from "./updateNotes";
import type { AssetDetails } from "./assetDetails";
import type { SavedLicense } from "./assetFiles";
import { postAssetFiles, type UploadProgress } from "./upload";

declare global {
  interface Window {
    desktop?: {
      onUpdate: (notify: (update: DesktopUpdate) => void) => () => void;
      restartForUpdate: () => Promise<void>;
      transfer: (
        id: string,
        action: Transfer,
        report: (value: Progress) => void,
      ) => Promise<string>;
      stopTransfer: () => void;
      localCopies: (id: string, path: string) => Promise<string[]>;
      reveal: (id: string, path: string) => Promise<boolean>;
      layout: () => Promise<Layout>;
      saveLayout: (value: Layout) => Promise<void>;
      connectSynology: (
        location: SynologyLocation,
        auth: SynologyAuth,
      ) => Promise<string>;
      disconnectSynology: (id: string) => Promise<void>;
      choose: (network?: boolean) => Promise<boolean>;
      downloadModel: (id: string, url: string) => Promise<string>;
      stopDownload: () => void;
      openSource: (url: string) => Promise<void>;
      copyBraveFolder: () => Promise<void>;
    };
  }
}
export const fileUrl = (path: string) =>
  "/api/file?" + new URLSearchParams({ path });
export function bytes(n: number) {
  const unit = Math.min(
    4,
    Math.floor(Math.log(Math.max(n, 1)) / Math.log(1024)),
  );
  return (
    Number((n / 1024 ** unit).toFixed(1)) +
    " " +
    ["B", "KB", "MB", "GB", "TB"][unit]
  );
}

export function saveMetadata(
  library: string,
  path: string,
  { source, creator, license, revision }: AssetDetails,
  file?: File | SavedLicense,
  onProgress?: (progress: UploadProgress) => void,
) {
  const params = new URLSearchParams({ path });
  const fields = { source, creator, license, revision };
  if (!file)
    return fetch("/api/metadata?" + params, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: library, ...fields }),
    });
  params.set("action", "license");
  const manifest = new Blob([
    JSON.stringify({
      ...fields,
      name: file.name,
      licenseFrom: "asset" in file ? file.asset : undefined,
    }),
  ]);
  const body = file instanceof File ? new Blob([manifest, file]) : manifest;
  return postAssetFiles("/api/asset-files?" + params, library, body, {
    manifestSize: manifest.size,
    onProgress: file instanceof File ? onProgress : undefined,
  });
}

export async function editPreview(
  library: string,
  target: PreviewTarget,
  change:
    | { action: "add"; file: Blob; type: string }
    | { action: "cover" | "remove"; image: string },
) {
  const params = new URLSearchParams({ ...target, action: change.action });
  const headers: Record<string, string> = { "X-Hoard-Library": library };
  if (change.action === "add") headers["Content-Type"] = change.type;
  else params.set("image", change.image);
  const response = await fetch("/api/previews?" + params, {
    method: "POST",
    headers,
    body: change.action === "add" ? change.file : undefined,
  });
  if (!response.ok)
    throw new Error((await response.text()) || "Could not update previews.");
  return (await response.json()) as string[];
}

export async function saveMediaSelection(
  library: string,
  paths: Set<string>,
  hide: boolean,
  target?: PreviewTarget,
) {
  const params = new URLSearchParams(
    target ? { ...target, action: "library" } : { action: "visibility" },
  );
  const response = await fetch("/api/previews?" + params, {
    method: "POST",
    headers: { "X-Hoard-Library": library, "Content-Type": "application/json" },
    body: JSON.stringify({ paths: [...paths], hide }),
  });
  if (!response.ok)
    throw new Error((await response.text()) || "Could not save the selection.");
  return response;
}
