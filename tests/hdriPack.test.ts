import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectHdriPack } from "../src/hdriPack";
import { readTextureDrop } from "../src/textureDrop";

const signal = new AbortController().signal;
const file = (name: string, width?: number, height?: number) =>
  new File(
    [
      width
        ? `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`
        : "no dimensions",
    ],
    name,
  );
async function inspect(...files: File[]) {
  return inspectHdriPack(await readTextureDrop(files, signal), signal);
}

test("NightEnvironment HDRI pack assigns the panorama, tone-mapped source and both covers", async () => {
  const name = "NightEnvironmentHDRI013";
  const main = file(name + "_16K_HDR.exr", 16384, 8192);
  const tone = file(name + "_16K_TONEMAPPED.jpg", 16384, 8192);
  const webp = file(name + ".webp", 1024, 1024);
  const png = file(name + ".png", 512, 512);
  const license = file("LICENSE.txt");
  const pack = await inspect(png, tone, main, license, webp);
  assert.ok(pack?.detected);
  assert.equal(pack.primary, main);
  assert.deepEqual(
    pack.formats.map((f) => f.name),
    [tone.name],
  );
  assert.deepEqual(
    pack.previews.map((f) => f.name),
    [webp.name, png.name],
  );
  assert.equal(pack.license, license);
  assert.ok(
    (
      await inspect(
        file(name + "_16K_HDR.exr"),
        file(name + "_16K_TONEMAPPED.jpg"),
        file(name + ".png"),
      )
    )?.detected,
  );
});

test("dimensions outrank misleading resolution labels, including in dropped folders", async () => {
  const main = file("Dusk_2k.exr", 16384, 8192);
  const other = file("Dusk_8k.exr", 4096, 2048);
  const cover = file("preview.jpg", 1024, 720);
  const large = file("Dusk.png", 4096, 2048);
  const license = file("License.pdf");
  for (const f of [main, other, cover, large, license])
    Object.defineProperty(f, "webkitRelativePath", { value: "Dusk/" + f.name });
  const pack = await inspect(cover, other, large, main, license);
  assert.equal(pack?.license, license);
  assert.ok(pack?.detected);
  assert.equal(pack.primary, main);
  assert.deepEqual(
    pack.formats.map((f) => f.name),
    [other.name, large.name],
  );
  assert.deepEqual(
    pack.previews.map((f) => f.name),
    [cover.name],
  );
});

test("PBR maps, mixed scenes and ambiguous sets require an explicit HDRI choice", async () => {
  const light = file("Studio.hdr");
  for (const files of [
    [file("Studio_Normal.exr", 2048, 1024), file("Studio_Height.png")],
    [light, file("Studio_Roughness.tiff")],
    [light, file("Sunset.hdr")],
    [light, file("Sunset_TONEMAPPED.jpg")],
    [file("Clay.exr", 1024, 1024), file("Clay.png")],
  ]) {
    const pack = await inspect(...files);
    assert.ok(pack);
    assert.equal(pack.detected, false);
    assert.equal(pack.primary, files[0]);
  }
  assert.equal(await inspect(light, file("Studio.sbs")), undefined);
  assert.equal(
    await inspect(file("Clay.png"), file("Clay_Normal.jpg")),
    undefined,
  );
});

test("an oversized cover is kept as a format and a 2:1 TIFF can identify a panorama", async () => {
  const large = file("Forest_preview.webp", 1024, 1024);
  Object.defineProperty(large, "size", { value: 20 * 1024 ** 2 });
  const pack = await inspect(large, file("Forest.tif", 8192, 4096));
  assert.ok(pack?.detected);
  assert.equal(pack.formats[0], large);
  assert.equal(pack.previews.length, 0);
});
