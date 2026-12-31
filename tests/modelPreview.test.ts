import assert from "node:assert/strict";
import { test } from "node:test";
import { Box3, PerspectiveCamera, Vector3 } from "three";
import {
  parseModel,
  previewCamera,
  resourcePath,
  resizeCamera,
} from "../src/modelPreview";

const samples = {
  obj: "v 0 0 0\nv 2 0 0\nv 0 1 0\nf 1 2 3\n",
  ply: "ply\nformat ascii 1.0\nelement vertex 3\nproperty float x\nproperty float y\nproperty float z\nelement face 1\nproperty list uchar int vertex_indices\nend_header\n0 0 0\n2 0 0\n0 1 0\n3 0 1 2\n",
  stl: "solid sample\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 2 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid sample\n",
  fbx: '; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 7400\n}\nObjects:  {\n\tGeometry: 1, "Geometry::Sample", "Mesh" {\n\t\tVertices: *9 {\n\t\t\ta: 0,0,0,2,0,0,0,1,0\n\t\t}\n\t\tPolygonVertexIndex: *3 {\n\t\t\ta: 0,1,-3\n\t\t}\n\t}\n\tModel: 2, "Model::Sample", "Mesh" {\n\t\tVersion: 232\n\t}\n}\nConnections:  {\n\tC: "OO",1,2\n\tC: "OO",2,0\n}\n',
};
const encode = (text: string) => new TextEncoder().encode(text).buffer;
const signal = new AbortController().signal;

for (const [type, source] of Object.entries(samples)) {
  test("reads " + type + " geometry with the expected bounds", async () => {
    const model = await parseModel(encode(source), "mesh." + type, [], signal);
    const box = new Box3().setFromObject(model);
    assert.deepEqual(box.getSize(new Vector3()).toArray(), [2, 1, 0]);
  });
}

const mesh = {
  asset: { version: "2.0" },
  buffers: [{ uri: "Mesh%20A.bin", byteLength: 36 }],
  bufferViews: [{ buffer: 0, byteLength: 36 }],
  accessors: [
    {
      bufferView: 0,
      componentType: 5126,
      count: 3,
      type: "VEC3",
      min: [0, 0, 0],
      max: [2, 1, 0],
    },
  ],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  nodes: [{ mesh: 0 }],
  scenes: [{ nodes: [0] }],
  scene: 0,
};
const bytes = new Float32Array([0, 0, 0, 2, 0, 0, 0, 1, 0]);

test("self-contained GLB and VRM containers still load without external resources", async () => {
  const json = JSON.stringify({
    ...mesh,
    buffers: [{ byteLength: bytes.byteLength }],
  });
  const text = encode(json.padEnd(Math.ceil(json.length / 4) * 4));
  const buffer = new ArrayBuffer(28 + text.byteLength + bytes.byteLength);
  new Uint32Array(buffer, 0, 5).set([
    0x46546c67,
    2,
    buffer.byteLength,
    text.byteLength,
    0x4e4f534a,
  ]);
  new Uint8Array(buffer, 20, text.byteLength).set(new Uint8Array(text));
  new Uint32Array(buffer, 20 + text.byteLength, 2).set([
    bytes.byteLength,
    0x004e4942,
  ]);
  new Float32Array(buffer, 28 + text.byteLength).set(bytes);
  for (const type of ["glb", "vrm"]) {
    const model = await parseModel(buffer, "Sample." + type, [], signal);
    assert.deepEqual(new Box3().setFromObject(model).max.toArray(), [2, 1, 0]);
  }
});

