import { memo, useEffect, useRef } from "react";
import {
  Box3,
  HemisphereLight,
  Mesh,
  PerspectiveCamera,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { fileUrl } from "./api";
import { readPrefix } from "./fileContents";
import { inlineLimit } from "./limits";
import {
  captureView,
  parseModel,
  resizeCamera,
  type LinkedFile,
  type ModelView,
} from "./modelPreview";

function dispose(model: Object3D) {
  model.traverse((node) => {
    const mesh = node as Mesh;
    mesh.geometry?.dispose();
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        if (value instanceof Texture) value.dispose();
      }
      material.dispose();
    }
  });
}

function view(
  container: HTMLDivElement,
  renderer: WebGLRenderer,
  model: Object3D,
  onReady: (view?: ModelView) => void,
) {
  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.01, 100);
  const box = new Box3().setFromObject(model);
  const radius = box.getSize(new Vector3()).length() / 2 || 1;
  if (box.isEmpty() || !Number.isFinite(radius))
    throw new Error("No visible geometry");
  model.position.sub(box.getCenter(new Vector3()));
  scene.add(model, new HemisphereLight(0xffffff, 0x888899, 2.8));
  container.append(renderer.domElement);
  camera.position.set(1, 0.7, 2.7).multiplyScalar(radius);
  camera.near = radius / 100;
  camera.far = radius * 100;
  const controls = new OrbitControls(camera, renderer.domElement);
  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  const current = {
    snapshot: () =>
      captureView(renderer.domElement, (w, h) => {
        renderer.setSize(w, h, false);
        draw();
      }),
  };
  const observer = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h);
    resizeCamera(camera, controls.target, w / h);
    controls.update();
    draw();
    onReady(current);
  });
  observer.observe(container);
  return () => {
    onReady(undefined);
    observer.disconnect();
    controls.dispose();
  };
}

function Model({
  path,
  size,
  materials,
  onReady,
  onError,
}: {
  path: string;
  size: number;
  materials: LinkedFile[];
  onReady: (view?: ModelView) => void;
  onError: (message: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = host.current!;
    const controller = new AbortController();
    let renderer: WebGLRenderer | undefined;
    let model: Object3D | undefined;
    let stop: (() => void) | undefined;
    function cleanup() {
      stop?.();
      if (model) dispose(model);
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
    }
    async function load() {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
      const bytes = await readPrefix(
        fileUrl(path),
        size,
        inlineLimit,
        controller.signal,
      );
      const result = await parseModel(
        bytes,
        path,
        materials,
        controller.signal,
      );
      if (controller.signal.aborted) return dispose(result);
      model = result;
      stop = view(container, renderer, model, onReady);
    }
    load().catch(() => {
      if (controller.signal.aborted) return;
      onError(
        renderer
          ? "Could not display this model. Check the format and linked files."
          : "3D preview needs WebGL.",
      );
    });
    return () => {
      controller.abort();
      cleanup();
    };
  }, [path, size, materials, onError, onReady]);
  return <div className="model" ref={host} aria-label="3D model preview" />;
}

// A gallery refresh returns new arrays even for a tag-only edit. Keep the
// current WebGL context when the mesh and its linked resources are unchanged.
export default memo(
  Model,
  (before, after) =>
    before.path === after.path &&
    before.size === after.size &&
    before.onReady === after.onReady &&
    before.onError === after.onError &&
    before.materials.length === after.materials.length &&
    before.materials.every(
      (file, index) =>
        file.path === after.materials[index].path &&
        file.name === after.materials[index].name,
    ),
);
