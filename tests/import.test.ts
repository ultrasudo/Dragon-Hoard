import { planReimport } from "../src/materialReimport";
import { groupUpload, materialGroups } from "../src/substanceImport";
import { selectProject } from "../src/unrealImport";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { InboxFile } from "../src/inboxFiles";
import { importBody, manifestHeader, selectVersion } from "../src/assetFiles";
import {
  assetArt,
  previewUrl,
  isVideoPreview,
  thumbnailUrl,
} from "../src/artwork";
import {
  materialQuality,
  planVariants,
  variantFor,
  suggestVariant,
  type ModelUpload,
} from "../src/modelFiles";
import { Catalog } from "../src/catalog";
import { imageSize } from "image-size";
import { preparePreview } from "../src/thumbnails";
import { createApp } from "../src/http";
import { Library } from "../src/library";
import { shareRender, shareView } from "../src/sharedPreviews";
import { transfer } from "../src/transfer";

const credits = {
  creator: "Studio A",
  source: "https://example.org",
  license: "CC BY 4.0",
};
const primary = new File(["primary model"], "Tree.fbx");
const alternate = new File(["second format"], "Oak.obj");
const terms = new File(["the original terms"], "Terms.txt");
// Existing SMAA search texture from three.js.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEIAAAAhCAAAAABIXyLAAAAAOElEQVRIx2NgGAWjYBSMglEwEICREYRgFBZBqDCSLA2MGPUIVQETE9iNUAqLR5gIeoQKRgwXjwAAGn4AtaFeYLEAAAAASUVORK5CYII=",
  "base64",
);
const image = new File([png], "Hero.PNG");
const video = new File(["0000ftypisom0000"], "Spin.mp4");

async function setup(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "dragon-import-"));
  const root = join(tmp, "Library");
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
  const send = (
    { body, size }: { body: Blob; size: number },
    name = primary.name,
    id = library.id,
  ) =>
    fetch(base + "/api/import?" + new URLSearchParams({ name }), {
      method: "POST",
      headers: {
        authorization: "Bearer test",
        "x-hoard-library": id,
        [manifestHeader]: String(size),
        "content-type": "application/octet-stream",
      },
      body,
    });
  const get = (url: string) =>
    fetch(base + url, { headers: { authorization: "Bearer test" } });
  const gallery = (search = "") =>
    catalog.gallery(library, new URLSearchParams(search));
  await gallery();
  return { base, catalog, library, root, tmp, send, get, gallery };
}

test("tutorial lessons and nested resources stay on one searchable card through transfer, edit and rescan", async (t) => {
  const { send, gallery, get, library, catalog, root, base } = await setup(t);
  const intro = new File(["lesson one"], "Sculpt.mp4");
  const second = new File(["lesson two"], "02 - Detail.webm");
  const learning = {
    lessons: [{ file: second, path: second.name }],
    resources: [
      { file: primary, path: "Exercises/Tree.fbx" },
      { file: alternate, path: "Exercises/Oak.obj" },
    ],
  };
  const bundle = importBody(
    credits,
    intro,
    [],
    [image],
    terms,
    undefined,
    [],
    learning,
  );
  const result = await send(bundle, intro.name);
  assert.equal(result.status, 201, result.ok ? "" : await result.text());
  const { path } = await result.json();
  const page = await gallery("kind=Tutorials&q=oak.obj");
  assert.equal(page.total, 1);
  assert.equal(page.matched, 1);
  const [course] = page.assets;
  const { lessons, resources } = course.files!.learning!;
  assert.deepEqual(lessons, ["Sculpt/Lessons/02 - Detail.webm"]);
  assert.equal(
    await (
      await get("/api/file?" + new URLSearchParams({ path: lessons[0] }))
    ).text(),
    await second.text(),
  );
  assert.equal(resources[0], "Sculpt/Resources/Exercises/Tree.fbx");
  assert.equal((await gallery("kind=Tutorials&q=detail")).matched, 1);
  const zip = await get(
    "/api/resources?" +
      new URLSearchParams({ asset: path, library: library.id }),
  );
  assert.equal(zip.headers.get("content-type"), "application/zip");
  const bytes = Buffer.from(await zip.arrayBuffer());
  assert.ok(
    bytes.includes("Exercises/Tree.fbx") && bytes.includes("Exercises/Oak.obj"),
  );
  assert.ok(!bytes.includes("lesson one") && !bytes.includes("lesson two"));
  assert.equal(
    (await get("/api/resources?asset=" + encodeURIComponent(path))).status,
    404,
  );
  await transfer(
    catalog,
    library,
    { kind: "asset", path },
    new AbortController().signal,
    () => {},
  );
  for (const key of [path, ...lessons, ...resources])
    assert.ok(library.drive!.copies.paths().has(key));
  const { load, save } = fileEditor(base, library, path);
  const { version, files, items } = await load();
  assert.deepEqual(files.learning.resources, [
    "Exercises/Tree.fbx",
    "Exercises/Oak.obj",
  ]);
  files.learning.resources.pop();
  const edit = await save({
    version,
    files,
    sources: items.slice(0, -1).map((item: { path: string }) => item.path),
  });
  assert.equal(edit.status, 200, edit.ok ? "" : await edit.text());
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const restored = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams("kind=Tutorials"),
  );
  assert.equal(restored.total, 1);
  assert.deepEqual(restored.assets[0].files?.learning, {
    lessons,
    resources: [resources[0]],
  });
  assert.equal(restored.assets[0].previews.length, 1);
});

test("books keep editions and resources together while ordinary videos stay separate", async (t) => {
  const { send, gallery, get } = await setup(t);
  const pdf = new File(["pdf bytes"], "Anatomy.pdf");
  const epub = new File(["epub bytes"], "Anatomy.epub");
  const learning = {
    lessons: [],
    resources: [{ path: "References/Model.fbx", file: primary }],
  };
  const res = await send(
    importBody(credits, pdf, [epub], [image], terms, undefined, [], learning),
    pdf.name,
  );
  assert.equal(res.status, 201, res.ok ? "" : await res.text());
  assert.equal(
    (await send(importBody(credits, video, [], []), video.name)).status,
    201,
  );
  const books = await gallery("kind=Books&q=references");
  assert.equal(books.total, 2);
  assert.equal(books.matched, 1);
  assert.deepEqual(books.assets[0].files?.formats, [
    "Anatomy/Formats/Anatomy.epub",
  ]);
  assert.equal((await gallery("kind=Video")).matched, 1);
  assert.equal((await gallery("kind=Tutorials")).matched, 0);
  assert.equal(
    await (
      await get(
        "/api/file?path=Anatomy/Resources/References/Model.fbx&download",
      )
    ).text(),
    await primary.text(),
  );
});

test("lessons and resources reject traversal, invalid types and file or folder collisions", async (t) => {
  const { send, root } = await setup(t);
  const attempt = async (
    name: string,
    resources: string[],
    lessons: string[] = [],
  ) => {
    const items = (paths: string[]) =>
      paths.map((path) => ({ path, file: primary }));
    const bundle = importBody(
      credits,
      new File(["main"], name),
      [],
      [],
      undefined,
      undefined,
      [],
      { lessons: items(lessons), resources: items(resources) },
    );
    assert.equal((await send(bundle, name)).status, 400);
  };
  for (const list of [
    ["../bad"],
    ["/abs.txt"],
    ["foo\\bar.txt"],
    ["data", "Data/file"],
    ["x.txt", "X.txt"],
    ["a.dragon-hoard.json"],
  ])
    await attempt("lesson.mp4", list);
  await attempt("lesson.mp4", [], ["draft.exe"]);
  await attempt("book.epub", [], ["lesson.mp4"]);
  await attempt("tree.obj", ["file.txt"]);
  assert.deepEqual(await readdir(root), []);
});

test("one import groups formats, preserves license and links images and clips across catalogs", async (t) => {
  const { catalog, library, root, tmp, send, get, gallery } = await setup(t);
  const data = importBody(credits, primary, [alternate], [video, image], terms);
  const res = await send(data, "Chêne.fbx");
  assert.equal(res.status, 201, res.ok ? "" : await res.text());
  const { path } = await res.json();
  assert.equal(path, "Chêne/Chêne.fbx");
  const { assets, total } = await gallery("q=Oak.obj");
  assert.equal(total, 1);
  const asset = assets[0];
  assert.equal(asset.path, path);
  assert.equal(asset.details.license, credits.license);
  assert.equal(asset.details.storage, "synced");
  assert.deepEqual(asset.files?.formats, ["Chêne/Formats/Oak.obj"]);
  assert.equal(asset.files?.licenseFile, "Chêne/License/Terms.txt");
  assert.equal((await gallery("q=cc+by")).matched, 1);
  assert.equal((await gallery("q=studio")).matched, 1);
  for (const [key, expected] of [
    [path, primary],
    [asset.files!.formats[0], alternate],
    [asset.files!.licenseFile!, terms],
  ] as const) {
    const file = await get(
      "/api/file?" + new URLSearchParams({ path: key }) + "&download",
    );
    assert.equal(file.status, 200);
    assert.equal(await file.text(), await expected.text());
  }
  const [clip, cover] = asset.previews;
  assert.equal(asset.previews.length, 2);
  assert.ok(isVideoPreview(clip));
  assert.equal(await (await get(previewUrl(clip))).text(), await video.text());
  assert.deepEqual(
    Buffer.from(await (await get(previewUrl(cover))).arrayBuffer()),
    png,
  );
  assert.equal(
    (await get(previewUrl(cover, true))).headers.get("content-type"),
    "image/webp",
  );
  await catalog.metadata.save(library, path, {
    ...asset.details,
    license: "Custom terms",
    id: library.id,
  });
  await catalog.change(library, path, {
    id: library.id,
    action: "add",
    tag: "Trees",
  });
  const json = JSON.parse(
    await readFile(join(root, path + ".dragon-hoard.json"), "utf8"),
  );
  assert.deepEqual(json.files, {
    formats: [alternate.name],
    licenseFile: terms.name,
    previews: [video.name, image.name],
  });
  assert.equal(json.license, "Custom terms");
  catalog.previews.change(library.id, { path }, clip, "remove");
  assert.deepEqual((await gallery("refresh=1")).assets[0].previews, [cover]);
  const moved = join(tmp, "Another library");
  await cp(join(root, "Chêne"), moved, { recursive: true });
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const next = await fresh.gallery(
    await Library.open(moved),
    new URLSearchParams(),
  );
  assert.equal(next.total, 1);
  assert.deepEqual(next.assets[0].tags, ["trees"]);
  assert.equal(next.assets[0].details.license, "Custom terms");
  assert.equal(next.assets[0].previews.length, 2);
  assert.deepEqual(next.assets[0].files?.formats, ["Formats/Oak.obj"]);
});

test("reuse a specific attached license without uploading it or depending on its source", async (t) => {
  const { catalog, library, root, tmp, send, gallery } = await setup(t);
  const otherTerms = new File(["different agreement"], terms.name);
  assert.equal(
    (await send(importBody(credits, primary, [], [], terms))).status,
    201,
  );
  assert.equal(
    (
      await send(
        importBody(
          { ...credits, license: "Custom terms" },
          primary,
          [],
          [],
          otherTerms,
        ),
        "Oak.fbx",
      )
    ).status,
    201,
  );
  assert.equal(
    (await send(importBody(credits, primary, [], []), "Fir.fbx")).status,
    201,
  );

  const choices = await gallery("view=licenses&q=terms.txt");
  assert.equal(choices.total, 2);
  assert.equal(choices.matched, 2);
  const [tree] = (await gallery("view=licenses&q=cc+by")).assets;
  assert.equal(tree.path, "Tree/Tree.fbx");
  assert.equal(tree.files?.licenseFile, "Tree/License/Terms.txt");
  const selected = {
    asset: tree.path,
    name: terms.name,
    license: tree.details.license,
  };
  const bundle = importBody(credits, primary, [alternate], [], selected);
  assert.equal(bundle.body.size - bundle.size, primary.size + alternate.size);
  const response = await send(bundle, "Pine.fbx");
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const { path } = await response.json();

  await rename(join(root, "Tree"), join(tmp, "removed"));
  const [pine] = (await gallery("refresh=1&view=licenses&q=pine")).assets;
  assert.equal(pine.path, path);
  assert.equal(pine.files?.licenseFile, "Pine/License/Terms.txt");
  assert.equal(
    await readFile(join(root, pine.files.licenseFile), "utf8"),
    await terms.text(),
  );
  const sidecar = JSON.parse(
    await readFile(join(root, path + ".dragon-hoard.json"), "utf8"),
  );
  assert.equal(sidecar.files.licenseFile, terms.name);
  assert.ok(!("licenseFrom" in sidecar));
  assert.equal(
    await transfer(
      catalog,
      library,
      { kind: "asset", path },
      new AbortController().signal,
      () => {},
    ),
    3,
  );
  assert.equal(
    await readFile(
      join(library.drive!.copies.root, pine.files.licenseFile),
      "utf8",
    ),
    await terms.text(),
  );
});

