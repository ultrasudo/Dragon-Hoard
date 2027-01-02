import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DirectionalLight,
  Mesh,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  DoubleSide,
  FrontSide,
  SRGBColorSpace,
  Texture,
  Uniform,
  ImageLoader,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { thumbnailUrl } from "./artwork";
import { rasterFormat } from "./formats";
import { identifyMap, type MapRole } from "./materialMaps";
import type { Material } from "./modelFiles";
import { surfaceMaps, unpackChannels } from "./surfaceMaps";

import { Box, Cylinder, Globe, Square, Torus } from "lucide-react";
import { previewModels, type PreviewModel } from "./layout";
import { previewGeometry } from "./previewGeometry";
import { applyDiffusion } from "./diffusion";
import { prepareDisplacement } from "./displacement";

const shapeIcons = { Sphere: Globe, Cube: Box, Cylinder, Torus, Plane: Square };

type Maps = Map<MapRole, Material>;
const adjustable = ["Displacement", "Diffusion"] as const;
type Adjustable = (typeof adjustable)[number];
type Strengths = Record<Adjustable, number>;

async function loadMap(role: MapRole, path: string) {
  const image = await new ImageLoader().loadAsync(
    thumbnailUrl(path, role === "Displacement" ? "displacement" : undefined),
  );
  let source: HTMLImageElement | HTMLCanvasElement = image;
  if (role === "Displacement" || role === "Glossiness" || role === "RMA") {
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    if (role === "Displacement") return pixels;
    unpackChannels(role, pixels.data);
    context.putImageData(pixels, 0, 0);
    source = canvas;
  }
  const texture = new Texture(source);
  if (role === "Base color" || role === "Emission" || role === "Specular")
    texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function surfaceMaterial(
  textures: Map<MapRole, Texture>,
  diffusionStrength = new Uniform(1),
) {
  const get = (role: MapRole) => textures.get(role) ?? null;
  const packed = get("ORM") ?? get("RMA");
  const normal = get("Normal GL") ?? get("Normal") ?? get("Normal DX");
  const roughness = get("Roughness") ?? get("Glossiness") ?? packed;
  const metallic = get("Metallic") ?? packed;
  // Use refraction strength as a glass mask when no transmission map is supplied.
  const transmission = get("Transmission") ?? get("Refraction");
  const material = new MeshPhysicalMaterial({
    map: get("Base color"),
    normalMap: normal,
    bumpMap: get("Bump") ?? get("Height"),
    bumpScale: 0.05,
    aoMap: get("Ambient occlusion") ?? packed,
    roughnessMap: roughness,
    roughness: roughness ? 1 : transmission ? 0.12 : 0.55,
    transmissionMap: transmission,
    transmission: transmission ? 1 : 0,
    thickness: transmission ? 0.5 : 0,
    metalnessMap: metallic,
    metalness: metallic ? 1 : 0,
    alphaMap: get("Opacity"),
    transparent: !!get("Opacity"),
    specularColorMap: get("Specular"),
    emissiveMap: get("Emission"),
    emissive: get("Emission") ? 0xffffff : 0,
  });
  if (normal && normal === get("Normal DX")) material.normalScale.y = -1;
  const diffusion = get("Diffusion");
  if (diffusion) applyDiffusion(material, diffusion, diffusionStrength);
  return material;
}

function setup(
  container: HTMLDivElement,
  textures: Map<MapRole, Texture>,
  initial: PreviewModel,
  pixels: ImageData | undefined,
  strengths: Strengths,
) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  const scene = new Scene();
  const camera = new PerspectiveCamera(40, 1, 0.1, 20);
  camera.position.z = 3.25;
  const studio = new RoomEnvironment();
  const generator = new PMREMGenerator(renderer);
  const light = generator.fromScene(studio, 0.04);
  studio.dispose();
  generator.dispose();
  scene.environment = light.texture;
  const key = new DirectionalLight(0xffffff, 1.6);
  key.position.set(3, 4, 4);
  const diffusion = new Uniform(strengths.Diffusion / 100);
  const material = surfaceMaterial(textures, diffusion);
  // A plain, matte material lets artists compare the exact same mesh and
  // camera without color, normal, opacity or other maps affecting the result.
  const relief = pixels
    ? new MeshPhysicalMaterial({ color: 0x767676, roughness: 0.9 })
    : undefined;
  if (material.transmission) {
    // The transparent canvas has no backdrop to refract. Reuse the studio.
    scene.background = light.texture;
    scene.backgroundBlurriness = 0.2;
    scene.backgroundIntensity = 0.35;
  }
  let displacement = strengths.Displacement / 100;
  let displace: ReturnType<typeof prepareDisplacement> | undefined;
  function geometry(model: PreviewModel) {
    const shape = previewGeometry(model, !!pixels);
    if (pixels) {
      displace = prepareDisplacement(shape, pixels);
      displace(displacement);
    }
    return shape;
  }
  const mesh = new Mesh(geometry(initial), material);
  function setSides(model: PreviewModel) {
    const side = model === "Plane" ? DoubleSide : FrontSide;
    for (const surface of [material, relief]) {
      if (surface && surface.side !== side) {
        surface.side = side;
        surface.needsUpdate = true;
      }
    }
  }
  setSides(initial);
  scene.add(key, mesh);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.append(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.minDistance = 1.55;
  controls.maxDistance = 6;
  const draw = () => renderer.render(scene, camera);
  controls.addEventListener("change", draw);
  const observer = new ResizeObserver(() => {
    const width = container.clientWidth;
    if (!width) return;
    renderer.setSize(width, width);
    draw();
  });
  observer.observe(container);
  return {
    isolateDisplacement(only: boolean) {
      mesh.material = only && relief ? relief : material;
      scene.background = mesh.material.transmission ? light.texture : null;
      draw();
    },
    setStrength(role: Adjustable, percent: number) {
      if (role === "Diffusion") diffusion.value = percent / 100;
      else {
        displacement = percent / 100;
        displace?.(displacement);
      }
      draw();
    },
    changeModel(model: PreviewModel) {
      // Keep the live material, texture uploads and studio when swapping shapes.
      const previous = mesh.geometry;
      mesh.geometry = geometry(model);
      previous.dispose();
      setSides(model);
      controls.reset();
      draw();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      mesh.geometry.dispose();
      material.dispose();
      relief?.dispose();
      light.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

function Surface({
  maps,
  model,
  unavailable,
}: {
  maps: Maps;
  model: PreviewModel;
  unavailable: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("loading");
  const [isolated, setIsolated] = useState(false);
  const displacementPath = maps.get("Displacement")?.path;
  const [sliders, setSliders] = useState<Adjustable[]>([]);
  const [strengths, setStrengths] = useState<Strengths>({
    Displacement: 50,
    Diffusion: 100,
  });
  const viewer = useRef<ReturnType<typeof setup> | null>(null);
  const current = useEffectEvent(() => ({ model, strengths }));
  useEffect(() => {
    viewer.current?.changeModel(model);
  }, [model]);
  useEffect(() => {
    let stopped = false;
    const textures = new Map<MapRole, Texture>();
    setStatus("loading");
    setIsolated(false);
    setSliders([]);
    async function render() {
      let displacement: ImageData | undefined;
      await Promise.all(
        [...maps].map(async ([role, item]) => {
          try {
            const map = await loadMap(role, item.path);
            if (map instanceof ImageData) displacement = map;
            else if (stopped) map.dispose();
            else textures.set(role, map);
          } catch {
            // Some formats have no thumbnail on a remote server.
          }
        }),
      );
      if (stopped) return;
      const loaded = textures.size + (displacement ? 1 : 0);
      if (!loaded) return unavailable();
      const initial = current();
      viewer.current = setup(
        ref.current!,
        textures,
        initial.model,
        displacement,
        initial.strengths,
      );
      setSliders(
        adjustable.filter((role) =>
          role === "Displacement" ? !!displacement : textures.has(role),
        ),
      );
      setStatus(loaded === maps.size ? "ready" : "partial");
    }
    void render().catch(() => {
      if (!stopped) unavailable();
    });
    return () => {
      stopped = true;
      viewer.current?.dispose();
      viewer.current = null;
      textures.forEach((texture) => texture.dispose());
    };
  }, [maps, unavailable]);
  return (
    <>
      <div
        ref={ref}
        className="surface-view"
        data-status={status}
        data-model={model}
        aria-label="Drag to rotate material"
      >
        {status === "loading" && <span>Loading maps…</span>}
      </div>
      {status === "partial" && (
        <small>Some map previews are unavailable.</small>
      )}
      {sliders.map((role) => (
        <label className="map-strength" key={role}>
          {role}
          <input
            type="range"
            aria-label={role + " strength"}
            disabled={isolated && role !== "Displacement"}
            min="0"
            max="100"
            value={strengths[role]}
            aria-valuetext={strengths[role] + "%"}
            onChange={(event) => {
              const next = event.target.valueAsNumber;
              setStrengths((previous) => ({ ...previous, [role]: next }));
              viewer.current?.setStrength(role, next);
            }}
          />
          <output>{strengths[role]}%</output>
        </label>
      ))}
      {sliders.includes("Displacement") && maps.size > 1 && (
        <label className="displacement-check">
          <input
            type="checkbox"
            aria-label="Displacement only"
            checked={isolated}
            onChange={(event) => {
              setIsolated(event.target.checked);
              viewer.current?.isolateDisplacement(event.target.checked);
            }}
          />
          Displacement only
          <span title={displacementPath}>
            {displacementPath?.split("/").pop()}
          </span>
        </label>
      )}
    </>
  );
}

export default function MaterialPreview({
  files,
  model,
  changeModel,
}: {
  files: Material[];
  model: PreviewModel;
  changeModel: (model: PreviewModel) => void;
}) {
  const images = useMemo(
    () => files.filter((item) => !item.dependency && rasterFormat(item.path)),
    [files],
  );
  const maps = useMemo(() => surfaceMaps(images), [images]);
  const [path, setPath] = useState("");
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState("");
  const fallback = useCallback(() => setFailed(true), []);
  const canShade = maps.size > 0 && !failed;
  const selected =
    path || (canShade ? "" : (maps.get("Base color") ?? images[0])?.path);
  return (
    <div className="map-preview">
      {canShade && (
        <div className="live-material" hidden={!!selected}>
          <Surface maps={maps} model={model} unavailable={fallback} />
          <div className="shape-picker">
            <span>{model}</span>
            <div
              className="view-switch"
              role="group"
              aria-label="Preview model"
            >
              {previewModels.map((shape) => {
                const Icon = shapeIcons[shape];
                return (
                  <button
                    key={shape}
                    aria-label={shape}
                    title={"Preview on " + shape.toLowerCase()}
                    aria-pressed={model === shape}
                    onClick={() => changeModel(shape)}
                  >
                    <Icon />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {selected && missing !== selected ? (
        <img
          src={thumbnailUrl(
            selected,
            maps.get("Displacement")?.path === selected
              ? "displacement"
              : undefined,
          )}
          alt={selected.split("/").pop()}
          onError={() => setMissing(selected)}
        />
      ) : (
        (selected || !canShade) && <span>Map preview unavailable</span>
      )}
      {failed && (
        <small>Surface preview unavailable. Showing individual maps.</small>
      )}
      <select
        aria-label="Material preview"
        value={selected}
        onChange={(e) => setPath(e.target.value)}
      >
        {canShade && <option value="">Surface · drag to rotate</option>}
        {images.map((item) => (
          <option value={item.path} key={item.path}>
            {item.map ?? identifyMap(item.path).map} ·{" "}
            {item.path.split("/").pop()}
          </option>
        ))}
      </select>
    </div>
  );
}
