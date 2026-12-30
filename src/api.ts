import type { Transfer, Progress } from "./transfer";
import type { Layout } from "./layout";
import type { PreviewTarget } from "./artwork";

declare global {
  interface Window {
    desktop?: {
      transfer: (
        id: string,
        action: Transfer,
        report: (value: Progress) => void,
      ) => Promise<string>;
      stopTransfer: () => void;
      reveal: (id: string, path: string) => Promise<boolean>;
      layout: () => Promise<Layout>;
      saveLayout: (value: Layout) => Promise<void>;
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
