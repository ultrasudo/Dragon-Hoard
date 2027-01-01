import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, rm, readFile, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Catalog } from "../src/catalog";
import { Library } from "../src/library";
import { createApp } from "../src/http";
import { transfer } from "../src/transfer";
import { Synology } from "../src/synology";
import { shareRender } from "../src/sharedPreviews";

const location = {
  address: "https://files.example.test:5001",
  folder: "/Assets/Game Art",
  account: "artist",
};
const auth = { password: "test-only-secret", otp: "012345" };
const ok = (data: unknown) => Response.json({ success: true, data });
const fail = (code: number) =>
  Response.json({ success: false, error: { code } });

function station(address = location.address) {
  const files = new Map<string, Buffer>([
    ["Tree/Tree.obj", Buffer.from("mesh data")],
    ["Tree/Formats/Oak.fbx", Buffer.from("alternate")],
    [
      "Tree/Tree.obj.dragon-hoard.json",
      Buffer.from(
        JSON.stringify({
          version: 1,
          creator: "Studio",
          source: "Store",
          license: "Commercial",
          tags: ["trees"],
          files: { formats: ["Oak.fbx"], previews: [] },
        }),
      ),
    ],
    ["Read me.txt", Buffer.from("hello world")],
  ]);
  const state = {
    connected: true,
    expired: false,
    ignoreRange: false,
    downloads: [] as string[],
    logouts: 0,
    failUpload: "",
    disconnectAt: "",
  };
  const info = (path: string, dir = false) => ({
    path: location.folder + "/" + path,
    name: path.split("/").pop(),
    isdir: dir,
    additional: { size: files.get(path)?.length ?? 0, time: { mtime: 123 } },
  });
  const send = async (url: string, options: RequestInit) => {
    const target = new URL(url);
    assert.equal(target.origin, address);
    assert.equal(
      options.redirect,
      options.method === "GET" ? "manual" : "error",
    );
    assert.ok(!url.includes(auth.password) && !url.includes("private-session"));
    if (!state.connected) throw new TypeError("offline");
    if (options.body instanceof FormData) {
      const body = options.body;
      assert.equal(body.get("_sid"), "private-session");
      assert.equal(body.get("api"), "SYNO.FileStation.Upload");
      assert.equal(body.get("method"), "upload");
      assert.equal([...body.keys()].at(-1), "file");
      const upload = body.get("file");
      assert.ok(upload instanceof File);
      if (upload.name === state.failUpload) return fail(115);
      const path = (String(body.get("path")) + "/" + upload.name).slice(
        location.folder.length + 1,
      );
      if (path.endsWith(".dragon-hoard-render-Default.png")) {
        assert.equal(body.get("overwrite"), files.has(path) ? "true" : null);
      } else {
        assert.equal(body.get("overwrite"), null);
        assert.match(path, /^\.hoard-upload-/);
        assert.ok(!files.has(path));
      }
      files.set(path, Buffer.from(await upload.arrayBuffer()));
      return ok({});
    }
    const form =
      options.body instanceof URLSearchParams
        ? options.body
        : target.searchParams;
    const api = form.get("api"),
      method = form.get("method");
    if (api === "SYNO.API.Info")
      return ok({
        "SYNO.API.Auth": { path: "entry.cgi", minVersion: 1, maxVersion: 7 },
        "SYNO.FileStation.List": {
          path: "entry.cgi",
          minVersion: 1,
          maxVersion: 2,
          requestFormat: "JSON",
        },
      });
    if (method === "login") {
      assert.equal(options.method, "POST");
      assert.equal(form.get("account"), location.account);
      if (form.get("passwd") !== auth.password) return fail(400);
      if (form.get("otp_code") !== auth.otp) return fail(403);
      return ok({ sid: "private-session", synotoken: "test-token" });
    }
    assert.equal(form.get("_sid"), "private-session");
    if (method === "logout") {
      state.logouts++;
      return ok({});
    }
    if (state.expired) return fail(106);
    if (method === "list") {
      const parent = JSON.parse(form.get("folder_path")!);
      if (state.disconnectAt === parent) {
        state.connected = false;
        throw new TypeError("offline");
      }
      assert.ok(
        parent === location.folder || parent.startsWith(location.folder + "/"),
      );
      const prefix =
        parent === location.folder
          ? ""
          : parent.slice(location.folder.length + 1) + "/";
      const rows = new Map<string, ReturnType<typeof info>>();
      for (const path of files.keys())
        if (path.startsWith(prefix)) {
          const parts = path.slice(prefix.length).split("/");
          rows.set(parts[0], info(prefix + parts[0], parts.length > 1));
        }
      const offset = Number(form.get("offset"));
      return ok({
        total: rows.size,
        offset,
        files: [...rows.values()].slice(offset, offset + 1),
      });
    }
    const [absolute] = JSON.parse(form.get("path")!);
    assert.ok(absolute.startsWith(location.folder + "/"));
    const path = absolute.slice(location.folder.length + 1);
    if (method === "rename" || method === "delete") {
      assert.match(path, /^\.hoard-upload-[a-f0-9-]+$/);
      const sources = [...files.keys()].filter(
        (k) => k === path || k.startsWith(path + "/"),
      );
      if (method === "rename") {
        const [name] = JSON.parse(form.get("name")!);
        if (
          [...files.keys()].some((k) => k === name || k.startsWith(name + "/"))
        )
          return fail(414);
        for (const k of sources)
          files.set(name + k.slice(path.length), files.get(k)!);
        for (const k of sources) files.delete(k);
        return ok({ files: [info(name, !files.has(name))] });
      }
      for (const k of sources) files.delete(k);
      return ok({});
    }
    const file = files.get(path);
    if (!file) return fail(408);
    if (method === "getinfo") return ok({ files: [info(path)] });
    assert.equal(method, "download");
    if (state.disconnectAt === absolute) {
      state.connected = false;
      throw new TypeError("offline");
    }
    state.downloads.push(path);
    const range = new Headers(options.headers)
      .get("range")
      ?.match(/bytes=(\d+)-(\d+)/);
    if (range && !state.ignoreRange)
      return new Response(
        new Uint8Array(file.subarray(+range[1], +range[2] + 1)),
        {
          status: 206,
          headers: {
            "Content-Range": `bytes ${range[1]}-${range[2]}/${file.length}`,
          },
        },
      );
    return new Response(new Uint8Array(file));
  };
  return { send, state, files };
}

