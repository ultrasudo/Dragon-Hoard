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
export function mediaType(name: string) {
  const ext = extension(name);
  return Object.hasOwn(formats, ext)
    ? formats[ext]
    : "application/octet-stream";
}
