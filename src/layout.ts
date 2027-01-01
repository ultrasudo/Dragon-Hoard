export const previewModels = [
  "Sphere",
  "Cube",
  "Cylinder",
  "Torus",
  "Plane",
] as const;
export type PreviewModel = (typeof previewModels)[number];

export const defaultLayout = {
  view: "grid" as "grid" | "list",
  size: 2,
  previewModel: "Sphere" as PreviewModel,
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
    previewModel:
      previewModels.find((value) => value === data.previewModel) ??
      defaultLayout.previewModel,
    sidebar: data.sidebar !== false,
    details: data.details !== false,
  };
}
