import { FileText, LibraryBig, Paperclip, Search } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import type { SavedLicense } from "./assetFiles";
import { Dialog } from "./Dialog";
import { FileChip, Picker } from "./ImportPicker";
import { PickerPages, usePickerPage } from "./PickerPage";

export function LicenseField({
  library,
  file,
  attached,
  choose,
  disabled,
}: {
  library: string;
  file?: File | SavedLicense;
  attached?: string;
  choose: (file?: File | SavedLicense) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <fieldset className="field license-field" disabled={disabled}>
      <legend>
        License file{attached && " · " + attached.split("/").pop()}
      </legend>
      <div className="license-picker">
        {file ? (
          <FileChip file={file} remove={() => choose()} />
        ) : (
          <>
            <Picker
              title={attached ? "Replace file" : "Attach file"}
              inputLabel="License file"
              choose={([selected]) => choose(selected)}
            >
              <Paperclip />
            </Picker>
            <button
              type="button"
              className="import-pick"
              onClick={() => setOpen(true)}
            >
              <LibraryBig /> Use existing
            </button>
          </>
        )}
      </div>
      {open &&
        createPortal(
          <LicensePicker
            library={library}
            choose={(selected) => {
              setOpen(false);
              choose(selected);
            }}
            close={() => setOpen(false)}
          />,
          document.body,
        )}
    </fieldset>
  );
}

interface Props {
  library: string;
  choose: (file: SavedLicense) => void;
  close: () => void;
}

function LicensePicker({ library, choose, close }: Props) {
  const { q, find, data, offset, page, failed } = usePickerPage(
    { view: "licenses" },
    library,
  );
  return (
    <Dialog
      title="Choose a license file"
      subtitle="Reuse a document already in this library."
      busy={false}
      close={close}
    >
      <div className="picker-search">
        <label className="search-field">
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