test("glTF reads a relative buffer from the selected material set", async (t) => {
  const source = encode(JSON.stringify(mesh));
  const original = globalThis.fetch;
  // Node lacks the DOM progress event used internally by Three's FileLoader.
  Object.defineProperty(globalThis, "ProgressEvent", {
    value: Event,
    configurable: true,
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "ProgressEvent");
  });
  const requests: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      if (input instanceof Request && input.url.startsWith("blob:"))
        return original(input);
      requests.push(String(input));
      const headers = { "content-length": "36" };
      if (init?.method === "HEAD") return new Response(null, { headers });
      return new Response(bytes, {
        status: 206,
        headers: { ...headers, "content-range": "bytes 0-35/36" },
      });
    },
  );
  const model = await parseModel(
    source,
    "Art/Scene.gltf",
    [{ name: "Mesh A.bin", path: "Art/Materials/High/Mesh A.bin" }],
    signal,
  );
  assert.deepEqual(
    requests,
    Array(2).fill("/api/file?path=Art%2FMaterials%2FHigh%2FMesh+A.bin"),
  );
  assert.deepEqual(new Box3().setFromObject(model).max.toArray(), [2, 1, 0]);
});

test("model references stay inside the asset folder and malformed files fail cleanly", async () => {
  assert.equal(
    resourcePath("Scene/Model.gltf", "./textures/a%20b.png", []),
    "Scene/textures/a b.png",
  );
  for (const uri of [
    "http://example.com/a.bin",
    "//outside/a.bin",
    "/root",
    "../other",
    "%2e%2e/file",
    "C:\\file",
    "bad%00file",
    ".hidden",
    "bad?token=test",
  ]) {
    assert.throws(() => resourcePath("Scene/Model.gltf", uri, []));
  }
  await assert.rejects(
    parseModel(new Uint8Array(128).fill(65).buffer, "bad.stl", [], signal),
    /Incomplete STL/,
  );
  await assert.rejects(parseModel(encode("invalid"), "bad.gltf", [], signal));
  await assert.rejects(
    parseModel(encode(samples.obj), "mesh.obj", [], AbortSignal.abort()),
    { name: "AbortError" },
  );
});

test("interactive previews fit the full model in a portrait, square or landscape frame", () => {
  for (const [width, height, aspect] of [
    [1, 10, 0.5],
    [2, 2, 1],
    [10, 1, 2],
  ]) {
    const half = new Vector3(width / 2, height / 2, 1);
    const box = new Box3(half.clone().negate(), half);
    const camera = previewCamera(box);
    assert.equal(camera.aspect, aspect);
    camera.updateMatrixWorld();
    let occupied = 0;
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) {
          const projected = new Vector3(x, y, z).project(camera);
          assert.ok(Math.abs(projected.z) < 1);
          occupied = Math.max(
            occupied,
            Math.abs(projected.x),
            Math.abs(projected.y),
          );
        }
    assert.ok(occupied > 0.75 && occupied < 0.96);
  }
});

test("resizing the model view preserves the user's orbit and pan and restores zoom", () => {
  const camera = new PerspectiveCamera(45, 1.5);
  const target = new Vector3(1, 2, 3);
  camera.position.set(5, 4, -1);
  camera.lookAt(target);
  const orientation = camera.quaternion.clone();
  resizeCamera(camera, target, 0.5);
  assert.deepEqual(camera.position.toArray(), [9, 6, -5]);
  assert.deepEqual(target.toArray(), [1, 2, 3]);
  assert.ok(camera.quaternion.equals(orientation));
  resizeCamera(camera, target, 1.5);
  assert.deepEqual(camera.position.toArray(), [5, 4, -1]);
});

test("capturing a portrait view draws at preview resolution then restores the live canvas before encoding finishes", async () => {
  const { captureView } = await import("../src/modelPreview");
  const draws: number[][] = [];
  let finish: BlobCallback | undefined;
  const canvas = {
    width: 180,
    height: 360,
    toBlob(callback: BlobCallback, type?: string) {
      assert.equal(type, "image/png");
      finish = callback;
    },
  };
  const draw = (width: number, height: number) => {
    draws.push([width, height]);
  };
  const saved = captureView(canvas, draw);
  assert.deepEqual(draws, [
    [640, 1280],
    [180, 360],
  ]);
  const png = new Blob(["frame"]);
  finish!(png);
  assert.equal(await saved, png);
  await assert.rejects(
    captureView(
      {
        ...canvas,
        toBlob: () => {
          throw Error("Could not encode");
        },
      },
      draw,
    ),
    /Could not encode/,
  );
  assert.deepEqual(draws.at(-1), [180, 360]);
});