test("identical license uploads share storage across names, different contents stay separate", async (t) => {
  const { root, send } = await setup(t);
  const files = [
    ["Tree", terms],
    ["Pine", new File([terms], "Agreement.txt")],
    ["Oak", new File(["x".repeat(terms.size)], terms.name)],
    [
      "Birch",
      { asset: "Tree/Tree.fbx", name: terms.name, license: credits.license },
    ],
  ] as const;
  const ids = [];
  for (const [name, file] of files) {
    const res = await send(
      importBody(credits, primary, [], [], file),
      name + ".fbx",
    );
    assert.equal(res.status, 201, res.ok ? "" : await res.text());
    ids.push((await lstat(join(root, name, "License", file.name))).ino);
  }
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[0], ids[2]);
  assert.equal(ids[0], ids[3]);
});

test("license reuse rejects arbitrary files, stale selections and a changed library without publishing", async (t) => {
  const { root, tmp, send, gallery } = await setup(t);
  assert.equal(
    (await send(importBody(credits, primary, [], [], terms))).status,
    201,
  );
  const reuse = (asset = "Tree/Tree.fbx", name = terms.name) =>
    importBody(credits, primary, [], [], {
      asset,
      name,
      license: credits.license,
    });
  assert.equal((await send(reuse(), "Pine.fbx", "other")).status, 409);
  assert.equal(
    (await send(reuse("Tree/License/Terms.txt"), "Pine.fbx")).status,
    409,
  );
  assert.equal(
    (await send(reuse(undefined, "Other.txt"), "Pine.fbx")).status,
    409,
  );
  assert.equal(
    (await send(reuse(undefined, "../Terms.txt"), "Pine.fbx")).status,
    400,
  );
  await rename(join(root, "Tree/License/Terms.txt"), join(tmp, "missing"));
  assert.equal((await send(reuse(), "Pine.fbx")).status, 409);
  assert.deepEqual(await readdir(root), ["Tree"]);
  assert.equal((await gallery("refresh=1&view=licenses")).total, 0);
});

test("the NAS download inbox groups finished files with no local transfer and preserves failed imports", async (t) => {
  const { base, gallery, library, send, root, tmp } = await setup(t);
  const list = (id = library.id) =>
    fetch(base + "/api/inbox", {
      method: "POST",
      headers: { authorization: "Bearer test", "X-Hoard-Library": id },
    });
  assert.equal((await list("old")).status, 409);
  const { folder } = await (await list()).json();
  assert.equal(folder, join(root, ".dragon-hoard-downloads"));
  const names = [
    "Onion_high.glb",
    "Onion_gltf_mid.zip",
    "Onion_exr_raw.zip",
    "old.obj",
    "updated.fbx",
    "other.txt",
    "Loop.wav",
    "Pack.unitypackage",
    "clip.custom",
    "LICENSE",
    "empty",
    "Onion_albedo_4K.png",
  ];
  for (const name of [
    ...names,
    "partial.glb.crdownload",
    "busy.zip",
    "busy.zip.part",
    "download.aria2",
    "temporary.tmp",
    "Dragon-Hoard-check-01234567-1234-1234-1234-0123456789ab.txt",
  ])
    await writeFile(join(folder, name), name === "empty" ? "" : name);
  await writeFile(join(folder, "Onion_albedo_4K.png"), png);
  await symlink(join(folder, names[0]), join(folder, "outside.obj"));
  const initial = await (await list()).json();
  assert.equal(initial.pending, names.length);
  assert.deepEqual(initial.files, []);
  assert.equal((await gallery("refresh=1")).total, 0);
  await delay(1550);
  const { files }: { files: InboxFile[] } = await (await list()).json();
  assert.deepEqual(files.map((f) => f.name).sort(), [...names].sort());
  assert.deepEqual(
    files.find((f) => f.name === "Onion_albedo_4K.png")?.dimensions,
    {
      width: 66,
      height: 33,
    },
  );
  const [main, other, texture, , changed] = names.map((name) =>
    files.find((f) => f.name === name)!,
  );
  await writeFile(join(folder, changed.name), "replaced content");
  const fail = await send(importBody(credits, changed, [], []), changed.name);
  assert.equal(fail.status, 409);
  assert.equal(
    (
      await send(
        importBody(credits, { ...main, inboxToken: "../other.obj" }, [], []),
        main.name,
      )
    ).status,
    409,
  );
  const make = (previews: File[]) =>
    importBody(credits, main, [other], previews, terms, {
      variants: [suggestVariant(main.name), suggestVariant(other.name)],
      materials: [{ file: texture, path: texture.name, quality: "Raw" }],
    });
  const invalid = await send(
    make([new File(["broken"], "bad.png")]),
    main.name,
  );
  assert.equal(invalid.status, 400);
  assert.equal(await readFile(join(folder, main.name), "utf8"), main.name);
  const data = make([]);
  assert.equal(data.body.size - data.size, terms.size);
  const res = await send(data, main.name);
  assert.equal(res.status, 201, res.ok ? "" : await res.text());
  const assets = await gallery("refresh=1");
  assert.equal(assets.total, 1);
  const [asset] = assets.assets;
  assert.equal(asset.details.source, credits.source);
  assert.equal(await readFile(join(root, asset.path), "utf8"), main.name);
  assert.equal(
    await readFile(join(root, asset.files!.formats[0]), "utf8"),
    other.name,
  );
  assert.equal(
    await readFile(join(root, asset.files!.model!.materials[0].path), "utf8"),
    texture.name,
  );
  assert.equal(library.drive!.copies.paths().size, 0);
  const stored = await readFile(
    join(root, asset.path + ".dragon-hoard.json"),
    "utf8",
  );
  assert.ok(
    !stored.includes("inboxToken") && !stored.includes(main.inboxToken),
  );
  const remaining = await readdir(folder);
  for (const name of [main.name, other.name, texture.name])
    assert.ok(!remaining.includes(name));
  for (const name of [
    "old.obj",
    "updated.fbx",
    "other.txt",
    "busy.zip",
    "partial.glb.crdownload",
  ])
    assert.ok(remaining.includes(name));
  await rename(folder, join(tmp, "elsewhere"));
  await symlink(join(tmp, "elsewhere"), folder, "dir");
  assert.equal((await list()).status, 403);
});

test("shared HDRI resolutions use one linked card and download without the model", async (t) => {
  const { base, catalog, library, root, send, get, gallery } = await setup(t);
  const sky = (width: number) => {
    const path = "Forest_" + width / 1024 + "K.exr";
    return {
      path,
      quality: "Shared" as const,
      hdri: { width, height: width / 2 },
      file: new File(["sky " + width], path),
    };
  };
  const model: ModelUpload = {
    variants: [suggestVariant(primary.name)],
    materials: [
      sky(1024),
      sky(4096),
      { quality: "2K", path: "Bark.png", file: new File([png], "Bark.png") },
      {
        quality: "Shared",
        path: "Normal.exr",
        file: new File(["normal"], "Normal.exr"),
      },
    ],
  };
  const response = await send(
    importBody(credits, primary, [], [], undefined, model),
  );
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const { path } = await response.json();
  const data = await gallery("refresh=1&kind=HDRIs");
  assert.equal(data.total, 2);
  assert.equal(data.matched, 1);
  const [hdri] = data.assets;
  assert.equal(hdri.hdri?.owner, path);
  assert.equal(hdri.path, "Tree/Materials/Shared/Forest_1K.exr");
  const other = "Tree/Materials/Shared/Forest_4K.exr";
  assert.deepEqual(hdri.files?.formats, [other]);
  assert.equal(hdri.hdri?.resolutions[other], "4096 × 2048");
  assert.equal(
    await (
      await get(
        "/api/file?" + new URLSearchParams({ path: other }) + "&download",
      )
    ).text(),
    "sky 4096",
  );
  const zip = await get(
    "/api/model?" +
      new URLSearchParams({
        library: library.id,
        asset: path,
        variant: path,
        quality: "2K",
      }),
  );
  const bytes = Buffer.from(await zip.arrayBuffer());
  assert.ok(bytes.includes("sky 4096") && bytes.includes("sky 1024"));
  const inventory = (asset: string) =>
    fetch(base + "/api/asset-files?" + new URLSearchParams({ path: asset }), {
      headers: { authorization: "Bearer test", "x-hoard-library": library.id },
    });
  assert.equal((await inventory(path)).status, 200);
  assert.equal((await inventory(hdri.path)).status, 409);
  await transfer(
    catalog,
    library,
    { kind: "variant", path: hdri.path, variant: other },
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(library.drive!.copies.paths(), new Set([other]));
  // An HDRI view stored alongside the original must follow its virtual card
  // when another computer builds the library from scratch.
  const saved =
    hdri.path + ".dragon-hoard-view-00000000-0000-0000-0000-000000000001.webp";
  const { image: view } = await preparePreview(
    png,
    new AbortController().signal,
  );
  await writeFile(join(root, saved), view);
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const reload = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams("kind=HDRIs"),
  );
  assert.equal(reload.assets[0].hdri?.owner, path);
  assert.equal(reload.assets[0].previews.length, 1);
  assert.equal(
    fresh.previews.imageSource(library.id, reload.assets[0].previews[0]),
    saved,
  );
  await rename(join(root, other), join(root, "old.exr"));
  const after = await gallery("refresh=1&kind=HDRIs");
  assert.deepEqual(after.assets[0].files?.formats, []);
});

