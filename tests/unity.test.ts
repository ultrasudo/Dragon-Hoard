import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  symlink,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createSync, WriteEntry } from "tar";
import { Catalog } from "../src/catalog";
import { Library } from "../src/library";
import { createApp } from "../src/http";
import { transfer, type Transfer } from "../src/transfer";
import { assetArt, packArt } from "../src/artwork";
import { readPackage } from "../src/unity/package";
import { inspectUnity } from "../src/unity/review";
import { packageSource } from "../src/packageSource";

const folder = "a".repeat(32);
const prefab = "b".repeat(32);
const script = "c".repeat(32);
const assetPath = "Assets/Forest/Oak.prefab";
const file = "Forest.UnityPackage";
function member(guid: string, part: string, text: string | Uint8Array) {
  return new WriteEntry({ path: guid + "/" + part }, text);
}
function archive(...items: WriteEntry[]) {
  return Buffer.concat([...createSync({ gzip: true }, items)]);
}
function sample() {
  return archive(
    member(prefab, "asset", "oak"),
    member(folder, "pathname", "Assets/Forest"),
    member(script, "pathname", "Assets/Forest/Tree.cs"),
    member(folder, "asset.meta", "guid: " + folder + "\nfolderAsset: yes"),
    member(prefab, "asset.meta", "guid: " + prefab),
    member(script, "asset", "script contents"),
    member(prefab, "pathname", assetPath + "\n"),
    member(prefab, "preview.png", "invalid preview"),
  );
}
async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "dragon-unity-"));
  const root = join(tmp, "root");
  await mkdir(root);
  const original = join(root, file);
  await writeFile(original, sample());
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
    library.drive?.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  const url = "unity?" + new URLSearchParams({ id: library.id, path: file });
  const request = (path = url, init: RequestInit = {}) =>
    fetch(new URL(path, base), {
      ...init,
      headers: { authorization: "Bearer test", ...init.headers },
    });
  await catalog.scan(library);
  const extract = (options: unknown) =>
    request(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-hoard-library": library.id,
      },
      body: JSON.stringify(options),
    });
  return { tmp, root, library, catalog, original, url, request, extract };
}

test("Unity packages are indexed on demand, including folders, unordered GUIDs and optional artwork", async (t) => {
  const { url, request, catalog, library, root, tmp } = await fixture(t);
  const gallery = async () =>
    catalog.gallery(library, new URLSearchParams({ kind: "Unity packages" }));
  assert.equal((await gallery()).matched, 1);
  assert.equal((await gallery()).assets[0].unity, undefined);
  assert.equal(
    (await request(url, { headers: { authorization: "invalid" } })).status,
    401,
  );
  assert.equal((await request(url.replace(library.id, "other"))).status, 409);
  assert.equal((await request(url.replace(file, "Wrong.zip"))).status, 400);
  const res = await request();
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(
    data.items.map((item: { path: string }) => item.path),
    ["Assets/Forest", assetPath, "Assets/Forest/Tree.cs"],
  );
  assert.equal(data.items[0].folder, true);
  assert.deepEqual(data.items[1], {
    guid: prefab,
    path: assetPath,
    size: 3,
    folder: false,
    meta: true,
    preview: false,
  });
  assert.equal((await gallery()).assets[0].unity?.count, 2);
  assert.equal((await (await request()).json()).version, data.version);
  await rename(root, join(tmp, "disconnected"));
  await library.drive!.check();
  assert.deepEqual(await (await request()).json(), data);
});

test("broken packages, unsupported paths and links fail without affecting the library", async (t) => {
  const { original, request, catalog, library } = await fixture(t);
  const asset = () => member(prefab, "asset", "content");
  for (const data of [
    Buffer.from("invalid data"),
    sample().subarray(0, 90),
    sample().subarray(0, -4),
    archive(asset()),
    archive(asset(), member(prefab, "pathname", "Assets/../outside.txt")),
    archive(asset(), member(prefab, "pathname", "C:\\absolute.txt")),
    archive(
      asset(),
      member(prefab, "pathname", "Assets/abc.dragon-hoard.json"),
    ),
    archive(
      asset(),
      member(prefab, "pathname", "Assets/name"),
      member(script, "pathname", "Assets/NAME"),
    ),
    archive(
      asset(),
      member(prefab, "pathname", assetPath),
      new WriteEntry({
        path: "link",
        type: "SymbolicLink",
        linkpath: "outside",
      }),
    ),
  ]) {
    await writeFile(original, data);
    assert.equal((await request()).status, 400);
  }
  assert.equal(catalog.unity.summary(library.id, file), undefined);
  await writeFile(original, sample());
  assert.equal((await request()).status, 200);
});

