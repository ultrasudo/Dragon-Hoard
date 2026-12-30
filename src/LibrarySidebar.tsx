import { Layers, LayoutGrid, EyeOff, Plus, Package, Tags } from "lucide-react";
import type { ReactNode } from "react";
import { icons } from "./AssetCard";
import { packArt } from "./artwork";
import { initial, type useGallery } from "./useGallery";

type SidebarProps = Pick<
  ReturnType<typeof useGallery>,
  "data" | "filters" | "filter" | "previewOnly"
> & {
  add: ReactNode;
  openPack: (pack: string) => void;
  addPack: () => void;
};
export function LibrarySidebar({
  data,
  filters,
  filter,
  previewOnly,
  add,
  openPack,
  addPack,
}: SidebarProps) {
  const { kind, tag, pack } = filters;
  return (
    <nav>
      <header>
        <Layers className="logo" />
        Dragon Hoard
      </header>
      <div className="filters">
        {window.desktop && add}
        <h4>Library</h4>
        <button
          className={!kind && !tag && !pack && !filters.view ? "active" : ""}
          onClick={() => filter(initial)}
        >
          <LayoutGrid />
          <span>All assets</span>
          {pack || filters.view ? null : data?.total}
        </button>
        {!previewOnly &&
          data?.kinds.map(([type, count]) => {
            const Icon = icons[type];
            return (
              <button
                key={type}
                className={kind === type ? "active" : ""}
                onClick={() => filter({ kind: type === kind ? "" : type })}
              >
                <Icon />
                <span>{type}</span>
                {count}
              </button>
            );
          })}
        {data && (
          <>
            <button
              className={previewOnly ? "active" : ""}
              onClick={() => filter({ ...initial, view: "preview-only" })}
            >
              <EyeOff />
              <span>Preview only</span>
              {data.previewOnlyCount}
            </button>
            <div className="group-heading">
              <h4>Packs</h4>
              <button
                disabled={data.drive?.online === false}
                aria-label="New pack"
                title="New pack"
                onClick={addPack}
              >
                <Plus />
              </button>
            </div>
            {data.packs.map((item) => (
              <button
                key={item.id}
                className={pack === item.id ? "pack-row active" : "pack-row"}
                onClick={() => openPack(pack === item.id ? "" : item.id)}
              >
                {packArt(item) ? (
                  <img alt="" src={packArt(item)} loading="lazy" />
                ) : (
                  <Package />
                )}
                <span>{item.name}</span>
                {item.count}
              </button>
            ))}
            {!data.packs.length && (
              <p>Group assets into packs and share cover art.</p>
            )}
          </>
        )}
        <h4>Tags</h4>
        {!data?.tags.length && <p>Tag an asset to find it here.</p>}
        {data?.tags.map(([name, count]) => (
          <button
            className={tag === name ? "active" : ""}
            key={name}
            onClick={() => filter({ tag: tag === name ? "" : name })}
          >
            <Tags />
            <span>{name}</span>
            {count}
          </button>
        ))}
      </div>
    </nav>
  );
}