test("a linked HDRI can attach and reuse a license for all its resolutions independently of the model", async (t) => {
  const { base, catalog, library, root, send, gallery } = await setup(t);
  const model: ModelUpload = {
    variants: [suggestVariant(primary.name)],
    materials: ["Sky_1K.exr", "Sky_4K.exr"].map((path) => ({
      quality: "Shared",
      path,
      hdri: true,
      file: new File(["sky"], path),
    })),
  };
  const { path } = await (
    await send(importBody(credits, primary, [], [], terms, model))
  ).json();
  const [card] = (await gallery("kind=HDRIs")).assets;
  assert.equal(card.details.license, credits.license);
  assert.equal(card.files?.licenseFile, "Tree/License/Terms.txt");
  assert.equal(card.hdri?.inheritedLicense, true);
  assert.equal((await gallery("view=licenses")).total, 1);
  const parentDetails = catalog.metadata.get(library.id, path);
  await catalog.metadata.save(library, path, {
    ...parentDetails,
    id: library.id,
    license: "Updated parent terms",
  });
  const [inherited] = (await gallery("kind=HDRIs&q=updated+parent")).assets;
  assert.equal(inherited.details.license, "Updated parent terms");
  const { save } = fileEditor(base, library, card.path);
  const file = new File(["environment terms"], "Sky.txt");
  const data = {
    ...credits,
    license: "Sky agreement",
    name: file.name,
    revision: card.details.revision,
  };
  const upload = await save(data, [file], "license");
  assert.equal(upload.status, 200, upload.ok ? "" : await upload.text());
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const [restored] = (
    await fresh.gallery(
      await Library.open(root),
      new URLSearchParams("kind=HDRIs"),
    )
  ).assets;
  assert.equal(restored.details.license, data.license);
  assert.equal(
    restored.files?.licenseFile,
    "Tree/Materials/Shared/License/Sky.txt",
  );
  assert.deepEqual(restored.files?.formats, card.files?.formats);
  const reuse = await save(
    {
      ...data,
      name: terms.name,
      licenseFrom: path,
      revision: (await upload.json()).revision,
    },
    [],
    "license",
  );
  assert.equal(reuse.status, 200, reuse.ok ? "" : await reuse.text());
  const [updated] = (await gallery("kind=HDRIs")).assets;
  assert.equal(
    updated.files?.licenseFile,
    "Tree/Materials/Shared/License/Terms.txt",
  );
  const [parent] = (await gallery("q=Tree.fbx&kind=3D+models")).assets;
  assert.equal(parent.details.license, "Updated parent terms");
  assert.ok(!updated.hdri?.inheritedLicense);
  assert.equal(parent.files?.licenseFile, "Tree/License/Terms.txt");
  assert.equal(parent.files?.model?.materials.length, 2);
  const variant = updated.files!.formats[0];
  await transfer(
    catalog,
    library,
    { kind: "variant", path: card.path, variant },
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(
    library.drive!.copies.paths(),
    new Set([variant, updated.files!.licenseFile!]),
  );
});

test("linking and replacing an existing HDRI reads its current pixel dimensions", async (t) => {
  const { base, library, send, gallery } = await setup(t);
  const sky = (width: number) =>
    new File(
      ["#?RADIANCE\n\n-Y " + width / 2 + " +X " + width + "\n"],
      "Sky.hdr",
    );
  const model: ModelUpload = {
    variants: [suggestVariant(primary.name)],
    materials: [{ path: "Sky.hdr", quality: "Shared", file: sky(1024) }],
  };
  const { path } = await (
    await send(importBody(credits, primary, [], [], undefined, model))
  ).json();
  const { load, save } = fileEditor(base, library, path);
  const { version, files, items } = await load();
  const shared = items[1].path;
  const material = files.model.materials[0];
  material.hdri = true;
  material.quality = "2K";
  assert.equal(
    (await save({ version, files, sources: [path, shared] })).status,
    400,
  );
  material.quality = "Shared";
  assert.equal(
    (await save({ version, files, sources: [path, shared] })).status,
    200,
  );
  const current = await load();
  assert.deepEqual(current.files.model.materials[0].hdri, {
    width: 1024,
    height: 512,
  });
  const replacement = sky(4096);
  const result = await save(
    {
      version: current.version,
      files: current.files,
      sources: [path, replacement.size],
    },
    [replacement],
  );
  assert.equal(result.status, 200, result.ok ? "" : await result.text());
  const [card] = (await gallery("kind=HDRIs")).assets;
  assert.equal(card.hdri?.resolutions[shared], "4096 × 2048");
});

test("Substance materials retain source, archive, projection and maps on one searchable card", async (t) => {
  const { library, root, send, get, gallery } = await setup(t);
  const source = new File(["source"], "Trim.sbs");
  const archive = new File(["archive"], "Trim_UV.sbsar");
  const map = new File([png], "Trim_BaseColor.png");
  const model: ModelUpload = {
    variants: [
      { ...suggestVariant(source.name), projection: "UV mapping" },
      suggestVariant(archive.name),
    ],
    materials: [{ path: map.name, file: map, quality: "2K" }],
  };
  const bundle = () => importBody(credits, source, [archive], [], terms, model);
  model.variants[0].projection = "../bad" as never;
  assert.equal((await send(bundle(), source.name)).status, 400);
  model.variants[0].projection = "UV mapping";
  const res = await send(bundle(), source.name);
  assert.equal(res.status, 201, res.ok ? "" : await res.text());
  const { path } = await res.json();
  const data = await gallery("q=UV+mapping&refresh=1");
  assert.equal(data.total, 1);
  assert.equal(data.matched, 1);
  const [entry] = data.assets;
  assert.equal(entry.kind, "Materials");
  assert.equal(entry.files!.model!.variants[1].projection, "UV mapping");
  assert.ok(assetArt(entry)?.includes("Trim_BaseColor.png"));
  const variant = entry.files!.formats[0];
  assert.equal(await readFile(join(root, variant), "utf8"), "archive");
  const json = JSON.parse(
    await readFile(join(root, path + ".dragon-hoard.json"), "utf8"),
  );
  assert.equal(json.files.model.variants[0].projection, "UV mapping");
  const download = await get(
    "/api/model?" +
      new URLSearchParams({
        library: library.id,
        asset: path,
        variant,
        quality: "2K",
      }),
  );
  assert.equal(download.status, 200);
  const zip = Buffer.from(await download.arrayBuffer());
  assert.ok(
    zip.includes(archive.name) &&
      zip.includes(map.name) &&
      !zip.includes(source.name),
  );
});

test("same-name Substance projections have separate destinations", () => {
  const file = { name: "Panels.sbs" };
  const other = { ...file };
  const variant = suggestVariant(file.name);
  const plan = planVariants(
    [
      { file, variant: { ...variant, projection: "UV mapping" } },
      { file: other, variant: { ...variant, projection: "Triplanar" } },
    ],
    file,
    file.name,
  );
  assert.equal(plan.conflict, "");
  assert.equal(plan.variants.get(other)?.name, "Triplanar/Panels.sbs");
});

test("Fab model formats and materials of different qualities stay on one card and export independently", async (t) => {
  const { catalog, library, root, tmp, send, get, gallery } = await setup(t);
  const file = new File(["original archive"], "onion_raw.zip");
  const other = new File(["medium mesh"], "onion_gltf_mid.zip");
  const texture = (quality: "Medium" | "Raw") => ({
    quality,
    path: "Textures/Normal.exr",
    file: new File([quality + " pixels"], "Normal.exr"),
  });
  const model: ModelUpload = {
    variants: [
      { ...suggestVariant(file.name), format: "FBX" },
      suggestVariant(other.name),
    ],
    materials: [
      texture("Raw"),
      texture("Medium"),
      {
        quality: "Shared",
        path: "Onion.mtl",
        file: new File(["shared settings"], "Onion.mtl"),
      },
      {
        ...texture("Raw"),
        quality: "Shared",
        file: new File(["default pixels"], "Normal.exr"),
      },
    ],
  };
  const bundle = importBody(credits, file, [other], [], terms, model);
  const response = await send(bundle, file.name);
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const { path } = await response.json();
  const data = await gallery("q=GLTF+MEDIUM");
  assert.equal(data.total, 1);
  assert.equal(data.matched, 1);
  const [entry] = data.assets;
  assert.equal(entry.kind, "3D models");
  assert.equal((await gallery("q=normal.exr")).matched, 1);
  assert.equal(
    entry.files?.model?.materials[0].path,
    "onion_raw/Materials/Raw/Textures/Normal.exr",
  );
  await catalog.change(library, path, {
    id: library.id,
    action: "add",
    tag: "vegetable",
  });
  const json = JSON.parse(
    await readFile(join(root, path + ".dragon-hoard.json"), "utf8"),
  );
  assert.deepEqual(json.files.model.materials[1], {
    quality: "Medium",
    path: "Textures/Normal.exr",
  });
  const fresh = new Catalog();
  t.after(() => fresh.close());
  assert.deepEqual(
    (await fresh.gallery(await Library.open(root), new URLSearchParams()))
      .assets[0].files,
    entry.files,
  );
  const download = (quality: string, variant = entry.files!.formats[0]) =>
    get(
      "/api/model?" +
        new URLSearchParams({
          library: library.id,
          asset: path,
          variant,
          quality,
        }),
    );
  assert.equal((await download("Medium", "other.fbx")).status, 404);
  assert.equal((await download("Unknown")).status, 404);
  const run = (kind: "asset" | "free") =>
    transfer(
      catalog,
      library,
      { kind, path },
      new AbortController().signal,
      () => {},
    );
  const select = (variant: string, quality: string) =>
    transfer(
      catalog,
      library,
      { kind: "variant", path, variant, quality },
      new AbortController().signal,
      () => {},
    );
  assert.equal(library.drive!.copies.paths().size, 0);
  await assert.rejects(select("elsewhere.fbx", "Raw"));
  await assert.rejects(select(entry.files!.formats[0], "Unknown"));
  assert.equal(await select(entry.files!.formats[0], "Raw"), 4);
  const partial = (await gallery("view=local")).assets[0];
  assert.ok(partial.local);
  assert.deepEqual(
    new Set(partial.localFiles),
    new Set([
      "onion_raw/Formats/onion_gltf_mid.zip",
      "onion_raw/License/Terms.txt",
      "onion_raw/Materials/Raw/Textures/Normal.exr",
      "onion_raw/Materials/Shared/Onion.mtl",
    ]),
  );
  assert.equal(await run("free"), 4);
  assert.equal(library.drive!.copies.paths().size, 0);
  assert.equal(await run("asset"), 7);
  const away = join(tmp, "away");
  await rename(root, away);
  await library.drive!.check();
  const zip = await download("Medium");
  assert.equal(zip.headers.get("content-type"), "application/zip");
  const bytes = Buffer.from(await zip.arrayBuffer());
  for (const text of [
    "Onion.mtl",
    "shared settings",
    "medium mesh",
    "Medium pixels",
    "Textures/Normal.exr",
  ])
    assert.ok(bytes.includes(text));
  for (const text of [
    "default pixels",
    "Raw pixels",
    "original archive",
    "Materials/Medium",
  ])
    assert.ok(!bytes.includes(text));
  await rename(away, root);
  assert.equal(await run("free"), 7);
});

test("same-named model qualities keep distinct mesh files through import, rescan and offline transfer", async (t) => {
  const { send, get, gallery, library, catalog, root } = await setup(t);
  const rows = (["Raw", "High", "Medium", "Low"] as const).map((quality) => ({
    file: new File([quality + " mesh"], "Onion.fbx"),
    variant: { ...suggestVariant("Onion.fbx"), quality },
  }));
  const [main, ...others] = rows;
  const { variants, conflict } = planVariants(rows, main.file, main.file.name);
  assert.equal(conflict, "");
  const formats = others.map(({ file }) => ({
    file,
    name: variants.get(file)!.name,
  }));
  const body = importBody(credits, main.file, formats, [], undefined, {
    variants: [...variants.values()],
    materials: [],
  });
  const result = await send(body, main.file.name);
  assert.equal(result.status, 201, result.ok ? "" : await result.text());
  const { path } = await result.json();
  const data = await gallery("refresh=1&q=fbx+low");
  assert.equal(data.total, 1);
  const [asset] = data.assets;
  const files = asset.files!;
  assert.deepEqual(
    files.formats,
    others.map(
      ({ variant }) => "Onion/Formats/" + variant.quality + "/Onion.fbx",
    ),
  );
  const paths = [path, ...files.formats];
  for (const [i, location] of paths.entries()) {
    const variant = variantFor(files.model, path, location);
    assert.deepEqual(variant, rows[i].variant);
    const res = await get(
      "/api/file?" + new URLSearchParams({ path: location }) + "&download",
    );
    assert.equal(await res.text(), variant.quality + " mesh");
  }
  const json = JSON.parse(
    await readFile(join(root, path + ".dragon-hoard.json"), "utf8"),
  );
  assert.deepEqual(json.files.formats, [
    "High/Onion.fbx",
    "Medium/Onion.fbx",
    "Low/Onion.fbx",
  ]);
  assert.equal(
    await transfer(
      catalog,
      library,
      { kind: "asset", path },
      new AbortController().signal,
      () => {},
    ),
    4,
  );
  for (const [i, location] of paths.entries())
    assert.equal(
      await readFile(join(library.drive!.copies.root, location), "utf8"),
      await rows[i].file.text(),
    );
});

test("model quality folders require the matching variant and a single safe filename", async (t) => {
  const { send, root } = await setup(t);
  const main = { ...suggestVariant(primary.name), quality: "High" as const };
  const other = new File(["different"], "tree.FBX");
  const rows = [
    { file: primary, variant: main },
    { file: other, variant: { ...main, name: other.name } },
  ];
  assert.match(
    planVariants(rows, primary, primary.name).conflict,
    /same model quality/,
  );
  for (const name of [
    "High/tree.FBX",
    "Low/Tree.fbx",
    "High/../Tree.fbx",
    "High/nested/Tree.fbx",
    "../Tree.fbx",
    "High/.hidden.fbx",
    "High/CON.fbx",
  ]) {
    const body = importBody(
      credits,
      primary,
      [{ file: other, name }],
      [],
      undefined,
      { variants: [main, { ...main, name }], materials: [] },
    );
    assert.equal((await send(body)).status, 400, name);
  }
  assert.deepEqual(await readdir(root), []);
});

test("reject unsafe material directories, conflicting files and unrelated variants", async (t) => {
  const { send, root } = await setup(t);
  const variant = suggestVariant(primary.name);
  const material = {
    quality: "High" as const,
    path: "albedo.exr",
    file: new File(["example"], "albedo.exr"),
  };
  const sendModel = (model: ModelUpload) =>
    send(importBody(credits, primary, [], [], undefined, model));
  for (const path of [
    "../x",
    "a/../b",
    "/a",
    "C:/a",
    "dir\\a",
    "a//b",
    "a/.hidden",
    "Tree.fbx",
    "Tree.fbx/other",
    "ALBEDO.exr",
    "albedo.exr/child",
    "x.dragon-hoard.json",
  ]) {
    const response = await sendModel({
      variants: [variant],
      materials: [material, { ...material, path }],
    });
    assert.equal(response.status, 400, path);
  }
  assert.equal(
    (
      await sendModel({
        variants: [suggestVariant("Other.fbx")],
        materials: [material],
      })
    ).status,
    400,
  );
  assert.deepEqual(await readdir(root), []);
});

test("recognize model variants and material resolutions without assuming an unmarked ZIP is FBX", () => {
  assert.deepEqual(suggestVariant("onion_ue_high.zip"), {
    name: "onion_ue_high.zip",
    format: "Unreal",
    quality: "High",
  });
  assert.equal(suggestVariant("onion_GLTf_mid.zip").quality, "Medium");
  assert.equal(suggestVariant("onion_raw.zip").format, "ZIP");
  assert.equal(suggestVariant("onion_low.usdz").format, "USDZ");
  assert.equal(materialQuality("onion_exr_raw.zip"), "Raw");
  assert.equal(materialQuality("Textures/4K/Normal.png"), "4K");
  assert.equal(materialQuality("normal.exr"), "Shared");
});

test("small texture resolutions are recognized as whole file or folder labels", () => {
  assert.equal(materialQuality("Bark_128.png"), "128");
  assert.equal(materialQuality("Textures/256/Normal.png"), "256");
  assert.equal(materialQuality("Bark_128x128_ao.png"), "128");
  assert.equal(materialQuality("Bark_256X256.zip"), "256");
  assert.equal(materialQuality("Bark_1280.png"), "Shared");
  assert.equal(materialQuality("Bark_256x128.png"), "Shared");
  assert.equal(materialQuality("Shared/Bark_512.png"), "Shared");
});

test("offline copy and release include all local formats, original previews and license", async (t) => {
  const { catalog, library, root, tmp, send, get, gallery } = await setup(t);
  const big = new File([Buffer.alloc(13 * 1024 * 1024, 42)], "Large.glb");
  const res = await send(
    importBody(credits, primary, [big, alternate], [image], terms),
  );
  assert.equal(res.status, 201);
  const { path } = await res.json();
  const [asset] = (await gallery()).assets;
  const run = (kind: "asset" | "free") =>
    transfer(
      catalog,
      library,
      { kind, path },
      new AbortController().signal,
      () => {},
    );
  assert.equal(await run("asset"), 5);
  const away = join(tmp, "away");
  await rename(root, away);
  await library.drive!.check();
  assert.equal(
    await (await get("/api/file?path=Tree/License/Terms.txt")).text(),
    await terms.text(),
  );
  assert.equal(
    (await (await get("/api/file?path=Tree/Formats/Large.glb")).arrayBuffer())
      .byteLength,
    big.size,
  );
  assert.deepEqual(
    Buffer.from(await (await get(previewUrl(asset.previews[0]))).arrayBuffer()),
    png,
  );
  await rename(away, root);
  await run("free");
  assert.equal(library.drive!.copies.paths().size, 0);
  assert.equal(
    await readFile(join(root, "Tree/Formats/Oak.obj"), "utf8"),
    await alternate.text(),
  );
});

test("unsafe or partial multi-file imports never publish, merge or overwrite", async (t) => {
  const { send, root, library } = await setup(t);
  const data = importBody(credits, primary, [alternate], [image], terms);
  assert.equal((await send(data, primary.name, "other")).status, 409);
  for (const invalid of [
    importBody(credits, primary, [primary], []),
    importBody(credits, primary, [alternate, new File([], "oak.obj")], []),
    importBody(credits, primary, [new File([], "../outside.obj")], []),
    importBody(credits, primary, [], [new File(["bad"], "invalid.png")]),
    importBody(credits, primary, [], [new File(["bad"], "invalid.mp4")]),
    importBody(credits, primary, [], [], new File(["bad"], "../Terms.txt")),
    { ...data, body: data.body.slice(0, -1) },
    { ...data, size: 0 },
  ])
    assert.equal((await send(invalid)).status, 400);
  assert.deepEqual(await readdir(root), []);
  assert.equal(library.drive!.online, true);
  await writeFile(join(root, "Tree"), "preserved");
  assert.equal((await send(data)).status, 409);
  assert.equal(await readFile(join(root, "Tree"), "utf8"), "preserved");
  const racing = await Promise.all([
    send(data, "Oak.fbx"),
    send(data, "Oak.fbx"),
  ]);
  assert.deepEqual(racing.map((r) => r.status).sort(), [201, 409]);
  assert.deepEqual((await readdir(root)).sort(), ["Oak", "Tree"]);
});

test("disconnecting while another format is still uploading removes the staging folder", async (t) => {
  const { base, library, root, gallery } = await setup(t);
  const { body, size } = importBody(
    credits,
    primary,
    [alternate],
    [image],
    terms,
  );
  const upload = request(base + "/api/import?name=Tree.fbx", {
    method: "POST",
    headers: {
      authorization: "Bearer test",
      "x-hoard-library": library.id,
      [manifestHeader]: size,
      "content-type": "application/octet-stream",
      "content-length": body.size,
    },
  });
  upload.on("error", () => {}); // The client deliberately closes the connection.
  try {
    upload.write(
      Buffer.from(await body.slice(0, size + primary.size + 1).arrayBuffer()),
    );
    for (let i = 0; i < 150 && !(await readdir(root)).length; i++)
      await delay(10);
    assert.ok(
      (await readdir(root)).some((name) => name.startsWith(".hoard-import-")),
    );
    assert.equal((await gallery("refresh=1")).total, 0);
  } finally {
    upload.destroy();
  }
  for (let i = 0; i < 150 && (await readdir(root)).length; i++) await delay(10);
  assert.deepEqual(await readdir(root), []);
});

test("Unreal projects keep their tree in the library, searches, offline copies and ZIPs", async (t) => {
  const { library, root, gallery, catalog, get } = await setup(t);
  const files = [
    "Orchard.uproject",
    "Config/DefaultEngine.ini",
    "Content/Fruit/Apple.uasset",
    "Content/Fruit/Apple.uexp",
    "Content/Maps/Market.umap",
    "Plugins/Weather/Weather.uplugin",
    "Source/Orchard/main.cpp",
  ];
  for (const file of [
    ...files,
    "Saved/Logs/log.txt",
    "Plugins/Weather/Intermediate/temp.dll",
    "Unrelated.obj",
  ]) {
    const path = join(root, "Orchard", file);
    await mkdir(join(path, ".."), { recursive: true });
    await writeFile(path, file);
  }
  const result = await gallery("refresh");
  assert.equal(result.total, 2);
  const [entry] = (await gallery("q=Apple.uasset")).assets;
  assert.equal(entry.kind, "Unreal projects");
  assert.deepEqual(entry.unreal, { files: 7, assets: 1, maps: 1 });
  assert.equal(entry.unrealFiles, undefined);
  const move = (kind: "asset" | "free") =>
    transfer(
      catalog,
      library,
      { kind, path: entry.path },
      new AbortController().signal,
      () => {},
    );
  assert.equal(await move("asset"), 7);
  assert.deepEqual(
    library.drive!.copies.paths(),
    new Set(files.map((path) => "Orchard/" + path)),
  );
  const download = await get(
    "/api/unreal?" +
      new URLSearchParams({ library: library.id, asset: entry.path }),
  );
  assert.equal(download.headers.get("content-type"), "application/zip");
  const bytes = Buffer.from(await download.arrayBuffer());
  for (const name of files) assert.ok(bytes.includes(Buffer.from(name)));
  assert.ok(!bytes.includes(Buffer.from("Unrelated.obj")));
  assert.equal(await move("free"), 7);
  assert.equal(library.drive!.copies.paths().size, 0);
});

test("loose Unreal assets and maps own only matching payloads", async (t) => {
  const { root, gallery } = await setup(t);
  for (const name of [
    "Fruit.UASSET",
    "Fruit.uexp",
    "Fruit.ubulk",
    "Fruit.m.ubulk",
    "Street.umap",
    "Street.uptnl",
    "Orphan.ubulk",
    "Fruit.png",
  ])
    await writeFile(join(root, name), name);
  const data = await gallery("refresh");
  assert.equal(data.total, 4);
  const { assets } = await gallery("kind=Unreal+assets");
  assert.deepEqual(
    assets.map(({ name, unreal }) => [name, unreal?.files]),
    [
      ["Fruit.UASSET", 4],
      ["Street.umap", 2],
    ],
  );
});

test("folder imports retain Unreal paths, portable credits and only supported project content", async (t) => {
  const { send, gallery, root, library, tmp } = await setup(t);
  function from(path: string) {
    const file = new File([path], path.split("/").pop()!);
    Object.defineProperty(file, "webkitRelativePath", { value: path });
    return file;
  }
  const project = from("Export/Forest/Forest.uproject");
  const files = [
    project,
    from("Export/Forest/Content/Props/Tree.uasset"),
    from("Export/Forest/Content/Scenes/Test.umap"),
    from("Export/Forest/Config/DefaultGame.ini"),
    from("Export/Forest/Forest.png"),
    from("Export/Forest/Content/Saved/First.uasset"),
    from("Export/Forest/Plugins/Foliage/Content/Tree.uasset"),
    from("Export/Forest/Saved/Screenshots/cache.png"),
    from("Export/Forest/Plugins/Foliage/Intermediate/test.cpp"),
    from("Export/Forest/.git/config"),
    from("Export/external.txt"),
  ];
  const { primary, members, skipped } = selectProject(files);
  assert.equal(skipped, 4);
  assert.equal(primary, project);
  assert.throws(() => selectProject([...files, from("Export/Other.uproject")]));
  assert.throws(() => selectProject([files[1]]));
  const upload = importBody(
    credits,
    primary,
    [],
    [image],
    terms,
    undefined,
    members,
  );
  const response = await send(upload, primary.name);
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  assert.equal((await send(upload, primary.name)).status, 409);
  const first = await gallery();
  assert.equal(first.total, 1);
  assert.equal(first.assets[0].previews.length, 1);
  assert.equal(first.assets[0].files?.licenseFile, "Forest/License/Terms.txt");
  assert.equal(first.assets[0].details.creator, credits.creator);
  assert.equal(first.assets[0].cover, "Forest/Forest.png");
  assert.deepEqual(first.assets[0].unreal, { files: 7, assets: 3, maps: 1 });
  assert.equal(library.drive!.copies.paths().size, 0);
  for (const { path } of members)
    assert.equal(
      await readFile(join(root, "Forest", path), "utf8"),
      "Export/Forest/" + path,
    );
  const fresh = new Catalog(join(tmp, "fresh.sqlite"));
  t.after(() => fresh.close());
  const restored = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams(),
  );
  assert.equal(restored.total, 1);
  assert.deepEqual(restored.assets[0].unreal, first.assets[0].unreal);
  assert.equal(restored.assets[0].details.source, credits.source);
});

