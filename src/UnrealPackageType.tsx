import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Blend,
  Bone,
  Box,
  Boxes,
  Braces,
  FileAudio,
  Film,
  Image,
  Map as LevelMap,
  Sparkles,
  Table,
} from "lucide-react";
import type { Asset } from "./catalog";
import { unrealPackage } from "./unreal";
import { type UnrealType, unrealFallback, typeLabel } from "./unrealType";
import "./unreal.css";

// A gallery refresh replaces the owner object. Share in-flight reads between
// its card and inspector without retaining an old library or stale scan.
const inspections = new WeakMap<Asset, Map<string, Promise<UnrealType>>>();

export function useUnrealType(
  owner: Asset,
  library: string,
  path: string,
  target?: RefObject<HTMLElement | null>,
) {
  const [result, setResult] = useState<{ path: string; type: UnrealType }>();
  useEffect(() => {
    if (!unrealPackage(path) || /\.umap$/i.test(path)) return;
    let active = true;
    function inspect() {
      if (!active) return;
      let cache = inspections.get(owner);
      if (!cache) {
        cache = new Map();
        inspections.set(owner, cache);
      }
      let pending = cache.get(path);
      if (!pending) {
        pending = fetch(
          "/api/unreal-type?" + new URLSearchParams({ library, path }),
        )
          .then(async (response) =>
            response.ok
              ? (response.json() as Promise<UnrealType>)
              : unrealFallback(path),
          )
          .catch(() => unrealFallback(path));
        cache.set(path, pending);
      }
      pending.then((type) => {
        if (active) setResult({ path, type });
      });
    }
    let observer: IntersectionObserver | undefined;
    if (target?.current) {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer?.disconnect();
        inspect();
      });
      observer.observe(target.current);
    } else inspect();
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [owner, library, path, target]);
  if (/\.umap$/i.test(path)) return unrealFallback(path);
  return result?.path === path ? result.type : undefined;
}

export function unrealIcon(type?: UnrealType) {
  const name = type?.label ?? "";
  if (name === "Static Mesh") return Box;
  if (/Skeletal|Skeleton|Physics Asset/.test(name)) return Bone;
  if (/Blueprint/.test(name)) return Braces;
  if (/Material/.test(name)) return Blend;
  if (/Texture/.test(name)) return Image;
  if (/Animation/.test(name)) return Film;
  if (/Sound/.test(name)) return FileAudio;
  if (/Niagara|Particle/.test(name)) return Sparkles;
  if (/Table/.test(name)) return Table;
  if (name === "Level") return LevelMap;
  return Boxes;
}

export function UnrealPreview({
  entry,
  library,
  cover,
}: {
  entry: Asset;
  library: string;
  cover: ReactNode;
}) {
  const type = useUnrealType(entry, library, entry.path);
  const Icon = unrealIcon(type);
  return (
    <>
      {cover}
      <div className="unreal-preview">
        {!cover && <Icon />}
        <strong>{type ? typeLabel(type) : "Reading package…"}</strong>
        {type && (
          <small>
            {type.className
              ? "Unreal class · " + type.className
              : type.source === "filename"
                ? "Estimated from the filename"
                : type.source === "map"
                  ? "Unreal map"
                  : "No readable class metadata"}
          </small>
        )}
      </div>
    </>
  );
}

export function ProjectPackage({
  entry,
  library,
  path,
}: {
  entry: Asset;
  library: string;
  path: string;
}) {
  const row = useRef<HTMLLIElement>(null);
  const type = useUnrealType(entry, library, path, row);
  const Icon = unrealIcon(type);
  const name = path.split("/").pop();
  return (
    <li
      ref={row}
      title={type?.className ? path + " · " + type.className : path}
    >
      <Icon />
      <div>
        <strong>{name}</strong>
        <small>{type ? typeLabel(type) : "Reading package…"}</small>
      </div>
    </li>
  );
}
