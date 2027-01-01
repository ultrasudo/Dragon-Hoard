import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { lstat, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { assetKind, extension } from "./formats";
import { coverId } from "./artwork";
import type { Catalog } from "./catalog";
import type { BlendFrame } from "./previews";
import { sharedRender, shareRender } from "./sharedPreviews";
import type { Library } from "./library";
import { variantMaterials } from "./modelFiles";

const script = fileURLToPath(
  new URL(
    import.meta.url.endsWith(".ts")
      ? "../scripts/blend-preview.py"
      : "./blend-preview.py",
    import.meta.url,
  ),
);

function executable() {
  if (process.env.HOARD_BLENDER) return process.env.HOARD_BLENDER;
  if (process.platform === "darwin") {
    const app = "/Applications/Blender.app/Contents/MacOS/Blender";
    if (existsSync(app)) return app;
  }
  if (process.platform === "win32" && process.env.ProgramFiles) {
    const root = join(process.env.ProgramFiles, "Blender Foundation");
    if (existsSync(root)) {
      const latest = readdirSync(root)
        .filter((name) => /^Blender [\d.]+$/.test(name))
        .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
        .map((name) => join(root, name, "blender.exe"))
        .find((path) => existsSync(path));
      if (latest) return latest;
    }
  }
  return "blender";
}

class RenderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type TextureFiles = {
  selected: Record<string, string>;
  other: Record<string, string>;
};
type TextureLink = { name: string; path: string; fallback?: boolean };

async function render(
  file: string,
  blender: string,
  textures: TextureFiles,
  signal: AbortSignal,
): Promise<Omit<BlendFrame, "quality">> {
  const work = await mkdtemp(join(tmpdir(), "dragon-hoard-blender-"));
  const output = join(work, "frame.png");
  const manifest = join(work, "textures.json");
  const report = join(work, "report.json");
  try {
    await writeFile(manifest, JSON.stringify(textures), { signal });
    signal.throwIfAborted();
    const child = spawn(
      blender,
      [
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        "--threads",
        "2",
        "--python-exit-code",
        "1",
        "--python",
        script,
        "--",
        file,
        output,
        manifest,
        report,
      ],
      {
        cwd: work,
        stdio: "ignore",
        windowsHide: true,
        // Keep user add-ons, credentials and temp files out of the render.
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          HOME: work,
          USERPROFILE: work,
          APPDATA: work,
          LOCALAPPDATA: work,
          TMP: work,
          TEMP: work,
          TMPDIR: work,
        },
      },
    );
    await new Promise<void>((resolve, reject) => {
      const stop = () => {
        child.kill("SIGKILL");
      };
      const deadline = AbortSignal.timeout(90_000);
      const cancel = AbortSignal.any([signal, deadline]);
      cancel.addEventListener("abort", stop, { once: true });
      child.on("error", () =>
        reject(
          new RenderError(
            503,
            "Blender is unavailable. Install Blender on the library host or set HOARD_BLENDER to its executable and restart Dragon Hoard.",
          ),
        ),
      );
      child.once("close", (code) => {
        cancel.removeEventListener("abort", stop);
        if (deadline.aborted)
          reject(
            new RenderError(
              504,
              "Blender took longer than 90 seconds to render this preview.",
            ),
          );
        else if (code !== 0) reject(new Error("Render failed"));
        else resolve();
      });
    });
    signal.throwIfAborted();
    const result = await lstat(output);
    if (!result.isFile() || result.size > 5 * 1024 * 1024)
      throw new Error("Invalid render");
    const bytes = await readFile(output, { signal });
    if (bytes.toString("hex", 0, 8) !== "89504e470d0a1a0a")
      throw new Error("Invalid render");
    const { missing, names } = JSON.parse(await readFile(report, "utf8"));
    if (
      !Number.isSafeInteger(missing) ||
      missing < 0 ||
      !Array.isArray(names) ||
      !names.every((name) => typeof name === "string")
    )
      throw new Error("Invalid render report");
    return { image: bytes, missing, names };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// Serialize Blender work only. Opening a completed frame never waits behind
// a render of another scene.
let queue: Promise<unknown> = Promise.resolve();

function enqueue(work: () => Promise<BlendFrame>) {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

async function textureFiles(
  library: Library,
  materials: TextureLink[],
  signal: AbortSignal,
) {
  const textures: TextureFiles = {
    selected: Object.create(null),
    other: Object.create(null),
  };
  for (const { name, path, fallback } of materials) {
    signal.throwIfAborted();
    if (assetKind(path) !== "Images") continue;
    try {
      const texture = await library.mediaFile(path);
      textures[fallback ? "other" : "selected"][name] = texture;
    } catch {
      // A missing attachment should not prevent previewing the mesh.
    }
  }
  return textures;
}

function sendFrame(
  res: ServerResponse,
  { image, quality, missing, names }: BlendFrame,
) {
  if (quality) res.setHeader("X-Hoard-Render-Quality", quality);
  if (missing) {
    res.setHeader("X-Hoard-Missing-Textures", missing);
    res.setHeader(
      "X-Hoard-Missing-Names",
      encodeURIComponent(JSON.stringify(names)),
    );
  }
  res.writeHead(200, { "Content-Type": "image/png" }).end(image);
}

export async function serveBlend(
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
  refresh: boolean,
) {
  if (params.get("id") !== library.id) {
    res.writeHead(409).end("Library changed. Refresh to continue.");
    return;
  }
  const path = params.get("path") ?? "";
  if (extension(path) !== "blend") {
    res.writeHead(400).end("Choose a Blender scene.");
    return;
  }
  const owner = params.get("asset") ?? path;
  const quality = params.get("quality") ?? "";
  const store = catalog.previews;
  const cached = () => store.blendFrame(library.id, path, quality);
  const online = !library.drive || library.drive.online;
  async function publish(frame: BlendFrame) {
    try {
      if (!online) throw new Error("Offline");
      await shareRender(library, path, frame, refresh, signal);
    } catch {
      signal.throwIfAborted();
      res.setHeader("X-Hoard-Preview-Local", "1");
    }
  }
  const { entries } = await catalog.scan(library);
  const entry = entries.find((item) => item.path === owner);
  if (owner !== path && !entry?.files?.formats.includes(path)) {
    res.writeHead(400).end("Unknown Blender scene. Refresh the library.");
    return;
  }
  const materials: TextureLink[] = [];
  if (params.has("quality")) {
    try {
      const selected = variantMaterials(entry, path, quality);
      materials.push(...selected);
      // A scene can use a 4K base color with a 1K roughness map and a 2K
      // environment. Do not substitute another copy of a selected filename.
      const basename = (name: string) =>
        name.split("/").pop()!.normalize().toLowerCase();
      const reserved = new Set(selected.map((item) => basename(item.name)));
      for (const item of entry?.files?.model?.materials ?? []) {
        if (
          item.quality === quality ||
          item.quality === "Shared" ||
          reserved.has(basename(item.path))
        )
          continue;
        materials.push({ name: item.path, path: item.path, fallback: true });
      }
    } catch {
      res.writeHead(400).end("Unknown material set. Refresh the library.");
      return;
    }
  }
  if (!refresh) {
    const saved = cached();
    if (online) {
      try {
        const shared = await sharedRender(library, path, quality, signal);
        if (
          shared &&
          (shared.quality === quality || saved?.quality !== quality)
        ) {
          if (
            !saved ||
            shared.quality !== saved.quality ||
            !Buffer.from(shared.image).equals(saved.image) ||
            shared.missing !== saved.missing ||
            JSON.stringify(shared.names) !== JSON.stringify(saved.names)
          )
            store.saveBlendFrame(library.id, owner, path, shared);
          return sendFrame(res, shared);
        }
        // Also publish frames made by earlier versions without starting Blender.
        if (saved) await publish(saved);
      } catch {
        if (signal.aborted) return;
        if (!saved) {
          res
            .writeHead(404)
            .end(
              "Cannot read the shared preview or scene. Check the library before rendering again.",
            );
          return;
        }
        res.setHeader("X-Hoard-Preview-Local", "1");
      }
    }
    if (saved) return sendFrame(res, saved);
    if (
      params.has("cached") ||
      entry?.cover ||
      coverId(store.ids(library.id, { path: owner }))
    ) {
      res.writeHead(204).end();
      return;
    }
  }
  const file = await library.mediaFile(path);
  try {
    const frame = await enqueue(async () => {
      signal.throwIfAborted();
      // A simultaneous first open may have completed while we waited.
      const saved = !refresh && cached();
      if (saved) return saved;
      const textures = await textureFiles(library, materials, signal);
      const result = await render(file, executable(), textures, signal);
      signal.throwIfAborted();
      const frame = { ...result, quality };
      store.saveBlendFrame(library.id, owner, path, frame);
      await publish(frame);
      return frame;
    });
    sendFrame(res, frame);
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof RenderError)
      res.writeHead(error.status).end(error.message);
    else
      res
        .writeHead(422)
        .end(
          "Blender could not render this scene. Check the Blender version, camera and visible geometry.",
        );
  }
}