test("Unreal uploads reject traversal, unrelated payloads and path collisions without publishing partial projects", async (t) => {
  const { send, root } = await setup(t);
  const upload = (name: string, paths: string[]) =>
    send(
      importBody(
        credits,
        new File(["data"], name),
        [],
        [],
        undefined,
        undefined,
        paths.map((path) => ({ path, file: primary })),
      ),
      name,
    );
  for (const paths of [
    ["Content/../../escape"],
    ["Content/bad\\name"],
    ["Content/.git/config"],
    ["Content/CON.uasset"],
    ["Content/child.uproject"],
    ["Config/File.ini", "config/FILE.ini"],
    ["Content/Art", "Content/Art/file"],
    ["Content/Art/file", "Content/Art"],
    ["License/x.txt"],
  ])
    assert.equal(
      (await upload("Forest.uproject", paths)).status,
      400,
      paths.join(", "),
    );
  assert.equal((await upload("Tree.uasset", ["Other.uexp"])).status, 400);
  assert.deepEqual(await readdir(root), []);
  assert.equal(
    (await upload("Tree.uasset", ["Tree.uexp", "Tree.ubulk"])).status,
    201,
  );
  assert.equal(
    await readFile(join(root, "Tree/Tree.uexp"), "utf8"),
    "primary model",
  );
});

test("a labeled Unreal project archive keeps its ZIP and library classification", async (t) => {
  const { send, gallery, root } = await setup(t);
  const zip = new File(["original archive"], "Canyon_UE5_project.zip");
  const version = suggestVariant(zip.name);
  assert.equal(version.format, "Unreal project");
  const payload = importBody(credits, zip, [], [], undefined, {
    variants: [version],
    materials: [],
  });
  assert.equal((await send(payload, zip.name)).status, 201);
  assert.equal((await gallery()).assets[0].kind, "Unreal projects");
  assert.equal(
    await readFile(join(root, "Canyon_UE5_project", zip.name), "utf8"),
    "original archive",
  );
});

test("reviewing an inbox HDRI returns a display copy and leaves the original in place", async (t) => {
  const { library, base } = await setup(t);
  const inbox = library.drive!.inbox;
  const { folder } = await inbox.list();
  const source = join(folder, "Forest.hdr");
  const bytes = Buffer.concat([
    Buffer.from("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n"),
    Buffer.from([255, 0, 0, 128, 0, 255, 0, 128]),
  ]);
  await writeFile(source, bytes);
  await inbox.list();
  await delay(1550);
  const [file] = (await inbox.list()).files;
  const request = () =>
    fetch(
      base +
        "/api/inbox-preview?" +
        new URLSearchParams({ token: file.inboxToken }),
      {
        headers: {
          authorization: "Bearer test",
          "x-hoard-library": library.id,
        },
      },
    );
  const preview = await request();
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("content-type"), "image/webp");
  const { width, height } = imageSize(
    new Uint8Array(await preview.arrayBuffer()),
  );
  assert.deepEqual([width, height], [2, 1]);
  assert.deepEqual(await readFile(source), bytes);
  await writeFile(source, "replaced");
  assert.equal((await request()).status, 404);
});

