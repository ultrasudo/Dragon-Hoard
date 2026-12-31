import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { manifestHeader } from "../src/assetFiles";
import { postAssetFiles, type UploadProgress } from "../src/upload";

// Control the browser's upload and response events independently. The NAS
// can still be writing files after the last byte has left the browser.
function browser(t: TestContext) {
  class Request {
    headers = new Headers();
    upload = {
      onprogress: (_event: { loaded: number }) => {},
      onload: () => {},
    };
    body?: Blob;
    status = 201;
    responseText = '{"path":"Tree.fbx"}';
    onload = () => {};
    onerror = () => {};
    onabort = () => {};
    onloadend = () => {};
    open(method: string, url: string) {
      assert.equal(method, "POST");
      assert.equal(url, "/api/import");
    }
    setRequestHeader(key: string, value: string) {
      this.headers.set(key, value);
    }
    send(body: Blob) {
      this.body = body;
    }
    abort() {
      this.onabort();
      this.onloadend();
    }
  }
  const request = new Request();
  const original = Object.getOwnPropertyDescriptor(
    globalThis,
    "XMLHttpRequest",
  );
  Object.defineProperty(globalThis, "XMLHttpRequest", {
    configurable: true,
    value: class {
      constructor() {
        return request;
      }
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "XMLHttpRequest", original);
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
  return request;
}

test("a bundled upload reports only file bytes and waits for the library response", async (t) => {
  const xhr = browser(t);
  const body = new Blob(["header", "mesh", "textures"]);
  const updates: UploadProgress[] = [];
  const pending = postAssetFiles("/api/import", "library", body, {
    manifestSize: 6,
    onProgress: (value) => updates.push(value),
  });
  assert.equal(xhr.body, body);
  assert.equal(xhr.headers.get("x-hoard-library"), "library");
  assert.equal(xhr.headers.get("content-type"), "application/octet-stream");
  assert.equal(xhr.headers.get(manifestHeader), "6");
  assert.deepEqual(updates.at(-1), { loaded: 0, total: 12 });
  xhr.upload.onprogress({ loaded: 3 });
  assert.deepEqual(updates.at(-1), { loaded: 0, total: 12 });
  xhr.upload.onprogress({ loaded: 10 });
  assert.deepEqual(updates.at(-1), { loaded: 4, total: 12 });
  xhr.upload.onload();
  assert.deepEqual(updates.at(-1), { loaded: 12, total: 12 });
  xhr.status = 409;
  xhr.responseText = "File already exists.";
  xhr.onload();
  const response = await pending;
  assert.equal(response.status, 409);
  assert.equal(await response.text(), xhr.responseText);
});

test("a single file upload can be stopped and retried from zero", async (t) => {
  const xhr = browser(t);
  const controller = new AbortController();
  const file = new File(["abcdef"], "mesh.obj");
  const updates: UploadProgress[] = [];
  const onProgress = (value: UploadProgress) => updates.push(value);
  const first = postAssetFiles("/api/import", "library", file, {
    signal: controller.signal,
    onProgress,
  });
  assert.equal(xhr.headers.has(manifestHeader), false);
  xhr.upload.onprogress({ loaded: 4 });
  assert.deepEqual(updates.at(-1), { loaded: 4, total: 6 });
  controller.abort();
  await assert.rejects(first, { name: "AbortError" });
  const retry = postAssetFiles("/api/import", "library", file, { onProgress });
  assert.deepEqual(updates.at(-1), { loaded: 0, total: 6 });
  xhr.onload();
  assert.deepEqual(await (await retry).json(), { path: "Tree.fbx" });
});

test("an inbox-only import has no upload bytes and reports a lost connection", async (t) => {
  const xhr = browser(t);
  const body = new Blob(["manifest"]);
  const pending = postAssetFiles("/api/import", "library", body, {
    manifestSize: body.size,
    onProgress: (value) => assert.deepEqual(value, { loaded: 0, total: 0 }),
  });
  xhr.upload.onload();
  xhr.onerror();
  await assert.rejects(pending, /connection/);
});
