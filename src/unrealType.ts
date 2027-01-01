import { packageClass, type ReadRange } from "./unrealPackage";

const classLabels: Record<string, string> = {
  MaterialInstanceConstant: "Material Instance",
  Texture2D: "Texture 2D",
  AnimSequence: "Animation Sequence",
  AnimMontage: "Animation Montage",
  AnimBlueprint: "Animation Blueprint",
  BlueprintGeneratedClass: "Blueprint",
  WidgetBlueprintGeneratedClass: "Widget Blueprint",
  AnimBlueprintGeneratedClass: "Animation Blueprint",
  World: "Level",
};

const prefixes: Record<string, string> = {
  SM: "Static Mesh",
  SK: "Skeletal Mesh",
  SKM: "Skeletal Mesh",
  T: "Texture",
  M: "Material",
  MI: "Material Instance",
  MF: "Material Function",
  BP: "Blueprint",
  WBP: "Widget Blueprint",
  ABP: "Animation Blueprint",
  NS: "Niagara System",
  NE: "Niagara Emitter",
  DT: "Data Table",
  DA: "Data Asset",
  SW: "Sound Wave",
  SC: "Sound Cue",
  PHYS: "Physics Asset",
};

export type UnrealType = {
  label: string;
  className?: string;
  source: "registry" | "thumbnail" | "export" | "filename" | "map" | "unknown";
};

function packageName(path: string) {
  return path
    .split("/")
    .pop()!
    .replace(/\.uasset$/i, "");
}

export function typeLabel(type: UnrealType) {
  return type.source === "filename" ? "Likely " + type.label : type.label;
}

export async function readUnrealType(
  path: string,
  read: ReadRange,
): Promise<UnrealType> {
  if (/\.umap$/i.test(path)) return unrealFallback(path);
  const stem = packageName(path);
  const result = await packageClass(stem.toLowerCase(), read).catch(
    () => undefined,
  );
  if (result) {
    const name = result.className;
    const label = Object.hasOwn(classLabels, name)
      ? classLabels[name]
      : name
          .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
          .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
    return { ...result, label };
  }
  return unrealFallback(path);
}

export function unrealFallback(path: string): UnrealType {
  if (/\.umap$/i.test(path)) return { label: "Level", source: "map" };
  const stem = packageName(path);
  const prefix = /^([a-z]+)_.+/i.exec(stem)?.[1].toUpperCase();
  if (prefix && prefixes[prefix])
    return { label: prefixes[prefix], source: "filename" };
  return { label: "Unknown type", source: "unknown" };
}