test("Unreal downloads move matching payloads from the network inbox and leave other files alone", async (t) => {
  const { library, root, send, gallery, base } = await setup(t);
  const inbox = library.drive!.inbox;
  const { folder } = await inbox.list();
  const names = [
    "Sword.uasset",
    "Sword.uexp",
    "Sword.ubulk",
    "Sword.uptnl",
    "Shield.umap",
    "Shield.uexp",
    "Scene.uproject",
  ];
  for (const name of names) await writeFile(join(folder, name), name);
  assert.equal((await inbox.list()).pending, names.length);
  await delay(1550);
  const { files } = await inbox.list();
  const main = files.find((item) => item.name === "Sword.uasset")!;
  const preview = (token: string, id = library.id) =>
    fetch(base + "/api/inbox-preview?" + new URLSearchParams({ token }), {
      headers: {
        authorization: "Bearer test",
        "x-hoard-library": id,
        Range: "bytes=0-4",
      },
    });
  const slice = await preview(main.inboxToken);
  assert.equal(slice.status, 206);
  assert.equal(await slice.text(), "Sword");
  assert.equal((await preview(main.inboxToken, "old")).status, 409);
  assert.equal((await preview("../Sword.uasset")).status, 404);
  assert.equal(
    (await preview(files.find((f) => f.name === "Sword.uexp")!.inboxToken))
      .status,
    404,
  );
  const parts = files
    .filter((item) => item !== main && item.name.startsWith("Sword."))
    .map((file) => ({ path: file.name, file }));
  const payload = importBody(
    credits,
    main,
    [],
    [],
    undefined,
    undefined,
    parts,
  );
  const response = await send(payload, main.name);
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const data = await gallery();
  assert.equal(data.total, 1);
  assert.equal(data.assets[0].unreal?.files, 4);
  assert.equal(
    await readFile(join(root, "Sword/Sword.uexp"), "utf8"),
    "Sword.uexp",
  );
  assert.deepEqual((await readdir(folder)).sort(), names.slice(4).sort());
  assert.equal((await preview(main.inboxToken)).status, 404);
  assert.equal(library.drive!.copies.paths().size, 0);
});

test("extensionless names and zero-byte files can have portable credits", async (t) => {
  const { send, get, gallery } = await setup(t);
  for (const name of [
    "LICENSE",
    "Previews",
    "Formats",
    "Materials",
    "Read me",
  ]) {
    const res = await send(
      importBody(credits, new File([], name), [], []),
      name,
    );
    assert.equal(res.status, 201, res.ok ? "" : await res.text());
    const { path } = await res.json();
    const file = await get(
      "/api/file?" + new URLSearchParams({ path }) + "&download",
    );
    assert.equal(file.status, 200);
    assert.equal((await file.arrayBuffer()).byteLength, 0);
  }
  const { assets } = await gallery("refresh=1");
  assert.equal(assets.length, 5);
  for (const item of assets)
    assert.equal(item.details.creator, credits.creator);
});

test("a resumed NAS download cannot be imported using a previously reviewed token", async (t) => {
  const { library, send, gallery } = await setup(t);
  const inbox = library.drive!.inbox;
  const { folder } = await inbox.list();
  await writeFile(join(folder, "House.glb"), "original");
  await inbox.list();
  await delay(1550);
  const {
    files: [reviewed],
  } = await inbox.list();
  assert.equal(reviewed.name, "House.glb");
  await writeFile(join(folder, "House.glb.crdownload"), "resumed");
  const result = await send(
    importBody(credits, reviewed, [], []),
    reviewed.name,
  );
  assert.equal(result.status, 409);
  assert.equal((await gallery("refresh=1")).total, 0);
  assert.equal(await readFile(join(folder, "House.glb"), "utf8"), "original");
  assert.equal(
    await readFile(join(folder, "House.glb.crdownload"), "utf8"),
    "resumed",
  );
  assert.equal((await inbox.list()).files.length, 0);
});

test("a network disconnect selects a downloaded version and never uses an attachment as the model", () => {
  const primary = "Oak/Oak_high.gltf";
  const low = "Oak/Formats/Oak_low.gltf";
  const formats = [low, "Oak/Formats/Oak.fbx"];
  const extras = ["Oak/License/Terms.txt", "Oak/Materials/Low/Oak.bin"];
  assert.deepEqual(selectVersion(primary, formats, primary, [...extras, low]), {
    path: low,
    versions: [low],
  });
  assert.deepEqual(selectVersion(primary, formats, primary, extras), {
    path: primary,
    versions: [],
  });
  assert.equal(selectVersion(primary, formats, low, [primary, low]).path, low);
  assert.equal(selectVersion(primary, formats, primary).path, primary);
});

function fileEditor(base: string, library: Library, path: string) {
  const url = base + "/api/asset-files?" + new URLSearchParams({ path });
  const headers = {
    authorization: "Bearer test",
    "x-hoard-library": library.id,
  };
  const load = async () => {
    const response = await fetch(url, { headers });
    if (!response.ok)
      assert.fail(response.status + " " + (await response.text()));
    return response.json();
  };
  const save = (data: object, uploads: File[] = [], action = "save") => {
    const prefix = new Blob([JSON.stringify(data)]);
    return fetch(url + "&action=" + action, {
      method: "POST",
      headers: { ...headers, [manifestHeader]: String(prefix.size) },
      body: new Blob([prefix, ...uploads]),
    });
  };
  return { load, save, url };
}

test("metadata can attach and reuse a license without losing the other files", async (t) => {
  const { base, library, root, send, gallery } = await setup(t);
  const { path } = await (
    await send(importBody(credits, primary, [alternate], [image]))
  ).json();
  const before = (await gallery()).assets[0];
  const { save } = fileEditor(base, library, path);
  const data = {
    ...credits,
    license: "Custom terms",
    name: terms.name,
    revision: before.details.revision,
  };
  const upload = await save(data, [terms], "license");
  assert.equal(upload.status, 200, upload.ok ? "" : await upload.text());
  const details = await upload.json();
  assert.equal(details.license, data.license);
  assert.equal(details.storage, "synced");
  assert.ok(details.revision > data.revision);
  const attached = (await gallery("view=licenses")).assets[0];
  assert.deepEqual(attached.files, {
    ...before.files,
    licenseFile: "Tree/License/Terms.txt",
  });
  assert.deepEqual(attached.previews, before.previews);
  const original = join(root, attached.files!.licenseFile!);
  assert.equal(await readFile(original, "utf8"), await terms.text());
  assert.equal((await save(data, [terms], "license")).status, 409);

  const second = await send(
    importBody(credits, primary, [], [], new File(["old"], "Old.txt")),
    "Stone.fbx",
  );
  const stone = (await second.json()).path;
  const target = (await gallery("q=Stone")).assets[0];
  const edit = fileEditor(base, library, stone);
  const reuse = {
    ...data,
    licenseFrom: path,
    revision: target.details.revision,
  };
  const copy = await edit.save(reuse, [], "license");
  assert.equal(copy.status, 200, copy.ok ? "" : await copy.text());
  assert.equal(
    await readFile(join(root, "Stone/License/Terms.txt"), "utf8"),
    await terms.text(),
  );
  assert.equal(await readFile(original, "utf8"), await terms.text());
  assert.deepEqual(await readdir(join(root, "Stone/License")), ["Terms.txt"]);
  assert.equal(
    (await lstat(original)).ino,
    (await lstat(join(root, "Stone/License/Terms.txt"))).ino,
  );
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const restored = (
    await fresh.gallery(library, new URLSearchParams("view=licenses&q=Stone"))
  ).assets[0];
  assert.equal(restored.files?.licenseFile, "Stone/License/Terms.txt");
  assert.equal(restored.details.license, data.license);
});

test("loose assets reuse one matching license path and removing one asset leaves the other intact", async (t) => {
  const { base, library, root, gallery } = await setup(t);
  for (const path of ["First.obj", "Second.obj"])
    await writeFile(join(root, path), "mesh");
  await gallery("refresh=1");
  const data = { ...credits, name: terms.name, revision: 0 };
  const first = fileEditor(base, library, "First.obj");
  const second = fileEditor(base, library, "Second.obj");
  for (const editor of [first, second]) {
    const res = await editor.save(data, [terms], "license");
    assert.equal(res.status, 200, res.ok ? "" : await res.text());
  }
  assert.equal((await gallery("view=licenses")).total, 2);
  const { version, affected } = await first.load();
  assert.ok(!affected.includes("License/Terms.txt"));
  assert.equal((await first.save({ version }, [], "delete")).status, 200);
  assert.equal(
    await readFile(join(root, "License/Terms.txt"), "utf8"),
    await terms.text(),
  );
  assert.ok((await second.load()).affected.includes("License/Terms.txt"));
});

test("a failed license attachment leaves saved metadata and the previous file alone", async (t) => {
  const { base, library, root, send, gallery } = await setup(t);
  const { path } = await (
    await send(importBody(credits, primary, [], [], terms))
  ).json();
  const before = (await gallery()).assets[0];
  const { save } = fileEditor(base, library, path);
  const data = {
    ...credits,
    license: "Pending",
    name: terms.name,
    revision: before.details.revision,
  };
  const attempt = async (changes: object, files: File[] = []) =>
    (await save({ ...data, ...changes }, files, "license")).status;
  assert.equal(await attempt({ name: "../Other.txt" }, [terms]), 400);
  assert.equal(await attempt({ creator: null }, [terms]), 400);
  assert.equal(await attempt({ licenseFrom: path }, [terms]), 400);
  assert.equal(await attempt({ name: primary.name, licenseFrom: path }), 409);
  assert.equal(await attempt({ licenseFrom: "missing.fbx" }), 409);
  const other = join(root, "Tree/License/Other.txt");
  await writeFile(other, "unrelated");
  assert.equal(await attempt({ name: "Other.txt" }, [terms]), 409);
  assert.equal(await readFile(other, "utf8"), "unrelated");
  assert.equal(
    await readFile(join(root, "Tree/License/Terms.txt"), "utf8"),
    await terms.text(),
  );
  assert.deepEqual(
    (await gallery("view=licenses")).assets[0].details,
    before.details,
  );
});

test("edit an imported asset in place, keep credits and previews and recover replaced files", async (t) => {
  const { base, library, root, send, catalog, gallery, get } = await setup(t);
  const imported = await send(
    importBody(credits, primary, [alternate], [image], terms),
  );
  const { path } = await imported.json();
  await gallery();
  await catalog.change(library, path, {
    id: library.id,
    tag: "Oak",
    action: "add",
  });
  const before = (await gallery()).assets[0];
  await transfer(
    catalog,
    library,
    { kind: "asset", path },
    new AbortController().signal,
    () => {},
  );
  const { load, save } = fileEditor(base, library, path);
  const start = await load();
  const texture = new File(["texture"], "bark.png");
  const files = {
    formats: ["Tree.glb"],
    licenseFile: "Terms.txt",
    model: {
      variants: [suggestVariant("Tree.fbx"), suggestVariant("Tree.glb")],
      materials: [{ quality: "High", path: "Bark/bark.png" }],
    },
  };
  const main = new File(["new mesh"], "Tree.fbx"),
    format = new File(["glb"], "Tree.glb");
  const changes = {
    version: start.version,
    files,
    sources: [main.size, format.size, "Tree/License/Terms.txt", texture.size],
  };
  const result = await save(changes, [main, format, texture]);
  assert.equal(result.status, 200, result.ok ? "" : await result.text());
  assert.equal((await save(changes, [main, format, texture])).status, 409);
  const { trash } = await result.json();
  assert.equal(
    await readFile(join(root, trash, path), "utf8"),
    "primary model",
  );
  assert.equal(
    await readFile(join(root, trash, "Tree/Formats/Oak.obj"), "utf8"),
    "second format",
  );
  assert.equal(await (await get("/api/file?path=" + path)).text(), "new mesh");
  const after = await gallery();
  assert.equal(after.total, 1);
  const entry = after.assets[0];
  assert.equal(entry.path, path);
  assert.deepEqual(entry.tags, ["oak"]);
  assert.equal(entry.details.creator, credits.creator);
  assert.equal(entry.details.license, credits.license);
  assert.deepEqual(entry.previews, before.previews);
  const map = "Tree/Materials/High/Bark/bark.png";
  assert.equal(await readFile(join(root, map), "utf8"), "texture");
  const copies = library.drive!.copies;
  const synced = await transfer(
    catalog,
    library,
    { kind: "sync" },
    new AbortController().signal,
    () => {},
  );
  assert.equal(synced, 3);
  assert.equal(await readFile((await copies.find(path))!, "utf8"), "new mesh");
  assert.equal(await copies.find("Tree/Formats/Tree.glb"), undefined);
  assert.equal(await copies.find("Tree/Formats/Oak.obj"), undefined);
  assert.equal(
    await readFile(join(copies.root, "Tree/Formats/Oak.obj"), "utf8"),
    "second format",
  );
  const next = await load();
  const updated = {
    ...files,
    model: {
      ...files.model,
      materials: [{ quality: "Low", path: "Bark/bark.png" }],
    },
  };
  const moved = await save({
    version: next.version,
    files: updated,
    sources: [path, "Tree/Formats/Tree.glb", "Tree/License/Terms.txt", map],
  });
  assert.equal(moved.status, 200, moved.ok ? "" : await moved.text());
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const restored = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams(),
  );
  assert.equal(restored.total, 1);
  assert.equal(restored.assets[0].files?.model?.materials[0].quality, "Low");
  assert.equal(
    await readFile(join(root, map.replace("High", "Low")), "utf8"),
    "texture",
  );
  assert.deepEqual(restored.assets[0].tags, ["oak"]);
  assert.deepEqual(restored.assets[0].files?.previews, [
    "Tree/Previews/Hero.PNG",
  ]);
});

