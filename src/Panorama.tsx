import { useEffect, useEffectEvent, useRef } from "react";
import {
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// Use the already displayed panorama. Looking around never fetches the original.
export default function Panorama({
  image,
  failed,
}: {
  image: HTMLImageElement;
  failed: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const unavailable = useEffectEvent(failed);
  useEffect(() => {
    const element = canvas.current!;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ canvas: element });
    } catch {
      unavailable();
      return;
    }
    const scene = new Scene();
    const texture = new Texture(image);
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    const material = new MeshBasicMaterial({ map: texture });
    const geometry = new SphereGeometry(100, 64, 40);
    geometry.scale(-1, 1, 1);
    scene.add(new Mesh(geometry, material));
    const camera = new PerspectiveCamera(72, 2, 0.01, 200);
    camera.position.z = 0.1;
    const controls = new OrbitControls(camera, element);
    controls.enablePan = false;
    controls.enableZoom = false;
    controls.rotateSpeed = -0.4;
    const draw = () => renderer.render(scene, camera);
    controls.addEventListener("change", draw);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      draw();
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      controls.dispose();
      geometry.dispose();
      texture.dispose();
      material.dispose();
      renderer.dispose();
    };
  }, [image]);
  return <canvas aria-label="360° HDRI panorama" ref={canvas} />;
}
