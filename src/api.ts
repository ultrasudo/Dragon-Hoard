import type { Listing } from "./library";
declare global {
  interface Window {
    desktop?: { choose: () => Promise<boolean> };
  }
}
export async function list(
  path: string,
  q: string,
  signal: AbortSignal,
): Promise<Listing | null> {
  const res = await fetch("/api/list?" + new URLSearchParams({ path, q }), {
    signal,
  });
  if (!res.ok)
    throw new Error(
      "Folder unavailable. Check the connection and folder permissions.",
    );
  return res.json();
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
