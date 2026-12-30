export const defaultLayout = {
  view: "grid" as "grid" | "list",
  size: 2,
  sidebar: true,
  details: true,
};
export type Layout = typeof defaultLayout;

// Preferences also cross the desktop IPC boundary. Only persist known values.
export function parseLayout(value: unknown): Layout {
  const data = (
    value && typeof value === "object" ? value : {}
  ) as Partial<Layout>;
  return {
    view: data.view === "list" ? "list" : "grid",
    size:
      typeof data.size === "number" &&
      Number.isInteger(data.size) &&
      data.size >= 0 &&
      data.size <= 4
        ? data.size
        : defaultLayout.size,
    sidebar: data.sidebar !== false,
    details: data.details !== false,
  };
}