test("inspection streams large assets and responds to cancellation", async (t) => {
  const { original } = await fixture(t);
  const large = Buffer.alloc(5 * 1024 * 1024);
  await writeFile(
    original,
    archive(
      new WriteEntry({ path: prefab + "/asset" }, large),
      member(prefab, "pathname", assetPath),
    ),
  );
  const { items } = await readPackage(original, new AbortController().signal);
  assert.equal(items[0].size, large.length);
  await assert.rejects(readPackage(original, AbortSignal.abort()), {
    name: "AbortError",
  });
});

test("selective and full extraction preserve Unity GUID sidecars without adding them as assets", async (t) => {
  const { request, extract, root, library, catalog, original } =
    await fixture(t);
  const before = await readFile(original);
  const { version } = await (await request()).json();
  const response = await extract({ version, name: "Trees", guids: [prefab] });
  assert.equal(
    response.status,
    201,
    response.ok ? undefined : await response.text(),
  );
  const { pack, count } = await response.json();
  assert.equal(count, 1);
  const oak = join(root, "Trees", assetPath);
  assert.equal(await readFile(oak, "utf8"), "oak");
  assert.equal(await readFile(oak + ".meta", "utf8"), "guid: " + prefab);
  assert.equal(
    await readFile(join(root, "Trees/Assets/Forest.meta"), "utf8"),
    "guid: " + folder + "\nfolderAsset: yes",
  );
  assert.deepEqual((await readdir(join(root, "Trees/Assets/Forest"))).sort(), [
    "Oak.prefab",
    "Oak.prefab.meta",
  ]);
  const gallery = await catalog.gallery(library, new URLSearchParams({ pack }));
  assert.deepEqual(
    gallery.assets.map((a) => a.path),
    ["Trees/" + assetPath],
  );
  assert.equal(gallery.packs[0].folder, "Trees");
  const full = await extract({ version, name: "All trees" });
  assert.equal(full.status, 201);
  assert.equal((await full.json()).count, 2);
  assert.equal(
    await readFile(join(root, "All trees/Assets/Forest/Tree.cs"), "utf8"),
    "script contents",
  );
  assert.deepEqual(await readFile(original), before);
});

test("only the current package and a new destination can be extracted", async (t) => {
  const { request, url, extract, root, tmp, library, original, catalog } =
    await fixture(t);
  const { version } = await (await request()).json();
  const options = { version, name: "Trees" };
  assert.equal(
    (await request(url, { method: "POST", body: "{}" })).status,
    409,
  );
  for (const name of [
    "../outside",
    ".hidden",
    "A/B",
    "C:\\folder",
    "CON",
    "x".repeat(101),
  ])
    assert.equal((await extract({ version, name })).status, 400);
  for (const guids of [
    [],
    [prefab, prefab],
    [folder],
    ["unknown"],
    ["../bad"],
    null,
  ])
    assert.equal((await extract({ ...options, guids })).status, 400);
  assert.equal((await extract({ ...options, name: file })).status, 409);
  await mkdir(join(root, "occupied"));
  assert.equal((await extract({ ...options, name: "occupied" })).status, 409);
  if (process.platform !== "win32") {
    await symlink(tmp, join(root, "alias"));
    assert.equal((await extract({ ...options, name: "alias" })).status, 409);
  }
  catalog.packs.change(library.id, [], {
    action: "save",
    folder: null,
    name: "INDEX",
    paths: [],
  });
  assert.equal((await extract({ ...options, name: "index" })).status, 409);
  assert.equal((await extract({ ...options, version: "old" })).status, 409);
  await writeFile(original, "replacement");
  assert.equal((await extract(options)).status, 409);
  assert.ok(!(await readdir(root)).includes("Trees"));
  await rename(root, join(tmp, "disconnected"));
  assert.equal((await extract(options)).status, 503);
});

