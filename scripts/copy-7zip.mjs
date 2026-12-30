import { chmod, copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

// The Docker distribution can be built on a Windows or macOS workstation.
// Include Linux targets regardless of the desktop doing the build.
const platform =
  { win32: "win", darwin: "mac" }[process.platform] ?? process.platform;
const targets = new Set([
  "linux/x64",
  "linux/arm64",
  "linux/arm",
  platform + "/" + process.arch,
]);
for (const target of targets) {
  const dest = join("dist", "7zip", target);
  await mkdir(dest, { recursive: true });
  const files = target.startsWith("win/") ? ["7z.exe", "7z.dll"] : ["7zz"];
  for (const file of [...files, "License.txt"]) {
    await copyFile(
      join("node_modules/7z-bin/bin", target, file),
      join(dest, file),
    );
    if (file === "7zz") await chmod(join(dest, file), 0o755);
  }
}
await copyFile("node_modules/7z-bin/LICENSE", "dist/7zip/LICENSE");