test("Synology validates the DSM location before sending credentials and keeps sessions private", async () => {
  const { send, state } = station();
  for (const change of [
    { address: "ftp://nas:5000" },
    { address: "nas:5000" },
    { address: "http://user:pass@nas:5000" },
    { address: "https://user:pass@nas" },
    { address: "https://nas/path?token=x" },
    { folder: "/Assets/../private" },
    { folder: "/" },
    { folder: "/volume1/Assets" },
  ])
    assert.throws(() => new Synology({ ...location, ...change }, send));
  const dsm = new Synology(location, send);
  await assert.rejects(dsm.login({ ...auth, password: "wrong" }), /password/i);
  await assert.rejects(dsm.login({ ...auth, otp: "" }), /code/i);
  await dsm.login(auth);
  assert.deepEqual(dsm.location, location);
  assert.ok(!JSON.stringify(dsm).includes("private-session"));
  await assert.rejects(dsm.stat("../private"));
  await dsm.logout();
  assert.equal(state.logouts, 1);
  assert.equal(await dsm.available(), false);
});

test("an explicit HTTP address keeps the selected DSM origin through sign-in, downloads and logout", async () => {
  const address = "http://nas:5000";
  const { send, state } = station(address);
  const dsm = new Synology(
    { ...location, address: "HTTP://NAS:5000/webman/index.cgi" },
    send,
  );
  assert.equal(dsm.location.address, address);
  await dsm.login(auth);
  assert.equal(await dsm.available(), true);
  const file = await dsm.open("Read me.txt", new AbortController().signal);
  assert.equal((await file.toArray()).join(""), "hello world");
  await dsm.logout();
  assert.equal(state.logouts, 1);
});

