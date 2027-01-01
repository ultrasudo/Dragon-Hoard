import {
  assetKind,
  extension,
  isArchive,
  isModelFile,
  substanceFormat,
} from "./formats";
import { identifyMap } from "./materialMaps";
import type { InboxFile } from "./inboxFiles";
import { qualityOf, resolutionLabels } from "./modelFiles";
import {
  packageMember,
  unrealPackage,
  unrealPayload,
  unrealProject,
} from "./unreal";

export type Role = "Main" | "Format" | "Materials" | "Companion" | "Skip";

function material(name: string) {
  return (
    assetKind(name) === "Materials" ||
    /\.(exr|png|jpe?g|tga|tiff?|hdr|dds|webp|bin|ktx2?|basis)$/i.test(name) ||
    (isArchive(name) &&
      /(?:^|[_ .-])(exr|maps?|textures?|materials?)(?:[_ .-]|$)/i.test(name))
  );
}

// A browser may be sending unrelated downloads to the same folder.
// Infer variants only for a shared basename, e.g. Oak_high.glb + Oak_gltf_mid.zip.
const resolutions = resolutionLabels.flatMap(({ labels }) => labels).join("|");
const modelSuffix = new RegExp(
  `(?:[_ .-]+(?:raw|high|mid|medium|low|ue[45]?|unreal|gltf|glb|fbx|obj|usdz|blend|exr|hdri|environment|sbs|sbsar|sbsrar|uv|triplanar|planar|maps?|textures?|materials?|${resolutions}|diffuse|albedo|normal|roughness|metallic|ao|basecolor))+$`,
);

function modelKey(name: string) {
  const hint = assetKind(name) === "Images" && identifyMap(name);
  const stem =
    hint && hint.map === "Diffusion" ? hint.name : name.replace(/\.[^.]+$/, "");
  return stem.normalize().toLowerCase().replace(modelSuffix, "");
}

export function planInbox(
  files: InboxFile[],
  main: string,
  roles: Record<string, Role>,
) {
  const candidates = files.filter(
    (f) => !roles[f.inboxToken] || roles[f.inboxToken] === "Main",
  );
  const glbs = candidates.filter((f) => extension(f.name) === "glb");
  // Once the user has made a choice, never substitute a newly arrived file
  // for a removed or replaced download during the next inbox poll.
  const primary = main
    ? candidates.find((f) => f.inboxToken === main)
    : (glbs.find((f) => qualityOf(f.name) === "High") ??
      glbs[0] ??
      candidates.find((f) => assetKind(f.name) === "3D models") ??
      candidates.find((f) => unrealPackage(f.name) || unrealProject(f.name)) ??
      candidates.find((f) => extension(f.name) === "sbs") ??
      candidates.find((f) => substanceFormat(f.name)) ??
      candidates.find((f) => isArchive(f.name) && !material(f.name)) ??
      candidates.find((f) => !unrealPayload(f.name) && !material(f.name)) ??
      candidates[0]);

  const substance = !!primary && !!substanceFormat(primary.name);
  const canAttachMaps =
    substance ||
    (!!primary && isModelFile(primary.name) && !material(primary.name));

  function options(file: InboxFile): Role[] {
    if (
      !primary ||
      file === primary ||
      unrealPackage(file.name) ||
      unrealProject(file.name)
    )
      return ["Main", "Skip"];
    if (unrealPayload(file.name))
      return packageMember(primary.name, file.name)
        ? ["Main", "Companion", "Skip"]
        : ["Main", "Skip"];
    return canAttachMaps
      ? ["Main", "Format", "Materials", "Skip"]
      : ["Main", "Format", "Skip"];
  }

  function role(file: InboxFile): Role {
    if (file === primary) return "Main";
    const requested = roles[file.inboxToken];
    if (requested)
      return options(file).includes(requested) ? requested : "Skip";
    if (!primary) return "Skip";
    if (packageMember(primary.name, file.name)) return "Companion";
    if (!canAttachMaps || modelKey(primary.name) !== modelKey(file.name))
      return "Skip";
    if (substance && substanceFormat(file.name)) return "Format";
    if (material(file.name)) return "Materials";
    if (substance) return "Skip";
    return isModelFile(file.name) ? "Format" : "Skip";
  }

  function choose(file: InboxFile, next: Role) {
    const updated = { ...roles };
    const token = file.inboxToken;
    const changesMain = next === "Main" || file === primary;
    const sameAsset =
      next === "Main" &&
      primary &&
      modelKey(file.name) === modelKey(primary.name);
    // Keep explicit attachments when switching between quality levels of
    // one asset. Only exclusions carry over to a different asset.
    if (changesMain && !sameAsset) {
      for (const key of Object.keys(updated)) {
        if (updated[key] !== "Skip") delete updated[key];
      }
    }
    if (next === "Main") {
      delete updated[token];
      return { main: token, roles: updated };
    }
    updated[token] = next;
    return {
      main: file === primary ? "" : (primary?.inboxToken ?? main),
      roles: updated,
    };
  }
  return { primary, role, options, choose };
}
