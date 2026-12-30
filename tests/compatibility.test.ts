import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileUrl } from "../src/api";
import { Catalog } from "../src/catalog";
import {
  assetKind,
  categories,
  extension,
  mediaType,
  rasterFormat,
} from "../src/formats";
import { createApp } from "../src/http";
import { pageSize } from "../src/limits";
import { Library } from "../src/library";
import { transfer } from "../src/transfer";

test("classification is independent of parent dots, case, and inline media safety", () => {
  assert.equal(extension("Asset.v2/README"), "");
  assert.equal(extension("Art.v1\\Frame.JPEG"), "jpeg");
  assert.equal(assetKind("LICENSE"), "Documents");
  assert.equal(assetKind("Untitled"), "Other");
  assert.equal(assetKind("custom.constructor"), "Other");
  for (const ext of [
    "html",
    "svg",
    "js",
    "vbs",
    "exe",
    "constructor",
    "pdf",
    "glb",
  ]) {
    assert.equal(mediaType("file." + ext), "application/octet-stream");
    assert.equal(rasterFormat("file." + ext), undefined);
  }
});

test("raster previews include native and artist formats while leaving originals downloadable", () => {
  for (const ext of categories.Images.split(" ")) {
    if (mediaType("asset." + ext).startsWith("image/"))
      assert.ok(rasterFormat("asset." + ext), ext);
  }
  for (const ext of [
    "tif",
    "tga",
    "aseprite",
    "dds",
    "psd",
    "psb",
    "exr",
    "hdr",
    "xcf",
    "qoi",
  ]) {
    assert.ok(rasterFormat("asset." + ext.toUpperCase()), ext);
    assert.equal(mediaType("asset." + ext), "application/octet-stream");
  }
});

// Intentionally opaque test bytes. Import and export must never depend on
// a functioning decoder, including when the content is damaged or unknown.
test("every registered extension and arbitrary originals survive a NAS disconnect byte for byte", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "hoard-formats-"));
  const root = join(tmp, "share");
  await mkdir(root);
  const library = Library.network(root, join(tmp, "cache"));
  const catalog = new Catalog(join(tmp, "catalog.sqlite"));
  const server = createApp(() => library, "Bearer test", catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(async () => {
    server.close();
    catalog.close();
    library.drive!.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port;
  const headers = {
    authorization: "Bearer test",
    "x-hoard-library": library.id,
  };
  await catalog.gallery(library, new URLSearchParams());
  const samples = new Map<string, Buffer<ArrayBuffer>>();
  for (const [kind, extensions] of Object.entries(categories)) {
    for (const ext of extensions.split(" ")) {
      const name = "Fixture " + samples.size + "." + ext.toUpperCase();
      assert.equal(assetKind(name), kind, ext);
      const data = Buffer.concat([
        Buffer.from([255, 0, 2, 128]),
        Buffer.from(name),
      ]);
      samples.set(name, data);
    }
  }
  for (const [name, data] of [
    ["Empty", Buffer.alloc(0)],
    ["# 纹理 + & %.x-unknown", Buffer.from([0, 255, 128, 42, 10, 0])],
    ["tool.js", Buffer.from("throw new Error()")],
    ["Manual.html", Buffer.from("<script>throw 1</script>")],
    ["asset.version4.新", Buffer.from("custom")],
    ["No extension", Buffer.from("opaque")],
  ] as const)
    samples.set(name, data);
  for (const [name, data] of samples) {
    const response = await fetch(
      base + "/api/import?" + new URLSearchParams({ name }),
      { method: "POST", headers, body: data },
    );
    assert.equal(response.status, 201, name);
    assert.equal((await response.json()).path, name);
  }
  const gallery = await catalog.gallery(
    library,
    new URLSearchParams("refresh=1"),
  );
  assert.equal(gallery.total, samples.size);
  const found = new Set<string>();
  for (let offset = 0; offset < samples.size; offset += pageSize) {
    const page = await catalog.gallery(
      library,
      new URLSearchParams({ offset: String(offset) }),
    );
    for (const item of page.assets) {
      assert.equal(item.kind, assetKind(item.name), item.path);
      found.add(item.path);
    }
  }
  assert.deepEqual(found, new Set(samples.keys()));
  assert.equal(
    await transfer(
      catalog,
      library,
      { kind: "all" },
      new AbortController().signal,
      () => {},
    ),
    samples.size,
  );
  await rename(root, join(tmp, "disconnected"));
  assert.equal(await library.drive!.check(), false);
  for (const [path, bytes] of samples) {
    const response = await fetch(base + fileUrl(path) + "&download", {
      headers,
    });
    assert.equal(response.status, 200, path);
    assert.match(
      response.headers.get("content-disposition") ?? "",
      /^attachment;/,
    );
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes, path);
  }
  const partial = await fetch(base + fileUrl("# 纹理 + & %.x-unknown"), {
    headers: { ...headers, range: "bytes=1-3" },
  });
  assert.equal(partial.status, 206);
  assert.deepEqual(
    Buffer.from(await partial.arrayBuffer()),
    Buffer.from([255, 128, 42]),
  );
  t.diagnostic(samples.size + " files verified offline");
});
