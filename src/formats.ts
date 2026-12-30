const formats: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  txt: "text/plain",
  md: "text/plain",
  json: "text/plain",
};
export const extension = (name: string) =>
  name.split(".").slice(1).pop()?.toLowerCase() ?? "";
export const isArchive = (name: string) => /\.(zip|rar|7z)$/i.test(name);
export function mediaType(name: string) {
  const ext = extension(name);
  return Object.hasOwn(formats, ext)
    ? formats[ext]
    : "application/octet-stream";
}

export function assetKind(name: string) {
  const ext = extension(name);
  if (
    [
      "glb",
      "gltf",
      "obj",
      "fbx",
      "blend",
      "stl",
      "dae",
      "usd",
      "usdz",
      "3ds",
    ].includes(ext)
  )
    return "3D models";
  if (
    [
      "ase",
      "aseprite",
      "psd",
      "exr",
      "tga",
      "dds",
      "hdr",
      "tif",
      "tiff",
      "svg",
    ].includes(ext)
  )
    return "Images";
  if (["mid", "midi", "aiff", "aif"].includes(ext)) return "Audio";
  if (ext === "uasset" || ext === "umap") return "Unreal assets";
  if (ext === "uproject") return "Unreal projects";
  if (ext === "unitypackage") return "Unity packages";
  if (["zip", "7z", "rar", "tar", "gz"].includes(ext)) return "Archives";
  if (["gd", "cs", "py", "shader", "glsl", "js", "ts"].includes(ext))
    return "Tools";
  switch (mediaType(name).split("/")[0]) {
    case "audio":
      return "Audio";
    case "video":
      return "Video";
    case "image":
      return "Images";
    case "text":
      return "Documents";
    default:
      return "Other";
  }
}
export type Kind = ReturnType<typeof assetKind>;
export function canHide(kind: Kind) {
  return kind === "Images" || kind === "Video";
}
