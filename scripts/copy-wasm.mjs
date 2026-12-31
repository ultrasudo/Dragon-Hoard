import { copyFile } from "node:fs/promises";
import { createRequire } from "node:module";
const resolve = createRequire(import.meta.url).resolve;
await copyFile(
  resolve("@imagemagick/magick-wasm/magick.wasm"),
  "dist/magick.wasm",
);
for (const name of ["NOTICE", "LICENSE"]) {
  await copyFile(
    "node_modules/@imagemagick/magick-wasm/" + name,
    "dist/Magick-" + name,
  );
}
await copyFile("node_modules/tar/LICENSE.md", "dist/tar-LICENSE.md");
for (const name of ["yazl", "buffer-crc32", "image-size", "pdfjs-dist"]) {
  await copyFile(
    "node_modules/" + name + "/LICENSE",
    "dist/" + name + "-LICENSE",
  );
}

await copyFile("scripts/blend-preview.py", "dist/blend-preview.py");
