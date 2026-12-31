import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { once } from "node:events";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Catalog } from "../src/catalog";
import { Library } from "../src/library";
import { createApp } from "../src/http";
import { transfer } from "../src/transfer";
import { Synology } from "../src/synology";

const location = {
  address: "https://files.example.test:5001",
  folder: "/Assets/Game Art",
  account: "artist",
};
const auth = { password: "test-only-secret", otp: "012345" };
const ok = (data: unknown) => Response.json({ success: true, data });
const fail = (code: number) =>
  Response.json({ success: false, error: { code } });

function station() {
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
  };
  const info = (path: string, dir = false) => ({
    path: location.folder + "/" + path,
    name: path.split("/").pop(),
    isdir: dir,
    additional: { size: files.get(path)?.length ?? 0, time: { mtime: 123 } },
  });
  const send = async (url: string, options: RequestInit) => {
    const target = new URL(url);
    assert.equal(target.origin, location.address);
    assert.equal(options.redirect, "error");
    assert.ok(!url.includes(auth.password) && !url.includes("private-session"));
    if (!state.connected) throw new TypeError("offline");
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
    const file = files.get(path);
    if (!file) return fail(408);
    if (method === "getinfo") return ok({ files: [info(path)] });
    assert.equal(method, "download");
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
    { address: "http://nas:5000" },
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
