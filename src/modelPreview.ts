import {
  DoubleSide,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Vector3,
  type Box3,
  type BufferGeometry,
  type Object3D,
} from "three";
import { fileUrl } from "./api";
import { readPrefix } from "./fileContents";
import { extension, mediaType } from "./formats";
import { inlineLimit } from "./limits";

export type LinkedFile = { name: string; path: string };

export interface ModelView {
  snapshot: () => Promise<Blob>;
}

export async function captureView(
  canvas: Pick<HTMLCanvasElement, "width" | "height" | "toBlob">,
  draw: (width: number, height: number) => void,
) {
  const { width, height } = canvas;
  if (!width || !height) throw new Error("Wait for the model to load.");
  const scale = 1280 / Math.max(width, height);
  try {
    draw(
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
    );
    // toBlob takes its snapshot synchronously. Restore the canvas immediately
    // so the viewer stays interactive while the PNG is encoded.
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (image) =>
          image
            ? resolve(image)
            : reject(new Error("Could not capture this view.")),
        "image/png",
      );
    });
  } finally {
    draw(width, height);
  }
}

// The orbit target is the model's center. Measure the bounds from the initial
// viewing angle once, so orbiting never changes the shape of the viewport.
export function previewCamera(box: Box3) {
  const radius = box.getSize(new Vector3()).length() / 2 || 1;
  if (box.isEmpty() || !Number.isFinite(radius))
    throw new Error("No visible geometry");
  const camera = new PerspectiveCamera(45, 1, radius / 100, radius * 100);
  camera.position.set(1, 0.7, 2.7);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const { x, y, z } = box
    .clone()
    .applyMatrix4(camera.matrixWorldInverse)
    .getSize(new Vector3());
  if (Math.min(x, y) < 0.9 * Math.max(x, y))
    camera.aspect = Math.max(0.5, Math.min(2, x / y));

  // Fit both dimensions at the nearest face, leaving room around the edges.
  const height = Math.max(y, x / camera.aspect);
  const halfFov = (camera.fov * Math.PI) / 360;
  camera.position.setLength(
    z / 2 + (1.1 * height) / (2 * Math.tan(halfFov)) || 3,
  );
  camera.updateProjectionMatrix();
  return camera;
}

// Fit the narrower dimension without resetting orbit, pan or zoom.
export function resizeCamera(
  camera: PerspectiveCamera,
  target: Vector3,
  aspect: number,
) {
  const scale = Math.min(1, camera.aspect) / Math.min(1, aspect);
  camera.position.sub(target).multiplyScalar(scale).add(target);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
}

export function resourcePath(
  asset: string,
  uri: string,
  materials: LinkedFile[],
) {
  const path = decodeURIComponent(uri).replace(/^(\.\/)+/, "");
  if (
    /[\\:?#\x00-\x1f]/.test(path) ||
    path.split("/").some((part) => !part || part.startsWith("."))
  )
    throw new Error("Use library-relative model resources.");
  const match = materials.find((m) => m.name === path);
  return match?.path ?? asset.slice(0, asset.lastIndexOf("/") + 1) + path;
}

// Resolve only glTF image and buffer references. All reads go through the
// library API, so path restrictions, offline selection and byte limits apply.
async function linkResources(
  data: ArrayBuffer,
  path: string,
  materials: LinkedFile[],
  urls: Map<string, string>,
  signal: AbortSignal,
) {
  const text = new TextDecoder().decode(data);
  const doc = JSON.parse(text);
  let remaining = inlineLimit - data.byteLength;
  for (const item of [...(doc.buffers ?? []), ...(doc.images ?? [])]) {
    const uri = item.uri;
    if (uri === undefined || /^data:/i.test(uri) || urls.has(uri)) continue;
    if (typeof uri !== "string" || urls.size >= 64)
      throw new Error("Invalid resource list");
    const linked = resourcePath(path, uri, materials);
    const url = fileUrl(linked);
    const meta = await fetch(url, { method: "HEAD", signal });
    const size = Number(meta.headers.get("content-length"));
    if (
      !meta.ok ||
      !Number.isSafeInteger(size) ||
      size <= 0 ||
      size > remaining
    )
      throw new Error("Missing or oversized resource");
    remaining -= size;
    const bytes = await readPrefix(url, size, size, signal);
    const blob = new Blob([bytes], { type: mediaType(linked) });
    urls.set(uri, URL.createObjectURL(blob));
  }
  return text;
}

function surface(geometry: BufferGeometry, cloud: boolean) {
  const vertexColors = geometry.hasAttribute("color");
  if (cloud)
    return new Points(
      geometry,
      new PointsMaterial({ vertexColors, size: 2, sizeAttenuation: false }),
    );
  if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
  return new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors, side: DoubleSide }),
  );
}

export async function parseModel(
  data: ArrayBuffer,
  path: string,
  materials: LinkedFile[],
  signal: AbortSignal,
): Promise<Object3D> {
  const type = extension(path);
  signal.throwIfAborted();
  if (type === "obj") {
    const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
    return new OBJLoader().parse(new TextDecoder().decode(data));
  }
  if (type === "stl") {
    // STLLoader allocates its arrays from the declared triangle count.
    // Check binary lengths before parsing truncated or mislabeled files.
    const header = new TextDecoder("latin1").decode(data.slice(0, 9));
    if (
      data.byteLength < 84 ||
      (!header.includes("solid") &&
        84 + new DataView(data).getUint32(80, true) * 50 > data.byteLength)
    )
      throw new Error("Incomplete STL");
    const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
    return surface(new STLLoader().parse(data), false);
  }
  if (type === "ply") {
    const { PLYLoader } = await import("three/addons/loaders/PLYLoader.js");
    const geometry = new PLYLoader().parse(data);
    return surface(geometry, !geometry.getIndex());
  }

  const manager = new LoadingManager();
  const urls = new Map<string, string>();
  manager.setURLModifier((uri) => {
    const linked = urls.get(uri);
    if (linked) return linked;
    if (/^(blob:|data:)/i.test(uri)) return uri;
    throw new Error("External references are disabled.");
  });
  if (type === "fbx") {
    const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
    return new FBXLoader(manager).parse(data, "");
  }
  try {
    const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
    const input =
      type === "gltf"
        ? await linkResources(data, path, materials, urls, signal)
        : data;
    signal.throwIfAborted();
    return (await new GLTFLoader(manager).parseAsync(input, "")).scene;
  } finally {
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }
}
