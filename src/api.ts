declare global {
  interface Window {
    desktop?: { choose: () => Promise<boolean> };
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
