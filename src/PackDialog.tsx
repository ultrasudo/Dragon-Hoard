import { useEffect, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  ListChecks,
  Search,
} from "lucide-react";
import type { Pack, PackOptions } from "./packs";
import type { Gallery } from "./catalog";
import { Dialog } from "./Dialog";

interface Props {
  library: Gallery;
  pack?: Pack;
  close: () => void;
  saved: (id?: string) => void;
}

function AssetPicker({
  paths,
  onChange,
  pack,
}: {
  paths: Set<string>;
  onChange: (paths: Set<string>) => void;
  pack?: Pack;
}) {
  const [q, search] = useState("");
  const [offset, page] = useState(0);
  const [data, setData] = useState<Gallery>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setFailed(false);
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch(
            "/api/gallery?" +
              new URLSearchParams({ q, offset: String(offset) }),
            { signal: controller.signal },
          );
          if (!response.ok) throw new Error();
          const gallery = await response.json();
          if (!controller.signal.aborted) setData(gallery);
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        }
      },
      q ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, offset]);
  const custom = new Set(
    data?.packs
      .filter((p) => p.folder === null && p.id !== pack?.id)
      .map((p) => p.id),
  );
  const selectable =
    data?.assets.filter((a) => !a.packId || !custom.has(a.packId)) ?? [];
  const all =
    selectable.length > 0 && selectable.every((a) => paths.has(a.path));
  function toggle(files: string[], remove: boolean) {
    const next = new Set(paths);
    for (const path of files)
      if (remove) next.delete(path);
      else next.add(path);
    onChange(next);
  }
  return (
    <div className="picker">
      <label>
        <Search />
        <input
          type="search"
          placeholder="Find assets"
          aria-label="Find assets"
          value={q}
          onChange={(event) => {
            search(event.target.value);
            page(0);
          }}
        />
      </label>
      <div className="picker-actions">
        <button
          disabled={!selectable.length}
          onClick={() =>
            toggle(
              selectable.map((a) => a.path),
              all,
            )
          }
        >
          {all ? "Clear page" : "Select page"}
        </button>
        <small>{paths.size} selected</small>
        {data && data.matched > 60 && (
          <div className="pages">
            <button
              aria-label="Previous assets"
              disabled={!offset}
              onClick={() => page(offset - 60)}
            >
              <ChevronLeft />
            </button>
            {offset / 60 + 1}/{Math.ceil(data.matched / 60)}
            <button
              aria-label="Next assets"
              disabled={offset + 60 >= data.matched}
              onClick={() => page(offset + 60)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      <div className="choices" key={q + offset}>
        {!data ? (
          <p>{failed ? "Could not load assets." : "Loading…"}</p>
        ) : !data.matched ? (
          <p>No matching assets</p>
        ) : (
          data.assets.map((a) => {
            const reserved = a.packId && custom.has(a.packId);
            return (
              <label key={a.path} title={a.path}>
                <input
                  type="checkbox"
                  checked={paths.has(a.path)}
                  disabled={!!reserved}
                  onChange={() => toggle([a.path], paths.has(a.path))}
                />
                <span>{a.path}</span>
                {reserved && <small>In another pack</small>}
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}

export function PackDialog({ library, pack, close, saved }: Props) {
  const [options, setOptions] = useState<PackOptions>();
  const [name, setName] = useState(pack?.name ?? "");
  const [custom, setCustom] = useState(pack?.folder === null);
  const [folder, setFolder] = useState(pack?.folder);
  const [paths, setPaths] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(
      "/api/pack-options?" + new URLSearchParams({ pack: pack?.id ?? "" }),
      { signal: controller.signal },
    )
      .then((res) => {
        if (!res.ok) throw new Error();
        return res.json();
      })
      .then((result: PackOptions) => {
        setOptions(result);
        setPaths(new Set(result.paths));
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load the library.");
      });
    return () => controller.abort();
  }, [pack?.id]);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/packs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: library.id,
          pack: pack?.id,
          action: deleting ? "delete" : "save",
          name,
          folder: custom ? null : folder,
          paths: custom ? [...paths] : [],
        }),
      });
      if (!res.ok) {
        setError((await res.text()) || "Unable to save this pack.");
        return;
      }
      saved((await res.json()).pack);
    } catch {
      setError("Unable to save this pack. Check your connection.");
    } finally {
      setBusy(false);
    }
  }
  const taken = library.packs
    .filter((p) => p.id !== pack?.id)
    .map((p) => p.folder);
  return (
    <Dialog
      title={deleting ? "Remove pack?" : pack ? "Edit pack" : "Add pack"}
      busy={busy}
      close={close}
    >
      {deleting ? (
        <p>
          Remove “{pack?.name}” and its uploaded pack previews? Original files,
          individual previews and tags will stay in the library.
        </p>
      ) : (
        <fieldset disabled={busy}>
          <label className="field">
            Pack name
            <input
              value={name}
              placeholder="e.g. Woodland ambience"
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="switch">
            <button aria-pressed={!custom} onClick={() => setCustom(false)}>
              <FolderOpen />
              Link folder
            </button>
            <button aria-pressed={custom} onClick={() => setCustom(true)}>
              <ListChecks />
              Pick assets
            </button>
          </div>
          {options &&
            (custom ? (
              <AssetPicker paths={paths} onChange={setPaths} pack={pack} />
            ) : (
              <>
                <label className="field">
                  Library folder
                  <select
                    value={folder ?? "/"}
                    onChange={(event) => {
                      const chosen = event.target.value;
                      setFolder(chosen);
                      if (
                        !name.trim() ||
                        name === (folder?.split("/").pop() || library.root)
                      )
                        setName(chosen.split("/").pop() || library.root);
                    }}
                  >
                    <option value="/" disabled>
                      Choose a folder…
                    </option>
                    {options.folders.map((dir) => (
                      <option
                        key={dir}
                        value={dir}
                        disabled={taken.includes(dir)}
                      >
                        {dir || library.root + " (entire library)"}
                      </option>
                    ))}
                  </select>
                </label>
                <p>
                  Includes subfolders and new files on refresh. Custom
                  selections and more specific folder packs take priority.
                </p>
              </>
            ))}
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        {pack && !deleting && (
          <button
            className="danger"
            disabled={busy}
            onClick={() => setDeleting(true)}
          >
            Remove pack
          </button>
        )}
        <button
          className="cancel"
          disabled={busy}
          onClick={deleting ? () => setDeleting(false) : close}
        >
          Cancel
        </button>
        <button
          disabled={
            busy ||
            (!deleting &&
              (!options || !name.trim() || (!custom && folder == null)))
          }
          className="primary"
          onClick={submit}
        >
          <Check />
          {deleting ? "Confirm removal" : pack ? "Save changes" : "Create pack"}
        </button>
      </footer>
    </Dialog>
  );
}