test("incompatible output paths leave no partial files or packs", async (t) => {
  const { request, extract, original, root, library, catalog } =
    await fixture(t);
  await writeFile(
    original,
    archive(
      member(prefab, "pathname", "Assets/Conflict"),
      member(prefab, "asset", "one"),
      member(script, "pathname", "Assets/Conflict/test.cs"),
      member(script, "asset", "two"),
    ),
  );
  const { version } = await (await request()).json();
  const response = await extract({ version, name: "Conflict" });
  assert.equal(response.status, 409, await response.text());
  assert.deepEqual(await readdir(root), [file]);
  assert.deepEqual(catalog.packs.index(library.id).packs, []);
});

test("embedded artwork is removable, scoped to the library and respects existing previews", async (t) => {
  const { catalog, library, request } = await fixture(t);
  const pack = catalog.packs.change(library.id, [], {
    action: "save",
    name: "Sample",
    folder: null,
    paths: [],
  })!;
  const first = "Sample/Assets/Oak.prefab";
  const second = "Sample/Assets/Leaf.mat";
  const existing = catalog.previews.add(
    library.id,
    { path: second },
    { thumb: Buffer.from("thumb"), image: Buffer.from("custom") },
  );
  const data = Buffer.from("embedded preview bytes");
  catalog.previews.addEmbedded(
    library.id,
    pack,
    new Map([
      [first, data],
      [second, data],
    ]),
  );
  assert.deepEqual(catalog.previews.ids(library.id, { path: second }), [
    existing,
  ]);
  for (const target of [{ pack }, { path: first }]) {
    const [image] = catalog.previews.ids(library.id, target);
    for (const suffix of ["", "&thumb"]) {
      const response = await request("previews?image=" + image + suffix);
      assert.equal(response.headers.get("content-type"), "image/png");
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), data);
    }
    assert.equal(catalog.previews.read("different", image, false), undefined);
    catalog.previews.change(library.id, target, image, "remove");
    assert.deepEqual(catalog.previews.ids(library.id, target), []);
  }
});

test("offline copies retain file GUIDs and share folder metadata until the last asset is released", async (t) => {
  const { request, extract, catalog, library, root } = await fixture(t);
  const { version } = await (await request()).json();
  const { pack } = await (await extract({ version, name: "Trees" })).json();
  await writeFile(join(root, "standalone.meta"), "keep visible");
  const copies = library.drive!.copies;
  const oak = "Trees/" + assetPath;
  const tree = "Trees/Assets/Forest/Tree.cs";
  const forest = "Trees/Assets/Forest.meta";
  const copy = (action: Transfer) =>
    transfer(catalog, library, action, new AbortController().signal, () => {});
  const { entries } = await catalog.scan(library);
  assert.ok(entries.some((item) => item.path === "standalone.meta"));
  await copy({ kind: "asset", path: oak });
  assert.deepEqual(copies.paths(), new Set([oak, oak + ".meta", forest]));
  assert.equal(
    await readFile(join(copies.root, oak + ".meta"), "utf8"),
    "guid: " + prefab,
  );
  await copy({ kind: "pack", pack });
  assert.deepEqual(copies.paths(), new Set([oak, oak + ".meta", tree, forest]));
  await copy({ kind: "free", path: oak });
  assert.deepEqual(copies.paths(), new Set([tree, forest]));
  await copy({ kind: "free", path: tree });
  assert.equal(copies.paths().size, 0);
  assert.equal(
    await readFile(join(root, oak + ".meta"), "utf8"),
    "guid: " + prefab,
  );
});

test("extraction streams binary and empty files whose pathnames come after their data", async (t) => {
  const { request, extract, original, root } = await fixture(t);
  const binary = Buffer.alloc(3 * 1024 * 1024 + 51);
  for (let i = 0; i < binary.length; i += 53) binary[i] = i % 256;
  await writeFile(
    original,
    archive(
      new WriteEntry({ path: prefab + "/asset" }, binary),
      member(script, "asset", ""),
      member(script, "pathname", "Assets/empty.txt"),
      member(prefab, "pathname", "Assets/Möwe.fbx"),
    ),
  );
  const { version } = await (await request()).json();
  const response = await extract({ version, name: "Models" });
  assert.equal(response.status, 201, await response.text());
  assert.deepEqual(
    await readFile(join(root, "Models/Assets/Möwe.fbx")),
    binary,
  );
  assert.equal(
    (await readFile(join(root, "Models/Assets/empty.txt"))).length,
    0,
  );
});

