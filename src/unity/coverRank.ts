export const maxAttempts = 12;
export const names = [
  "cover",
  "thumbnail",
  "preview",
  "artwork",
  "banner",
  "icon",
  "package",
  "folder",
  "front",
];

export function rank(name: string, stem: string) {
  const match = /^\.?([^/]+)\.(png|jpe?g|webp)$/i.exec(name);
  if (!match) return Infinity;
  const base = match[1].toLowerCase();
  if (base === stem) return 0;
  const index = names.indexOf(
    base.replace(/^(?:package|pack)[ ._-]?/, "") || base,
  );
  return index < 0 ? Infinity : index + 1;
}