test("add textures to a loose model and refuse collisions, stale revisions and foreign paths", async (t) => {
  const { base, library, root, gallery } = await setup(t);
  await writeFile(join(root, "Rock.blend"), "original");
  await mkdir(join(root, "Formats"));
  await writeFile(join(root, "Formats", "Other.obj"), "unrelated");
  await gallery("refresh=1");
  const { load, save, url } = fileEditor(base, library, "Rock.blend");
  assert.equal((await fetch(url)).status, 401);
  const { version } = await load();
  assert.equal(
    (
      await save(
        {
          version,
          files: { formats: ["Other.obj"] },
          sources: ["Rock.blend", 3],
        },
        [new File(["new"], "Other.obj")],
      )
    ).status,
    409,
  );
  assert.equal(
    await readFile(join(root, "Formats", "Other.obj"), "utf8"),
    "unrelated",
  );
  for (const name of ["../bad", "X.obj"]) {
    assert.equal(
      (
        await save({
          version,
          files: { formats: [name] },
          sources: ["Rock.blend", "Formats/Other.obj"],
        })
      ).status,
      400,
    );
  }
  const texture = new File(["pixels"], "diff.png");
  const changes = {
    version,
    files: {
      formats: [],
      model: {
        variants: [suggestVariant("Rock.blend")],
        materials: [{ path: "diff.png", quality: "Shared" }],
      },
    },
    sources: ["Rock.blend", texture.size],
  };
  const response = await save(changes, [texture]);
  assert.equal(response.status, 200, response.ok ? "" : await response.text());
  const { version: latest } = await load();
  await writeFile(join(root, "Rock.blend"), "edited elsewhere");
  assert.equal((await save({ version: latest }, [], "delete")).status, 409);
  assert.equal(
    await readFile(join(root, "Rock.blend"), "utf8"),
    "edited elsewhere",
  );
});

test("deleting the last network asset stays empty across refreshes and restarts", async (t) => {
  const { base, library, root, send, gallery, tmp } = await setup(t);
  const { path } = await (
    await send(importBody(credits, primary, [alternate], [image], terms))
  ).json();
  assert.equal((await gallery()).total, 1);
  const { load, save } = fileEditor(base, library, path);
  const { version } = await load();
  const result = await save({ version }, [], "delete");
  assert.equal(result.status, 200, result.ok ? "" : await result.text());
  const empty = await gallery();
  assert.equal(empty.total, 0);
  assert.equal(empty.drive?.online, true);
  assert.equal((await gallery("refresh=1")).total, 0);
  const reopened = Library.network(root, join(tmp, "cache"));
  const fresh = new Catalog();
  try {
    const page = await fresh.gallery(reopened, new URLSearchParams());
    assert.equal(page.total, 0);
    assert.equal(page.drive?.online, true);
  } finally {
    reopened.drive!.close();
    fresh.close();
  }
});

test("deleting an asset retires saved views and every Blender quality without borrowing a neighbor's previews", async (t) => {
  const { base, library, root, send, gallery } = await setup(t);
  const scene = new File(["scene"], "Tree.blend");
  const { path } = await (
    await send(importBody(credits, primary, [scene], []))
  ).json();
  const variant = "Tree/Formats/Tree.blend";
  const neighbor = "Tree/Tree.blend";
  await writeFile(join(root, neighbor), "another scene");
  await gallery("refresh=1");
  const { load, save } = fileEditor(base, library, path);
  const signal = new AbortController().signal;
  const frame = { image: png, quality: "", missing: 0, names: [] };
  await shareRender(library, neighbor, frame, false, signal);
  await shareRender(library, variant, frame, false, signal);
  await shareRender(
    library,
    variant,
    { ...frame, quality: "2K" },
    false,
    signal,
  );
  const artist = variant + ".dragon-hoard-render-4K.png";
  await writeFile(join(root, artist), "unrecognized artist file");
  const stale = await load();
  const view = await shareView(library, path, png, signal);
  assert.equal(
    (await save({ version: stale.version }, [], "delete")).status,
    409,
  );
  const { version, affected } = await load();
  const previews = [
    view,
    variant + ".dragon-hoard-render-Default.png",
    variant + ".dragon-hoard-render-2K.png",
  ];
  for (const file of previews) assert.ok(affected.includes(file), file);
  const result = await save({ version }, [], "delete");
  assert.equal(result.status, 200, result.ok ? "" : await result.text());
  const { trash } = await result.json();
  for (const file of previews) {
    assert.ok((await readFile(join(root, trash, file))).length);
    await assert.rejects(lstat(join(root, file)), { code: "ENOENT" });
  }
  assert.equal(
    await readFile(join(root, artist), "utf8"),
    "unrecognized artist file",
  );
  assert.ok(
    (await readFile(join(root, neighbor + ".dragon-hoard-render-Default.png")))
      .length,
  );
  await writeFile(join(root, path), "new model");
  const restored = (await gallery("refresh=1")).assets.find(
    (item) => item.path === path,
  )!;
  assert.deepEqual(restored.previews, []);
});

test("editing keeps a Blender render until its alternate format is removed", async (t) => {
  const { base, catalog, library, root, send, gallery } = await setup(t);
  const scene = new File(["scene"], "Scene.blend");
  const { path } = await (
    await send(importBody(credits, primary, [scene], []))
  ).json();
  const variant = "Tree/Formats/Scene.blend";
  const render = variant + ".dragon-hoard-render-Default.png";
  const frame = { image: png, quality: "", missing: 0, names: [] };
  await shareRender(
    library,
    variant,
    frame,
    false,
    new AbortController().signal,
  );
  catalog.previews.saveBlendFrame(library.id, path, variant, frame);
  await gallery();
  const { load, save } = fileEditor(base, library, path);
  const replace = await save(
    {
      version: (await load()).version,
      files: { formats: [scene.name] },
      sources: [path, 3],
    },
    [new File(["new"], scene.name)],
  );
  assert.equal(replace.status, 200);
  assert.ok((await readFile(join(root, render))).length);
  assert.ok(catalog.previews.blendFrame(library.id, variant, ""));
  const remove = await save({
    version: (await load()).version,
    files: { formats: [] },
    sources: [path],
  });
  assert.equal(remove.status, 200);
  assert.equal((await gallery()).total, 1);
  const { trash } = await remove.json();
  assert.ok((await readFile(join(root, trash, render))).length);
  assert.equal(catalog.previews.blendFrame(library.id, variant, ""), undefined);
});

test("delete a grouped asset into recovery storage without touching neighbors or leaking metadata on reimport", async (t) => {
  const { base, library, root, send, gallery } = await setup(t);
  const { path } = await (
    await send(importBody(credits, primary, [alternate], [image], terms))
  ).json();
  await writeFile(join(root, "Tree", "notes.txt"), "leave me");
  await gallery();
  const { load, save } = fileEditor(base, library, path);
  const { version } = await load();
  const response = await save({ version }, [], "delete");
  assert.equal(response.status, 200, response.ok ? "" : await response.text());
  const { trash } = await response.json();
  assert.deepEqual(
    (await gallery()).assets.map((asset) => asset.name),
    ["notes.txt"],
  );
  for (const item of [
    path,
    path + ".dragon-hoard.json",
    "Tree/Formats/Oak.obj",
    "Tree/License/Terms.txt",
    "Tree/Previews/Hero.PNG",
  ])
    assert.ok((await readFile(join(root, trash, item))).length);
  await writeFile(join(root, path), "brand new");
  const next = (await gallery("refresh=1")).assets.find(
    (a) => a.path === path,
  )!;
  assert.equal(next.details.creator, "");
  assert.equal(next.files, undefined);
  assert.deepEqual(next.previews, []);
});

for (const imported of [true, false]) {
  test(`a failed catalog commit rolls back files and metadata on an ${imported ? "imported" : "unmanaged"} asset`, async (t) => {
    const { base, root, library, send, gallery, tmp } = await setup(t);
    let path = primary.name;
    if (imported) {
      const result = await send(importBody(credits, primary, [alternate], []));
      path = (await result.json()).path;
    }
    const file = join(root, path);
    const metadata = file + ".dragon-hoard.json";
    // Preserve user formatting and the exact revision used for conflict checks.
    const original = imported
      ? (await readFile(metadata, "utf8")) + "\n"
      : undefined;
    if (original) await writeFile(metadata, original);
    else await writeFile(file, "primary model");
    const before = (await gallery("refresh=1")).assets[0];
    const { load, save } = fileEditor(base, library, path);
    const change = async () => {
      const { version } = await load();
      return save(
        { version, files: { formats: ["Oak.glb"] }, sources: [3, 3] },
        [new File(["new"], "Tree.fbx"), new File(["glb"], "Oak.glb")],
      );
    };
    const db = new DatabaseSync(join(tmp, "catalog.sqlite"));
    try {
      db.exec(`CREATE TRIGGER fail_edit BEFORE INSERT ON asset_files
        BEGIN SELECT RAISE(ABORT, 'simulated catalog write error'); END;`);
      assert.equal((await change()).status, 500);
      db.exec("DROP TRIGGER fail_edit");
    } finally {
      db.close();
    }
    assert.equal(await readFile(file, "utf8"), "primary model");
    if (original) {
      assert.equal(await readFile(metadata, "utf8"), original);
      assert.equal(
        await readFile(join(root, "Tree/Formats/Oak.obj"), "utf8"),
        "second format",
      );
    } else await assert.rejects(lstat(metadata), { code: "ENOENT" });
    const after = (await gallery("refresh=1")).assets[0];
    assert.deepEqual(after.files, before.files);
    assert.deepEqual(after.details, before.details);
    assert.equal((await change()).status, 200);
  });
}

test("a failed edit restores already replaced files and protects changed sidecars and symlinks", async (t) => {
  const { base, root, library, send, gallery } = await setup(t);
  const { path } = await (
    await send(importBody(credits, primary, [alternate], []))
  ).json();
  await gallery();
  const { load, save } = fileEditor(base, library, path);
  const file = join(root, path),
    metadata = file + ".dragon-hoard.json";
  const original = await readFile(metadata, "utf8");
  await writeFile(join(root, "Tree", "Formats", "occupied.obj"), "other asset");
  const update = async () => {
    const { version } = await load();
    return save(
      { version, files: { formats: ["occupied.obj"] }, sources: [3, 3] },
      [new File(["new"], "Tree.fbx"), new File(["foo"], "occupied.obj")],
    );
  };
  assert.equal((await update()).status, 409);
  assert.equal(await readFile(file, "utf8"), "primary model");
  assert.equal(await readFile(metadata, "utf8"), original);
  assert.equal(
    await readFile(join(root, "Tree", "Formats", "Oak.obj"), "utf8"),
    "second format",
  );
  const { version } = await load();
  await writeFile(metadata, original + "\n");
  assert.equal((await save({ version }, [], "delete")).status, 409);
  await writeFile(metadata, original);
  await symlink(root, join(root, "Tree", "Materials"), "dir");
  const result = await save(
    {
      version,
      files: {
        formats: ["Oak.obj"],
        model: {
          variants: [suggestVariant(primary.name)],
          materials: [{ quality: "High", path: "map.png" }],
        },
      },
      sources: [path, "Tree/Formats/Oak.obj", 3],
    },
    [new File(["new"], "map.png")],
  );
  assert.equal(result.status, 409);
  assert.deepEqual(await readdir(root), ["Tree"]);
});

test("standalone map sets rescan as one material, export only the chosen resolution and keep their license offline", async (t) => {
  const { library, root, send, get, gallery, catalog } = await setup(t);
  const color = new File(["4k"], "Brick_COL.png");
  const model: ModelUpload = {
    primaryMap: { name: "Brick", map: "Base color", quality: "4K" },
    variants: [],
    materials: [
      {
        path: color.name,
        file: new File(["2k"], color.name),
        quality: "2K",
        map: "Base color",
      },
      {
        path: "Brick_N.exr",
        file: new File(["n"], "Brick_N.exr"),
        quality: "2K",
        map: "Normal DX",
      },
      {
        path: "AO.png",
        file: new File(["ao"], "AO.png"),
        quality: "Shared",
        map: "Ambient occlusion",
      },
    ],
  };
  const response = await send(
    importBody(credits, color, [], [], terms, model),
    color.name,
  );
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const { path } = await response.json();
  assert.equal(path, "Brick/Brick_COL.png");
  const data = await gallery("refresh=1&kind=Materials&q=normal+dx");
  assert.equal(data.total, 1);
  assert.equal(data.matched, 1);
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const { assets } = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams(),
  );
  assert.equal(assets.length, 1);
  assert.equal(assets[0].kind, "Materials");
  assert.deepEqual(assets[0].files?.model?.primaryMap, model.primaryMap);
  assert.equal(assets[0].files?.model?.materials[1].map, "Normal DX");
  const res = await get(
    "/api/model?" +
      new URLSearchParams({
        asset: path,
        variant: path,
        quality: "2K",
        library: library.id,
      }),
  );
  assert.equal(res.status, 200);
  const zip = Buffer.from(await res.arrayBuffer());
  assert.ok(
    zip.includes("2k") &&
      !zip.includes("4k") &&
      zip.includes("Brick_N.exr") &&
      zip.includes("AO.png"),
  );
  await transfer(
    catalog,
    library,
    { kind: "variant", path, variant: path, quality: "2K" },
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(
    library.drive!.copies.paths(),
    new Set([
      "Brick/Materials/2K/Brick_COL.png",
      "Brick/Materials/2K/Brick_N.exr",
      "Brick/Materials/Shared/AO.png",
      "Brick/License/Terms.txt",
    ]),
  );
});