// Existing search texture from three.js SMAANode, used as a tiny PNG fixture.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEIAAAAhCAAAAABIXyLAAAAAOElEQVRIx2NgGAWjYBSMglEwEICREYRgFBZBqDCSLA2MGPUIVQETE9iNUAqLR5gIeoQKRgwXjwAAGn4AtaFeYLEAAAAASUVORK5CYII=",
  "base64",
);

function review(data: Buffer, signal = new AbortController().signal) {
  const selected = new File([Uint8Array.from(data)], file);
  return inspectUnity(packageSource(selected, "", signal), signal);
}

test("Unity preflight streams package contents, finds out-of-order artwork and attaches the original license", async () => {
  const text = "MIT License\n\nDemo author";
  const { items, previews, cover, suggested } = await review(
    archive(
      member(prefab, "asset", "prefab"),
      member(prefab, "preview.png", png),
      member(prefab, "pathname", assetPath),
      member(script, "asset", text),
      member(script, "pathname", "Assets/Forest/LICENSE.txt"),
      member(folder, "asset", png),
      member(folder, "pathname", "Assets/Forest/Cover.png"),
    ),
  );
  assert.equal(items.length, 3);
  assert.equal(previews.size, 1);
  assert.deepEqual(Buffer.from(await cover!.arrayBuffer()), png);
  assert.equal(suggested?.file?.name, "LICENSE.txt");
  assert.equal(suggested.label, "MIT License");
  assert.equal(await suggested.file.text(), text);
});

test("Unity preflight supports loose licenses and manifest terms, leaving ambiguities and bundled plugins to the user", async () => {
  const base = () => [
    member(prefab, "pathname", assetPath),
    member(prefab, "asset", "prefab"),
  ];
  const plugin = () => [
    member(script, "pathname", "Assets/ThirdParty/Package/License.md"),
    member(script, "asset", "MIT License"),
  ];
  const loose = await review(
    archive(
      ...base(),
      ...plugin(),
      new WriteEntry({ path: "./EULA.pdf" }, "terms"),
    ),
  );
  assert.equal(loose.suggested?.file?.name, "EULA.pdf");
  assert.equal(loose.suggested.label, "See EULA.pdf");
  const ambiguous = await review(
    archive(
      ...base(),
      new WriteEntry({ path: "LICENSE" }, "one"),
      new WriteEntry({ path: "LICENCE.txt" }, "two"),
    ),
  );
  assert.equal(ambiguous.suggested, undefined);
  assert.equal(ambiguous.licenses.length, 2);
  assert.equal(
    (await review(archive(...base(), ...plugin()))).suggested,
    undefined,
  );
  const info = await review(
    archive(
      ...base(),
      new WriteEntry(
        { path: "package.json" },
        JSON.stringify({ license: "CC0-1.0" }),
      ),
    ),
  );
  assert.deepEqual(info.suggested, { path: "package.json", label: "CC0-1.0" });
});

test("local Unity inspection rejects broken, unsafe, duplicate and cancelled inputs", async () => {
  await assert.rejects(review(Buffer.from("not tar")));
  await assert.rejects(
    review(
      archive(
        member(prefab, "asset", "unsafe"),
        member(prefab, "pathname", "../LICENSE.txt"),
      ),
    ),
  );
  await assert.rejects(
    review(
      archive(member(prefab, "asset", "one"), member(prefab, "asset", "two")),
    ),
  );
  await assert.rejects(review(sample(), AbortSignal.abort()));
});

