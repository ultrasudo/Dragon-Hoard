import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { FilePreview } from "./FilePreview";
import { inlineLimit } from "./limits";
import { parseModel, type LinkedFile } from "./modelPreview";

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
  const controls = new OrbitControls(camera, renderer.domElement);
  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  const observer = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = container;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.position
      .set(1, 0.7, 2.7)
      .multiplyScalar(radius / Math.min(1, camera.aspect));
    camera.near = radius / 100;
    camera.far = radius * 100;
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  });
  observer.observe(container);
  return () => {
    observer.disconnect();
    controls.dispose();
  };
}

export default function Model({
  path,
  size,
  materials,
  cover,
}: {
  path: string;
  size: number;
  materials: LinkedFile[];
  cover: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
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
      stop = view(container, renderer, model);
    }
    load().catch(() => {
      if (controller.signal.aborted) return;
      setError(
        renderer
          ? "Could not display this model. Check the format and linked files."
          : "3D preview needs WebGL.",
      );
      cleanup();
      model = undefined;
      renderer = undefined;
    });
    return () => {
      controller.abort();
      cleanup();
    };
  }, [path, size, materials]);
  if (error)
    return cover ? (
      <>
        {cover}
        <p>{error}</p>
      </>
    ) : (
      <FilePreview url={fileUrl(path)} size={size} note={error} />
    );
  return <div className="model" ref={host} aria-label="3D model preview" />;
}
