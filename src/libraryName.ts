import { metadataSuffix } from "./assetDetails";

export function allowed(name: string) {
  return (
    name &&
    !name.startsWith(".") &&
    !name.endsWith(metadataSuffix) &&
    name !== "@eaDir" &&
    name !== "#recycle" &&
    !/[\\:\0]/.test(name)
  );
}

export function validLibraryName(name: string) {
  return (
    !!allowed(name) &&
    name.trim() === name &&
    !/[\/<>"|?*\x00-\x1f]|\.$/.test(name) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) &&
    !name.toLowerCase().endsWith(metadataSuffix)
  );
}
