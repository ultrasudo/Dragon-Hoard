import { useEffect, useRef, useState } from "react";
import {
  Box3,
  HemisphereLight,
  LoadingManager,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export default function Model({ url }: { url: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const container = host.current!;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError(true);
      return;
    }
    const scene = new Scene();
    const camera = new PerspectiveCamera(45, 1, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    const draw = () => renderer.render(scene, camera);
    controls.addEventListener("change", draw);
    container.append(renderer.domElement);
    const observer = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = container;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      draw();
    });
    observer.observe(container);
    const manager = new LoadingManager();
    manager.setURLModifier((path) => {
      if (path === url || /^(blob:|data:)/.test(path)) return path;
      throw new Error("Only self-contained GLB files are supported");
    });
    let active = true;
    new GLTFLoader(manager)
      .loadAsync(url)
      .then(({ scene: model }) => {
        if (!active) return;
        const box = new Box3().setFromObject(model);
        const radius = box.getSize(new Vector3()).length() / 2 || 1;
        model.position.sub(box.getCenter(new Vector3()));
        camera.position.set(1, 0.7, 2.7).multiplyScalar(radius);
        camera.near = radius / 100;
        camera.far = radius * 100;
        camera.updateProjectionMatrix();
        scene.add(model, new HemisphereLight(0xffffff, 0x888899, 2.8));
        controls.update();
        draw();
      })
      .catch(() => setError(true));
    return () => {
      active = false;
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [url]);
  return (
    <div className="model" ref={host}>
      {error && "GLB preview unavailable"}
    </div>
  );
}
