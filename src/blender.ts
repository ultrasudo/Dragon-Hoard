import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { lstat, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extension } from "./formats";
import type { Library } from "./library";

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

async function render(file: string, blender: string, signal: AbortSignal) {
  const work = await mkdtemp(join(tmpdir(), "dragon-hoard-blender-"));
  const output = join(work, "frame.png");
  try {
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
    return bytes;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// Only the inspector renders scenes. Serialize across clients and check the
// cache inside the queue so simultaneous requests share the finished frame.
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, Buffer>();

function frame(file: string, signal: AbortSignal) {
  const next = queue.then(async () => {
    signal.throwIfAborted();
    const { mtimeMs, ctimeMs, size } = await stat(file);
    const blender = executable();
    const key = JSON.stringify([blender, file, mtimeMs, ctimeMs, size]);
    const hit = cache.get(key);
    if (hit) return hit;
    const bytes = await render(file, blender, signal);
    if (cache.size >= 8) cache.delete(cache.keys().next().value!);
    cache.set(key, bytes);
    return bytes;
  });
  queue = next.catch(() => {});
  return next;
}

export async function serveBlend(
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  signal: AbortSignal,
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
  const file = await library.mediaFile(path);
  try {
    const image = await frame(file, signal);
    res.writeHead(200, { "Content-Type": "image/png" }).end(image);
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