test("package artwork wins over asset previews, stays available offline and follows selective extraction", async (t) => {
  const { original, request, extract, library, catalog, root, tmp } =
    await fixture(t);
  await writeFile(
    original,
    archive(
      member(prefab, "asset", "oak"),
      member(prefab, "pathname", assetPath),
      member(prefab, "preview.png", png),
      member(script, "asset", "script contents"),
      member(script, "pathname", "Assets/Forest/Tree.cs"),
      new WriteEntry({ path: "./.icon.png" }, png),
    ),
  );
  const { version, items } = await (await request()).json();
  assert.equal(items.length, 2);
  const {
    assets: [entry],
  } = await catalog.gallery(library, new URLSearchParams());
  assert.equal(entry.unity?.count, 2);
  const src = assetArt(entry)!;
  assert.match(src, /^\/api\/unity\?/);
  const cover = await request(src);
  assert.equal(cover.headers.get("content-type"), "image/webp");
  const bytes = Buffer.from(await cover.arrayBuffer());
  assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
  assert.equal(
    assetArt({ ...entry, cover: "Forest.preview.png" }),
    "/api/thumbnail?path=Forest.preview.png",
  );
  assert.equal(
    assetArt({ ...entry, previews: ["custom"] }),
    "/api/previews?image=custom&thumb",
  );
  const { pack, count } = await (
    await extract({ version, name: "Tools", guids: [script] })
  ).json();
  assert.equal(count, 1);
  assert.deepEqual(await readdir(join(root, "Tools")), ["Assets"]);
  const gallery = await catalog.gallery(library, new URLSearchParams({ pack }));
  assert.deepEqual(gallery.assets[0].previews, []);
  const packSrc = packArt(gallery.packs[0])!;
  assert.deepEqual(
    Buffer.from(await (await request(packSrc)).arrayBuffer()),
    bytes,
  );
  await rename(root, join(tmp, "disconnected"));
  await library.drive!.check();
  assert.deepEqual(
    Buffer.from(await (await request(src)).arrayBuffer()),
    bytes,
  );
  assert.deepEqual(
    Buffer.from(await (await request(packSrc)).arrayBuffer()),
    bytes,
  );
});

test("a named project cover works even when its image precedes the pathname and has no Unity preview", async (t) => {
  const { request, original, catalog, library, extract, root } =
    await fixture(t);
  await writeFile(
    original,
    archive(
      member(prefab, "asset", "oak"),
      member(prefab, "pathname", assetPath),
      member(script, "asset", png),
      member(script, "pathname", "Assets/Forest/Package-Cover.PNG"),
      new WriteEntry({ path: "thumbnail.png" }, "not an image"),
    ),
  );
  const { version } = await (await request()).json();
  assert.ok(catalog.unity.summary(library.id, file)?.cover);
  const { pack } = await (
    await extract({ version, name: "Trees", guids: [prefab] })
  ).json();
  assert.equal(catalog.previews.ids(library.id, { pack }).length, 1);
  assert.deepEqual(await readdir(join(root, "Trees/Assets/Forest")), [
    "Oak.prefab",
  ]);
});

test("broken or unrelated package art falls back to the selected asset preview", async (t) => {
  const { request, original, catalog, library, extract } = await fixture(t);
  await writeFile(
    original,
    archive(
      member(prefab, "asset", "oak"),
      member(prefab, "pathname", assetPath),
      member(prefab, "preview.png", png),
      new WriteEntry({ path: "cover.png" }, png.subarray(0, 24)),
      new WriteEntry({ path: "other/cover.png" }, png),
    ),
  );
  const { version } = await (await request()).json();
  assert.equal(catalog.unity.summary(library.id, file)?.cover, prefab);
  const { pack } = await (await extract({ version, name: "Trees" })).json();
  const [id] = catalog.previews.ids(library.id, { pack });
  assert.deepEqual(
    Buffer.from(catalog.previews.read(library.id, id, true)!),
    png,
  );
});

test("a shared Unity folder preview is scoped to packages that use that folder", async (t) => {
  const { original, request, catalog, library } = await fixture(t);
  for (const common of [true, false]) {
    await writeFile(
      original,
      archive(
        member(folder, "pathname", "Assets/Forest"),
        member(folder, "preview.png", png),
        member(prefab, "asset", "oak"),
        member(prefab, "pathname", assetPath),
        member(script, "asset", "code"),
        member(
          script,
          "pathname",
          common ? "Assets/Forest/Tree.cs" : "Assets/Other/Tree.cs",
        ),
      ),
    );
    assert.equal((await request()).status, 200);
    assert.equal(!!catalog.unity.summary(library.id, file)?.cover, common);
  }
});