test("pasting a File Station launch URL strips the browser path and query before discovery and saving", async () => {
  const address = "http://nas:5000";
  const { send } = station(address);
  for (const suffix of [
    "/webman/",
    "/?launchApp=SYNO.SDS.App.FileStation3",
    "/webman/index.cgi?launchApp=SYNO.SDS.App.FileStation3&launchParam=private#more",
  ]) {
    const client = new Synology(
      { ...location, address: address + suffix },
      async (url, options) => {
        assert.ok(url.startsWith(address + "/webapi/"));
        assert.doesNotMatch(url, /launchApp|private|#more/);
        return send(url, options);
      },
    );
    assert.equal(client.location.address, address);
    await client.login(auth);
    await client.logout();
  }
});

test("a failed HTTPS connection never retries over HTTP", async () => {
  const attempts: string[] = [];
  const dsm = new Synology(location, async (url) => {
    attempts.push(new URL(url).origin);
    throw new TypeError("connection failed");
  });
  await assert.rejects(dsm.login(auth), /HTTPS/);
  assert.deepEqual(attempts, [location.address]);
});

test("DSM discovery reports a same-host HTTPS redirect without sending credentials or following it", async (t) => {
  const methods: string[] = [];
  const server = createServer((req, res) => {
    methods.push(req.method!);
    res
      .writeHead(302, {
        Location: "https://127.0.0.1:5443/webapi/query.cgi?token=private",
      })
      .end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = new Synology({
    ...location,
    address: "http://127.0.0.1:" + address.port,
  });
  await assert.rejects(client.login(auth), (error: Error) => {
    assert.match(error.message, /https:\/\/127\.0\.0\.1:5443/);
    assert.doesNotMatch(error.message, /private|query.cgi/);
    return true;
  });
  assert.deepEqual(methods, ["GET"]);
});

test("DSM distinguishes name resolution, refused ports and timeouts without exposing raw errors", async () => {
  for (const [code, expected] of [
    ["ENOTFOUND", /hostname/],
    ["ECONNREFUSED", /refused/],
    ["UND_ERR_CONNECT_TIMEOUT", /timed out/],
  ] as const) {
    const dsm = new Synology(location, async () => {
      throw new TypeError("private", { cause: { code } });
    });
    await assert.rejects(dsm.login(auth), (error: Error) => {
      assert.match(error.message, expected);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
  }
});

test("DSM sign-in failures identify account and permission errors separately from bad credentials", async () => {
  const { send } = station();
  for (const [code, reason] of [
    [401, /disabled/],
    [402, /permission/],
    [407, /blocked/],
    [409, /expired/],
    [104, /version/],
  ] as const) {
    const client = new Synology(location, (url, options) =>
      options.method === "GET"
        ? send(url, options)
        : Promise.resolve(fail(code)),
    );
    await assert.rejects(client.login(auth), (error: Error) => {
      assert.match(error.message, reason);
      assert.ok(error.message.includes(String(code)));
      return true;
    });
  }
});

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "hoard-synology-"));
  const host = station();
  const dsm = new Synology(location, host.send);
  await dsm.login(auth);
  const library = Library.synology(dsm, root);
  const catalog = new Catalog(join(root, "catalog.sqlite"));
  const server = createApp(() => library, "Bearer test", catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(async () => {
    server.close();
    catalog.close();
    library.drive!.close();
    await rm(root, { recursive: true, force: true });
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const request = (url: string, options: RequestInit = {}) =>
    fetch("http://127.0.0.1:" + addr.port + url, {
      ...options,
      headers: {
        authorization: "Bearer test",
        "x-hoard-library": library.id,
        ...options.headers,
      },
    });
  const gallery = (query = "") =>
    catalog.gallery(library, new URLSearchParams(query));
  return { ...host, root, library, catalog, dsm, request, gallery };
}

test("File Station shares Blender previews and reads them without a local scene", async (t) => {
  const { library, request, files, gallery, state } = await setup(t);
  const path = "Model/Scene.blend";
  files.set(path, Buffer.from("scene"));
  const signal = new AbortController().signal;
  await gallery();
  for (const [index, name] of ["update", "library"].entries()) {
    const image = await readFile("docs/screenshots/" + name + ".png");
    await shareRender(
      library,
      path,
      { quality: "", image, missing: 0, names: [] },
      index === 1,
      signal,
    );
    const response = await request(
      "/api/blend?" + new URLSearchParams({ path, id: library.id, cached: "" }),
    );
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), image);
  }
  assert.ok(!state.downloads.includes(path));
});

test("a File Station library pages through folders, restores sidecars, and streams only requested assets", async (t) => {
  const { state, request, gallery } = await setup(t);
  const data = await gallery("q=Studio");
  assert.equal(data.total, 2);
  assert.equal(data.matched, 1);
  assert.deepEqual(data.assets[0].files?.formats, ["Tree/Formats/Oak.fbx"]);
  assert.deepEqual(data.assets[0].tags, ["trees"]);
  assert.deepEqual(state.downloads, ["Tree/Tree.obj.dragon-hoard.json"]);
  const file = "/api/file?path=Read%20me.txt";
  const head = await request(file, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), "11");
  assert.equal(state.downloads.length, 1);
  for (const ignoreRange of [false, true]) {
    state.ignoreRange = ignoreRange;
    const res = await request(file, { headers: { range: "bytes=3-6" } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("content-range"), "bytes 3-6/11");
    assert.equal(await res.text(), "lo w");
  }
  assert.equal((await request("/api/file?path=..%2Fsecret")).status, 404);
  assert.equal(
    (
      await request("/api/asset-files?path=Tree/Tree.obj&action=delete", {
        method: "POST",
      })
    ).status,
    403,
  );
  state.expired = true;
  assert.equal(
    (await (await request("/api/drive/status")).json()).online,
    false,
  );
  assert.equal((await gallery("refresh=1")).total, 2);
});

test("DSM offline copies survive loss of Twingate and preserve local edits", async (t) => {
  const { catalog, library, root, state, request, gallery, files, send } =
    await setup(t);
  await gallery();
  const signal = new AbortController().signal;
  await transfer(
    catalog,
    library,
    { kind: "asset", path: "Tree/Tree.obj" },
    signal,
    () => {},
  );
  assert.equal(library.drive!.copies.paths().size, 2);
  state.connected = false;
  assert.equal((await gallery("refresh=1")).drive?.online, false);
  assert.equal(
    await (await request("/api/file?path=Tree/Tree.obj")).text(),
    "mesh data",
  );
  const restored = Library.synology(new Synology(location, send), root);
  t.after(() => restored.drive!.close());
  assert.equal(
    (await catalog.gallery(restored, new URLSearchParams("view=local")))
      .matched,
    1,
  );
  const local = await library.drive!.copies.find("Tree/Tree.obj");
  await writeFile(local!, "edited locally");
  files.set("Tree/Tree.obj", Buffer.from("updated original"));
  state.connected = true;
  await assert.rejects(
    transfer(catalog, library, { kind: "sync" }, signal, () => {}),
    /edits/,
  );
  assert.equal(await readFile(local!, "utf8"), "edited locally");
});

test("new File Station imports publish complete groups, keep licenses and refuse existing names", async (t) => {
  const { gallery, files, request, root } = await setup(t);
  await gallery();
  const loose = () =>
    request("/api/import?name=music.txt", { method: "POST", body: "notes" });
  assert.equal((await loose()).status, 201);
  assert.equal(files.get("music.txt")?.toString(), "notes");
  assert.equal((await loose()).status, 409);
  const bundle = async (name: string, licenseFrom?: string) => {
    const prefix = JSON.stringify({
      creator: "Example",
      source: "Studio",
      license: "Personal",
      licenseFrom,
      files: { formats: ["rock.glb"], previews: [], licenseFile: "terms.txt" },
      sizes: licenseFrom ? [4, 3] : [4, 3, 5],
    });
    return request("/api/import?name=" + name, {
      method: "POST",
      headers: { "x-hoard-manifest-size": String(prefix.length) },
      body: prefix + "meshglb" + (licenseFrom ? "" : "terms"),
    });
  };
  const result = await bundle("Rock.fbx");
  assert.equal(result.status, 201, await result.text());
  assert.equal(files.get("Rock/Rock.fbx")?.toString(), "mesh");
  assert.equal(files.get("Rock/Formats/rock.glb")?.toString(), "glb");
  assert.equal(files.get("Rock/License/terms.txt")?.toString(), "terms");
  assert.equal((await gallery("q=Example")).matched, 1);
  assert.equal((await bundle("Rock.obj")).status, 409);
  assert.equal((await bundle("Pebble.obj", "Rock/Rock.fbx")).status, 201);
  assert.equal(files.get("Pebble/License/terms.txt")?.toString(), "terms");
  assert.deepEqual(await readdir(join(root, "SynologyStaging")), []);
});

test("failed File Station uploads leave originals intact and never publish a partial group", async (t) => {
  const { gallery, files, request, state } = await setup(t);
  await gallery();
  const before = new Map(files);
  state.failUpload = "sample.obj";
  const prefix = JSON.stringify({
    creator: "Example",
    source: "",
    license: "",
    files: { formats: ["alt.glb"], previews: [] },
    sizes: [4, 3],
  });
  const result = await request("/api/import?name=sample.obj", {
    method: "POST",
    headers: { "x-hoard-manifest-size": String(prefix.length) },
    body: prefix + "meshglb",
  });
  assert.equal(result.status, 403, await result.clone().text());
  assert.match(await result.text(), /File Station denied access/);
  assert.deepEqual(files, before);
});

test("a lost connection during a scan preserves the complete File Station index until a successful rescan", async (t) => {
  const { gallery, state, files, root, catalog, send } = await setup(t);
  const before = await gallery();
  assert.equal(before.total, 2);
  files.set("new.txt", Buffer.from("new file"));
  state.disconnectAt = location.folder + "/Tree";
  const offline = await gallery("refresh=1");
  assert.equal(offline.drive?.online, false);
  assert.equal(offline.total, 2);
  state.connected = true;
  state.disconnectAt = "";
  const client = new Synology(location, send);
  await client.login(auth);
  const reopened = Library.synology(client, root);
  t.after(() => reopened.drive!.close());
  const cached = await catalog.gallery(reopened, new URLSearchParams());
  assert.equal(cached.total, 2);
  assert.equal(cached.drive?.online, true);
  assert.deepEqual(state.downloads, ["Tree/Tree.obj.dragon-hoard.json"]);
  const fresh = await catalog.gallery(
    reopened,
    new URLSearchParams("refresh=1"),
  );
  assert.equal(fresh.total, 3);
  assert.equal(
    fresh.assets.find((item) => item.path === "Tree/Tree.obj")?.details.creator,
    "Studio",
  );
});

test("a failed first scan never saves a partial File Station index", async (t) => {
  const { gallery, state } = await setup(t);
  state.disconnectAt = location.folder + "/Tree";
  const failed = await gallery();
  assert.equal(failed.drive?.online, false);
  assert.equal(failed.drive?.scannedAt, 0);
  assert.equal(failed.total, 0);
  state.connected = true;
  state.disconnectAt = "";
  assert.equal((await gallery("refresh=1")).total, 2);
});

test("a lost connection while reading metadata never replaces the last good snapshot", async (t) => {
  const { gallery, state, files } = await setup(t);
  const snapshot = await gallery();
  files.set("new.txt", Buffer.from("New asset"));
  state.disconnectAt = location.folder + "/Tree/Tree.obj.dragon-hoard.json";
  const failed = await gallery("refresh=1");
  assert.equal(failed.drive?.online, false);
  assert.equal(failed.drive?.scannedAt, snapshot.drive?.scannedAt);
  assert.equal(failed.total, snapshot.total);
  assert.equal(
    failed.assets.find((asset) => asset.path === "Tree/Tree.obj")?.details
      .storage,
    "synced",
  );
});

test("material comparisons read the File Station original without granting edit access", async (t) => {
  const { files, request, state, gallery } = await setup(t);
  const path = "Rock/Rock.sbs";
  files.set(path, Buffer.from("abc"));
  files.set(
    path + ".dragon-hoard.json",
    Buffer.from(
      JSON.stringify({
        version: 1,
        creator: "",
        source: "",
        license: "",
        tags: [],
        files: {
          formats: [],
          previews: [],
          model: {
            variants: [{ name: "Rock.sbs", format: "SBS", quality: "Default" }],
            materials: [],
          },
        },
      }),
    ),
  );
  await gallery();
  state.downloads.length = 0;
  const response = await request("/api/material-check?folder=Rock");
  assert.equal(response.status, 200, response.ok ? "" : await response.text());
  const stored = await response.json();
  assert.equal(stored.version, undefined);
  assert.deepEqual(stored.hashes, {
    [path]: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
  assert.deepEqual(state.downloads, [path]);
  assert.equal(
    (
      await request("/api/asset-files?path=" + path + "&action=save", {
        method: "POST",
      })
    ).status,
    403,
  );
});

test("File Station can release one format and requires a reachable NAS original", async (t) => {
  const { catalog, library, state, files, gallery } = await setup(t);
  const path = "Tree/Tree.obj";
  const file = "Tree/Formats/Oak.fbx";
  const original = files.get(file);
  assert.ok(original);
  const signal = new AbortController().signal;
  await transfer(catalog, library, { kind: "asset", path }, signal, () => {});
  const free = () =>
    transfer(
      catalog,
      library,
      { kind: "free-file", path, file },
      signal,
      () => {},
    );
  state.connected = false;
  await assert.rejects(free(), /Reconnect|original/);
  assert.equal(library.drive!.copies.paths().size, 2);
  state.connected = true;
  await gallery("refresh=1");
  assert.equal(await free(), 1);
  assert.deepEqual(library.drive!.copies.paths(), new Set([path]));
  assert.deepEqual(files.get(file), original);
  const [asset] = (await gallery("view=local")).assets;
  assert.deepEqual(asset.localFiles, [path]);
  assert.equal(asset.partialCopy?.total, 2);
});

test("File Station package inspection uses bounded range reads without caching the asset", async (t) => {
  const { request, library, dsm, files, state, gallery } = await setup(t);
  await gallery();
  state.downloads.length = 0;
  const path = "SK_Tree.uasset";
  files.set(path, Buffer.alloc(50000));
  const response = await request(
    "/api/unreal-type?" + new URLSearchParams({ library: library.id, path }),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).source, "filename");
  assert.deepEqual(state.downloads, [path]);
  assert.equal(library.drive!.copies.paths().size, 0);
  state.ignoreRange = true;
  await assert.rejects(
    dsm.open(path, new AbortController().signal, {
      start: 40000,
      end: 41000,
      requireSeek: true,
    }),
    /requested offset/,
  );
});