test("a Substance bundle keeps linked paths across rescan, ZIP, offline selection and editing", async (t) => {
  const { base, root, library, catalog, send, get, gallery } = await setup(t);
  const source = new File(
    ['<filename v="Dependencies/Noise.sbs"/>'],
    "Rock.sbs",
  );
  const archive = new File(["compiled"], "Rock.sbsrar");
  const path = "Rock/Rock.sbs";
  const input = "Dependencies/Noise.sbs";
  const linked = "Inputs/Mask.png";
  const model: ModelUpload = {
    variants: [suggestVariant(source.name), suggestVariant(archive.name)],
    materials: [
      {
        quality: "Shared",
        dependency: true,
        path: input,
        file: new File(["linked"], "Noise.sbs"),
      },
      {
        quality: "Shared",
        dependency: true,
        path: linked,
        file: new File(["input"], "Mask.png"),
      },
      {
        quality: "2K",
        map: "Normal",
        path: "Rock_N.png",
        file: new File(["normal2"], "Rock_N.png"),
      },
      {
        quality: "4K",
        map: "Normal",
        path: "Rock_N.png",
        file: new File(["normal4"], "Rock_N.png"),
      },
    ],
  };
  const upload = await send(
    importBody(credits, source, [archive], [], undefined, model),
    source.name,
  );
  assert.equal(upload.status, 201, upload.ok ? "" : await upload.text());
  assert.equal((await upload.json()).path, path);
  assert.equal(await readFile(join(root, "Rock", input), "utf8"), "linked");
  assert.equal((await gallery("kind=Materials&refresh=1&q=Noise")).matched, 1);
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const snapshot = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams(),
  );
  assert.equal(snapshot.total, 1);
  const entry = snapshot.assets[0];
  assert.equal(entry.files?.model?.materials[0].dependency, true);
  assert.equal(entry.files?.model?.materials[1].path, "Rock/" + linked);
  const download = await get(
    "/api/model?" +
      new URLSearchParams({
        library: library.id,
        asset: path,
        variant: path,
        quality: "2K",
      }),
  );
  assert.equal(download.status, 200);
  const zip = Buffer.from(await download.arrayBuffer());
  assert.ok(
    zip.includes(source.name) &&
      zip.includes(input) &&
      zip.includes(linked) &&
      zip.includes("normal2") &&
      !zip.includes("normal4"),
  );
  await transfer(
    catalog,
    library,
    { kind: "variant", path, variant: path, quality: "2K" },
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(
    library.drive!.copies.paths(),
    new Set([
      path,
      "Rock/" + input,
      "Rock/" + linked,
      "Rock/Materials/2K/Rock_N.png",
    ]),
  );
  const { load, save } = fileEditor(base, library, path);
  const { version, files, items } = await load();
  const updated = new File(["replacement"], "Noise.sbs");
  const res = await save(
    {
      version,
      files,
      sources: items.map((item: { path: string }) =>
        item.path === "Rock/" + input ? updated.size : item.path,
      ),
    },
    [updated],
  );
  assert.equal(res.status, 200, res.ok ? "" : await res.text());
  assert.equal(
    await readFile(join(root, "Rock", input), "utf8"),
    "replacement",
  );
});

test("parallel material folders retain sibling paths through import, rescan, offline use, editing and export", async (t) => {
  const { base, root, library, catalog, send, get, gallery } = await setup(t);
  const set = "KB3D_ASK_TRArmoredGlass";
  const graph = new File(["graph"], set + ".sbs");
  const usd = new File(
    ["@../../Textures/png4k/" + set + "_basecolor.png@"],
    set + ".usd",
  );
  const model: ModelUpload = {
    materialSet: set,
    variants: [suggestVariant(graph.name), suggestVariant(usd.name)],
    materials: [
      {
        path: "dependencies/Blend_[HR].sbsar",
        quality: "Shared",
        dependency: true,
        file: new File(["node"], "Blend_[HR].sbsar"),
      },
      {
        path: "png4k/" + set + "_basecolor.png",
        quality: "4K",
        map: "Base color",
        file: new File(["base4"], set + "_basecolor.png"),
      },
      {
        path: "exr4k/" + set + "_height.exr",
        quality: "4K",
        map: "Height",
        file: new File(["height4"], set + "_height.exr"),
      },
      {
        path: "png2k/" + set + "_basecolor.png",
        quality: "2K",
        map: "Base color",
        file: new File(["base2"], set + "_basecolor.png"),
      },
    ],
  };
  const upload = () =>
    send(importBody(credits, graph, [usd], [], terms, model), graph.name);
  model.materialSet = "../escape";
  assert.equal((await upload()).status, 400);
  model.materialSet = set;
  const response = await upload();
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const { path } = await response.json();
  const source = "Substances/" + set + "/" + set + ".sbs";
  const layer = "Materials/" + set + "/" + set + ".usd";
  const dep = "Substances/" + set + "/dependencies/Blend_[HR].sbsar";
  const color = "Textures/png4k/" + set + "_basecolor.png";
  const height = "Textures/exr4k/" + set + "_height.exr";
  assert.equal(path, set + "/" + source);
  for (const file of [
    layer,
    source,
    dep,
    color,
    height,
    source + ".dragon-hoard.json",
  ])
    assert.ok((await lstat(join(root, set, file))).isFile());
  const data = await gallery("refresh=1&kind=Materials");
  assert.equal(data.total, 1);
  assert.equal(data.matched, 1);
  assert.deepEqual(data.assets[0].files?.formats, [set + "/" + layer]);
  assert.ok(assetArt(data.assets[0])?.includes("basecolor.png"));
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const reload = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams(),
  );
  assert.equal(reload.total, 1);
  assert.deepEqual(reload.assets[0].files, data.assets[0].files);
  const zip = async (variant: string, bundle = false) => {
    const res = await get(
      "/api/model?" +
        new URLSearchParams({
          asset: path,
          variant,
          quality: "4K",
          library: library.id,
          ...(bundle ? { bundle: "1" } : {}),
        }),
    );
    assert.equal(res.status, 200);
    return Buffer.from(await res.arrayBuffer());
  };
  const selected = await zip(set + "/" + layer);
  assert.ok(
    selected.includes(layer) &&
      selected.includes(color) &&
      selected.includes(height) &&
      !selected.includes(source) &&
      !selected.includes("base2"),
  );
  const whole = await zip(path, true);
  for (const file of [source, layer, dep, color, height])
    assert.ok(whole.includes(file), file);
  assert.ok(!whole.includes("base2"));
  await transfer(
    catalog,
    library,
    { kind: "variant", path, variant: path, quality: "4K" },
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(
    library.drive!.copies.paths(),
    new Set(
      [source, dep, color, height, "License/Terms.txt"].map(
        (file) => set + "/" + file,
      ),
    ),
  );
  const { load, save } = fileEditor(base, library, path);
  const { version, files, items } = await load();
  const replacement = new File(["updated"], "height.exr");
  const changed = await save(
    {
      version,
      files,
      sources: items.map((m: { path: string }) =>
        m.path === set + "/" + height ? replacement.size : m.path,
      ),
    },
    [replacement],
  );
  assert.equal(changed.status, 200, changed.ok ? "" : await changed.text());
  assert.equal(await readFile(join(root, set, height), "utf8"), "updated");
});

