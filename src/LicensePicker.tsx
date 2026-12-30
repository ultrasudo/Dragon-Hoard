import { FileText, Search } from "lucide-react";
import type { SavedLicense } from "./assetFiles";
import { Dialog } from "./Dialog";
import { PickerPages, usePickerPage } from "./PickerPage";

interface Props {
  library: string;
  choose: (file: SavedLicense) => void;
  close: () => void;
}

export function LicensePicker({ library, choose, close }: Props) {
  const { q, find, data, offset, page, failed } = usePickerPage(
    { view: "licenses" },
    library,
  );
  return (
    <Dialog
      title="Choose a license file"
      subtitle="A copy will be saved with this asset."
      busy={false}
      close={close}
    >
      <div className="picker-search">
        <label>
          <Search />
          <input
            type="search"
            autoFocus
            aria-label="Search licenses"
            placeholder="Find a license, filename, asset or creator"
            value={q}
            onChange={(e) => find(e.target.value)}
          />
        </label>
      </div>
      <div className="license-options" key={q + offset}>
        {failed ? (
          <p role="alert">
            Could not load license files. Check your library and try again.
          </p>
        ) : !data ? (
          <p role="status">Loading…</p>
        ) : !data.total ? (
          <p>No licenses attached yet. Use Attach file to add the first one.</p>
        ) : !data.matched ? (
          <p>No matching licenses.</p>
        ) : (
          data.assets.map((asset) => {
            const name = asset.files?.licenseFile?.split("/").pop();
            if (!name) return null;
            const { license, creator } = asset.details;
            return (
              <button
                key={asset.path}
                onClick={() => choose({ asset: asset.path, name, license })}
              >
                <FileText />
                <div>
                  {name}
                  {license && " · " + license}
                  <small>
                    {[creator, asset.path].filter(Boolean).join(" · ")}
                  </small>
                </div>
              </button>
            );
          })
        )}
      </div>
      <footer>
        {data && (
          <PickerPages
            noun="licenses"
            matched={data.matched}
            offset={offset}
            page={page}
          />
        )}
        <button className="cancel" onClick={close}>
          Cancel
        </button>
      </footer>
    </Dialog>
  );
}