test("material checks compare the stored originals, guard the library and leave other folders alone", async (t) => {
  const { base, library, send, root } = await setup(t);
  const check = (folder: string, id = library.id) =>
    fetch(base + "/api/material-check?" + new URLSearchParams({ folder }), {
      headers: { authorization: "Bearer test", "x-hoard-library": id },
    });
  assert.equal((await check("Rock", "wrong")).status, 409);
  assert.equal((await check("../Rock")).status, 400);
  assert.equal(await (await check("Rock")).json(), null);
  await send(importBody(credits, primary, [alternate], []));
  assert.equal((await check("Tree")).status, 409);
  const source = new File(["abc"], "Rock.sbs");
  const model = { variants: [suggestVariant(source.name)], materials: [] };
  assert.equal(
    (await send(importBody(credits, source, [], [], terms, model), source.name))
      .status,
    201,
  );
  const stored = await (await check("rock")).json();
  assert.equal(stored.path, "Rock/Rock.sbs");
  assert.ok(stored.version);
  assert.deepEqual(stored.hashes, {
    "Rock/Rock.sbs":
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
  await writeFile(join(root, stored.path), "xyz");
  assert.notDeepEqual(
    (await (await check("Rock")).json()).hashes,
    stored.hashes,
  );
});

test("a material reimport sends only new maps, dependencies and formats, keeping edits and credits", async (t) => {
  const { base, library, root, send, catalog, gallery } = await setup(t);
  const signal = new AbortController().signal;
  const source = new File(["source"], "Tile.sbs");
  const noise = new File(["input"], "noise.sbsar");
  const normal = new File(["map"], "Tile_normal.png");
  const layer = new File(["usd"], "Tile.usd");
  const copy = async (extra: Record<string, File> = {}) => {
    const input = {
      "Substances/Tile/Tile.sbs": source,
      "Substances/Tile/dependencies/noise.sbsar": noise,
      "Textures/png4k/Tile_normal.png": normal,
      ...extra,
    };
    const { groups } = await materialGroups(
      {
        files: Object.values(input),
        paths: new Map(
          Object.entries(input).map(([path, file]) => [file, path]),
        ),
        skipped: 0,
      },
      signal,
    );
    assert.equal(groups.length, 1);
    return groups[0];
  };
  const { model } = groupUpload(await copy());
  model.materials.find((m) => m.file === normal)!.map = "Other";
  const res = await send(
    importBody(credits, source, [], [image], terms, model),
    source.name,
  );
  assert.equal(res.status, 201);
  const { path } = await res.json();
  await catalog.change(library, path, {
    id: library.id,
    action: "add",
    tag: "keep",
  });
  const before = await readFile(join(root, path + ".dragon-hoard.json"));
  const headers = {
    authorization: "Bearer test",
    "x-hoard-library": library.id,
  };
  async function current() {
    const response = await fetch(base + "/api/material-check?folder=Tile", {
      headers,
    });
    assert.equal(
      response.status,
      200,
      response.ok ? "" : await response.text(),
    );
    return response.json();
  }
  const saved = await current();
  assert.deepEqual(await planReimport(await copy(), saved, signal), {
    kind: "unchanged",
    duplicates: 3,
  });
  const changed = await copy({
    "Textures/png4k/Tile_normal.png": new File(["new"], normal.name),
  });
  const conflict = await planReimport(changed, saved, signal);
  assert.equal(conflict.kind, "conflict");
  assert.match(conflict.message, /Tile_normal.png/);
  assert.deepEqual(
    await readFile(join(root, path + ".dragon-hoard.json")),
    before,
  );

  const incoming = await copy({
    "Materials/Tile/Tile.usd": layer,
    "Substances/Tile/dependencies/filter.sbsar": new File(
      ["node"],
      "filter.sbsar",
    ),
    "Textures/png2k/Tile_normal.png": new File(["small"], normal.name),
  });
  const edit = await planReimport(incoming, saved, signal);
  assert.equal(edit.kind, "append");
  assert.equal(edit.duplicates, 3);
  const { body, size } = edit.bundle;
  assert.equal(body.size - size, "usdnodesmall".length);
  const response = await fetch(base + edit.url, {
    method: "POST",
    headers: { ...headers, [manifestHeader]: String(size) },
    body,
  });
  assert.equal(response.status, 200, response.ok ? "" : await response.text());
  const page = await gallery();
  assert.equal(page.total, 1);
  const [asset] = page.assets;
  assert.deepEqual(asset.tags, ["keep"]);
  assert.equal(asset.details.creator, credits.creator);
  assert.equal(asset.details.license, credits.license);
  assert.equal(asset.files!.licenseFile, "Tile/License/Terms.txt");
  assert.deepEqual(asset.files!.previews, ["Tile/Previews/Hero.PNG"]);
  assert.equal(
    asset.files!.model!.materials.find((m) => m.path.includes("png4k"))!.map,
    "Other",
  );
  assert.equal(
    await readFile(join(root, "Tile/Textures/png2k/Tile_normal.png"), "utf8"),
    "small",
  );
  assert.equal(
    await readFile(
      join(root, "Tile/Substances/Tile/dependencies/filter.sbsar"),
      "utf8",
    ),
    "node",
  );
  assert.equal(
    await readFile(join(root, "Tile/Materials/Tile/Tile.usd"), "utf8"),
    "usd",
  );
  assert.deepEqual(await planReimport(incoming, await current(), signal), {
    kind: "unchanged",
    duplicates: 6,
  });
  await rm(join(root, "Tile/Textures/png2k/Tile_normal.png"));
  const missing = await fetch(base + "/api/material-check?folder=Tile", {
    headers,
  });
  assert.equal(missing.status, 409);
  assert.match(await missing.text(), /missing files/);
});

test("material imports keep preview PNGs, alternate PNGs and documents separate and append new files atomically", async (t) => {
  const { base, library, root, send, gallery } = await setup(t);
  const signal = new AbortController().signal;
  const {
    groups: [group],
  } = await materialGroups(
    {
      files: [
        new File(["map"], "Clay_height.exr"),
        new File(["disp"], "Clay_Disp.tif"),
      ],
      paths: new Map(),
      skipped: 0,
    },
    signal,
  );
  group.formats = [new File([png], "Alternate.png")];
  group.previews = [image];
  const { primary, model, formats } = groupUpload(group);
  const res = await send(
    importBody(credits, primary, formats, group.previews, undefined, model),
    primary.name,
  );
  assert.equal(res.status, 201, res.ok ? "" : await res.text());
  const headers = {
    authorization: "Bearer test",
    "x-hoard-library": library.id,
    "x-hoard-compare-previews": "1",
  };
  const current = async () =>
    (await fetch(base + "/api/material-check?folder=Clay", { headers })).json();
  const stored = await current();
  assert.equal(stored.files.model.materials.length, 1);
  assert.deepEqual(stored.files.formats, ["Alternate.png"]);
  assert.deepEqual(stored.files.previews, [image.name]);
  assert.deepEqual(await planReimport(group, stored, signal), {
    kind: "unchanged",
    duplicates: 4,
  });
  const next = {
    ...group,
    formats: [...formats, new File(["notes"], "Guide.txt")],
  };
  async function append(file: File) {
    const plan = await planReimport(
      { ...next, previews: [image, file] },
      stored,
      signal,
    );
    assert.equal(plan.kind, "append");
    const { size, body } = plan.bundle;
    return fetch(base + plan.url, {
      method: "POST",
      headers: { ...headers, [manifestHeader]: String(size) },
      body,
    });
  }
  assert.equal((await append(new File(["malformed"], "More.png"))).status, 400);
  await assert.rejects(readFile(join(root, "Clay/Formats/Guide.txt")), {
    code: "ENOENT",
  });
  const more = new File([png], "More.png");
  const updated = await append(more);
  assert.equal(updated.status, 200, updated.ok ? "" : await updated.text());
  const page = await gallery("refresh=1");
  assert.equal(page.total, 1);
  assert.equal(page.assets[0].previews.length, 2);
  assert.equal(
    await readFile(join(root, "Clay/Formats/Guide.txt"), "utf8"),
    "notes",
  );
  assert.deepEqual(await readFile(join(root, "Clay/Previews/More.png")), png);
  assert.deepEqual(
    await planReimport(
      { ...next, previews: [image, more] },
      await current(),
      signal,
    ),
    { kind: "unchanged", duplicates: 6 },
  );
});

test("a higher resolution can become the suggested main map without replacing the existing material", async (t) => {
  const { base, library, root, send, gallery } = await setup(t);
  const signal = new AbortController().signal;
  const drop = async (levels: string[]) => {
    const files = levels.map(
      (level) => new File([level], "Stone_basecolor.png"),
    );
    const paths = new Map(
      files.map((file, i) => [file, "Stone/" + levels[i] + "/" + file.name]),
    );
    const { groups } = await materialGroups(
      { files, paths, skipped: 0 },
      signal,
    );
    assert.equal(groups.length, 1);
    return groups[0];
  };
  const original = await drop(["2K"]);
  const { primary, model } = groupUpload(original);
  const res = await send(
    importBody(credits, primary, [], [], undefined, model),
    primary.name,
  );
  assert.equal(res.status, 201);
  const headers = {
    authorization: "Bearer test",
    "x-hoard-library": library.id,
  };
  const get = async () =>
    (
      await fetch(base + "/api/material-check?folder=Stone", { headers })
    ).json();
  const before = await get();
  const remote = { ...before, version: undefined };
  assert.equal(
    (await planReimport(original, remote, signal)).kind,
    "unchanged",
  );
  const incoming = await drop(["4K", "2K"]);
  assert.equal(groupUpload(incoming).model.primaryMap?.quality, "4K");
  const readOnly = await planReimport(incoming, remote, signal);
  assert.equal(readOnly.kind, "conflict");
  assert.match(readOnly.message, /Mount/);
  const plan = await planReimport(incoming, before, signal);
  assert.equal(plan.kind, "append");
  assert.equal(plan.duplicates, 1);
  const { size, body } = plan.bundle;
  assert.equal(await body.slice(size).text(), "4K");
  const result = await fetch(base + plan.url, {
    method: "POST",
    body,
    headers: { ...headers, [manifestHeader]: String(size) },
  });
  assert.equal(result.status, 200, result.ok ? "" : await result.text());
  assert.equal((await gallery()).total, 1);
  assert.equal(await readFile(join(root, "Stone", primary.name), "utf8"), "2K");
  assert.equal(
    await readFile(join(root, "Stone/Materials/4K", primary.name), "utf8"),
    "4K",
  );
  assert.deepEqual(await planReimport(incoming, await get(), signal), {
    kind: "unchanged",
    duplicates: 2,
  });
});

test("releasing an inherited HDRI keeps the model and its license available offline", async (t) => {
  const { catalog, library, send, gallery } = await setup(t);
  const model: ModelUpload = {
    variants: [suggestVariant(primary.name)],
    materials: [
      {
        quality: "Shared",
        path: "Forest.exr",
        hdri: true,
        file: new File(["sky"], "Forest.exr"),
      },
    ],
  };
  const { path } = await (
    await send(importBody(credits, primary, [], [], terms, model))
  ).json();
  const [card] = (await gallery("kind=HDRIs")).assets;
  const signal = new AbortController().signal;
  await transfer(catalog, library, { kind: "asset", path }, signal, () => {});
  const free = (file: string) =>
    transfer(
      catalog,
      library,
      { kind: "free-file", path: card.path, file },
      signal,
      () => {},
    );
  await assert.rejects(free(card.files!.licenseFile!), /from this asset/);
  assert.equal(await free(card.path), 1);
  assert.deepEqual(
    library.drive!.copies.paths(),
    new Set([path, card.files!.licenseFile!]),
  );
  assert.equal((await gallery("kind=HDRIs&view=local")).matched, 0);
});

test("standalone HDRI packs keep alternate formats, cover and classification across edits and a fresh scan", async (t) => {
  const { send, gallery, base, library, root } = await setup(t);
  const main = new File(["environment"], "NightEnvironmentHDRI013_16K_HDR.exr");
  const tone = new File(
    ["display"],
    "NightEnvironmentHDRI013_16K_TONEMAPPED.jpg",
  );
  const thumb = new File([png], "NightEnvironmentHDRI013.png");
  const bundle = importBody(
    credits,
    main,
    [tone],
    [thumb],
    terms,
    undefined,
    [],
    undefined,
    true,
  );
  const response = await send(bundle, main.name);
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const { path } = await response.json();
  const page = await gallery("kind=HDRIs&refresh=1");
  assert.equal(page.total, 1);
  assert.equal(page.matched, 1);
  const [asset] = page.assets;
  assert.equal(asset.path, path);
  assert.equal(asset.hdri, undefined);
  assert.equal(asset.files?.hdri, true);
  assert.ok(asset.files?.formats[0].endsWith("/Formats/" + tone.name));
  assert.deepEqual(asset.files?.toneMapped, asset.files?.formats);
  assert.equal(asset.previews.length, 1);
  assert.equal(asset.details.license, credits.license);
  const { load, save } = fileEditor(base, library, path);
  const { version, items, files } = await load();
  const edit = await save({
    version,
    files: { formats: [], licenseFile: files.licenseFile },
    sources: [items[0].path, items[2].path],
  });
  assert.equal(edit.status, 200, edit.ok ? "" : await edit.text());
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const restored = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams("kind=HDRIs"),
  );
  assert.equal(restored.matched, 1);
  assert.deepEqual(restored.assets[0].files?.formats, []);
  assert.equal(restored.assets[0].previews.length, 1);
  assert.equal(restored.assets[0].details.creator, credits.creator);
  assert.equal((await send(bundle, "invalid.png")).status, 400);
});

test("an explicit HDRI choice overrides a material-like filename in the gallery and thumbnail worker", async (t) => {
  const { send, gallery, get } = await setup(t);
  const main = new File(
    [
      "#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n",
      new Uint8Array([255, 0, 0, 128, 0, 255, 0, 128]),
    ],
    "Sun_glow.hdr",
  );
  const bundle = importBody(
    credits,
    main,
    [],
    [],
    undefined,
    undefined,
    [],
    undefined,
    true,
  );
  const response = await send(bundle, main.name);
  assert.equal(response.status, 201);
  const [asset] = (await gallery("kind=HDRIs")).assets;
  const url = assetArt(asset);
  assert.ok(url?.includes("hdri=1"));
  const preview = await get(url!);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("content-type"), "image/webp");
});

test("displacement uses a separate lossless preview even when a gallery thumbnail is cached", async (t) => {
  const { root, get, gallery, tmp } = await setup(t);
  const path = "Stone_Displacement.png";
  await writeFile(join(root, path), png);
  await gallery("refresh=1");
  const load = async (url: string) => {
    const response = await get(url);
    assert.equal(response.status, 200);
    return Buffer.from(await response.arrayBuffer());
  };
  const card = await load(thumbnailUrl(path));
  const url = thumbnailUrl(path, "displacement");
  const map = await load(url);
  assert.equal(map.toString("ascii", 12, 16), "VP8L");
  assert.equal(imageSize(map).width, 66);
  assert.deepEqual(await load(thumbnailUrl(path)), card);
  assert.deepEqual(await readFile(join(root, path)), png);
  await rename(root, join(tmp, "Away"));
  await gallery("refresh=1");
  assert.deepEqual(await load(url), map);
});

test("tone-mapped roles reference a single file through edits, offline transfers and fresh scans", async (t) => {
  const { base, send, root, gallery, get, catalog, library } = await setup(t);
  const main = new File(["light"], "Dawn.exr");
  const display = new File([png], "Dawn.png");
  const other = new File([png], "Dawn_LDR.png");
  function pack(names: string[]) {
    return importBody(
      credits,
      main,
      [display, other],
      [],
      terms,
      undefined,
      [],
      undefined,
      true,
      names,
    );
  }
  for (const invalid of [
    ["missing.png"],
    [display.name, display.name],
    ["../Dawn.png"],
    [main.name],
  ]) {
    assert.equal((await send(pack(invalid), main.name)).status, 400);
  }
  const result = await send(pack([display.name]), main.name);
  assert.equal(result.status, 201);
  const { path } = await result.json();
  const [asset] = (await gallery("kind=HDRIs&refresh=1")).assets;
  const [tone, alt] = asset.files!.formats;
  assert.deepEqual(asset.files?.toneMapped, [tone]);
  assert.deepEqual(await readFile(join(root, tone)), png);
  const preview = await get(thumbnailUrl(tone, "tonemapped"));
  assert.equal(preview.status, 200);
  assert.equal(imageSize(Buffer.from(await preview.arrayBuffer())).width, 66);
  await transfer(
    catalog,
    library,
    { kind: "variant", path, variant: tone },
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(
    library.drive!.copies.paths(),
    new Set([tone, asset.files!.licenseFile!]),
  );
  const { load, save } = fileEditor(base, library, path);
  const { files, items, version } = await load();
  assert.deepEqual(files.toneMapped, [display.name]);
  assert.equal(items.length, 4);
  const edit = await save({
    version,
    files: {
      formats: files.formats,
      licenseFile: files.licenseFile,
      toneMapped: [other.name],
    },
    sources: items.map((item: { path: string }) => item.path),
  });
  assert.equal(edit.status, 200, edit.ok ? "" : await edit.text());
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const page = await fresh.gallery(
    await Library.open(root),
    new URLSearchParams("kind=HDRIs"),
  );
  assert.equal(page.total, 1);
  assert.deepEqual(page.assets[0].files?.toneMapped, [alt]);
  assert.deepEqual(page.assets[0].files?.formats, [tone, alt]);
});
