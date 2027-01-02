import { useState } from "react";
import {
  Download,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Cloud,
} from "lucide-react";
import { RemoveLocalCopy } from "./RemoveLocalCopy";
import { Dialog } from "./Dialog";
import { bytes } from "./api";
import type { Gallery, Asset } from "./catalog";
import type { Progress, Transfer } from "./transfer";
import "./offline.css";

export type RequestTransfer = (action: Transfer) => void;
const title = {
  asset: "Make available offline",
  variant: "Keep selection offline",
  pack: "Keep pack offline",
  all: "Keep entire library offline",
  sync: "Sync local copies",
  free: "Remove all local copies",
  "free-file": "Remove local copy",
};

export function useTransfers(library: string | undefined, reload: () => void) {
  const [action, setAction] = useState<Transfer>();
  const [progress, report] = useState<Progress>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function start(request: Transfer) {
    if (!window.desktop || !library || busy) return;
    setBusy(true);
    try {
      const error = await window.desktop.transfer(library, request, report);
      if (error) setMessage(error);
      else setAction(undefined);
    } catch {
      setMessage("Could not complete the transfer. Check the drive and retry.");
    } finally {
      setBusy(false);
      reload();
    }
  }

  function request(next: Transfer) {
    document.getElementById("settings")?.hidePopover();
    setAction(next);
    setMessage("");
    report(undefined);
    if (
      next.kind === "asset" ||
      next.kind === "variant" ||
      next.kind === "sync"
    )
      void start(next);
  }

  const close = () => setAction(undefined);
  const dialog = action && library && (
    <Dialog title={title[action.kind]} close={close} busy={busy}>
      {busy ? (
        <TransferProgress progress={progress} />
      ) : message ? (
        <>
          <p role="alert">{message}</p>
          <footer>
            <button className="cancel" onClick={close}>
              Close message
            </button>
          </footer>
        </>
      ) : action.kind === "free-file" || action.kind === "free" ? (
        <RemoveLocalCopy
          library={library}
          path={action.path}
          preferred={action.kind === "free-file" ? action.file : action.path}
          start={start}
          close={close}
        />
      ) : (
        <>
          <p>
            Copy every indexed file in{" "}
            {action.kind === "pack" ? "this pack" : "this library"} to this
            computer, including preview-only files? Large collections can use
            substantial disk space. You can stop the transfer at any time.
          </p>
          <footer>
            <button className="cancel" onClick={close}>
              Cancel
            </button>
            <button className="primary" onClick={() => start(action)}>
              Start copying
            </button>
          </footer>
        </>
      )}
    </Dialog>
  );
  return { request, dialog };
}

function TransferProgress({ progress }: { progress?: Progress }) {
  return (
    <>
      <p role="status">{progress ? progress.path : "Checking the drive…"}</p>
      <progress
        className="copy-progress"
        aria-label="Transfer progress"
        max={progress?.count || 1}
        value={
          progress && progress.index + progress.done / (progress.total || 1)
        }
      />
      {progress && (
        <small>
          File {progress.index + 1} of {progress.count}
          {progress.total > 0 &&
            " · " + bytes(progress.done) + " / " + bytes(progress.total)}
        </small>
      )}

      <footer>
        <button
          className="cancel"
          onClick={() => window.desktop?.stopTransfer()}
        >
          Stop transfer
        </button>
      </footer>
    </>
  );
}

function Reveal({ library, path = "" }: { library: string; path?: string }) {
  const [error, setError] = useState(false);
  return (
    <>
      <button
        onClick={async () => {
          const opened = await window.desktop
            ?.reveal(library, path)
            .catch(() => false);
          setError(!opened);
        }}
      >
        <FolderOpen />
        {path ? "Show in folder" : "Open offline folder"}
      </button>
      {error && (
        <p role="alert">Local copy unavailable. Refresh the library.</p>
      )}
    </>
  );
}

export function OfflineSettings({
  data,
  request,
}: {
  data: Gallery;
  request: RequestTransfer;
}) {
  const drive = data.drive;
  if (!drive) return null;
  return (
    <fieldset className="library-settings">
      <legend>Offline storage</legend>
      <p>
        {drive.count} local {drive.count === 1 ? "file" : "files"} ·{" "}
        {bytes(drive.bytes)}
      </p>
      {drive.count > 0 && <Reveal library={data.id} />}
      <button
        disabled={!drive.online || !drive.count}
        onClick={() => request({ kind: "sync" })}
      >
        <RefreshCw />
        {title.sync}
      </button>
      <button disabled={!drive.online} onClick={() => request({ kind: "all" })}>
        <Download />
        {title.all}
      </button>
    </fieldset>
  );
}

export function OfflineAsset({
  asset,
  library,
  offline,
  request,
  variant,
}: {
  variant: string;
  asset: Asset;
  library: string;
  offline: boolean;
  request: RequestTransfer;
}) {
  return (
    <section className="offline-actions">
      {asset.local && (
        <strong>
          <HardDrive />
          {asset.partialCopy
            ? asset.partialCopy.count +
              " of " +
              asset.partialCopy.total +
              " files offline"
            : "Available offline"}
        </strong>
      )}
      {(asset.hdri || asset.files?.hdri) && !!asset.files?.formats.length && (
        <button
          disabled={offline}
          onClick={() =>
            request({ kind: "variant", path: asset.path, variant })
          }
        >
          <Download />{" "}
          {asset.hdri
            ? "Keep this resolution offline"
            : "Keep this version offline"}
        </button>
      )}
      <button
        disabled={offline}
        onClick={() => request({ kind: "asset", path: asset.path })}
      >
        {asset.local ? <RefreshCw /> : <Download />}
        {((asset.hdri || asset.files?.hdri) && asset.files?.formats.length) ||
        (asset.files?.model &&
          (asset.kind !== "Unreal projects" || asset.files.formats.length > 0))
          ? "Keep all versions offline"
          : asset.local
            ? "Update local copy"
            : title.asset}
      </button>
      {asset.local && (
        <>
          <Reveal
            library={library}
            path={
              asset.localFiles?.includes(variant)
                ? variant
                : (asset.partialCopy?.first ?? asset.path)
            }
          />
          <button
            disabled={offline}
            title={
              offline
                ? "Reconnect to verify the original before removing a copy"
                : "Free up space on this computer"
            }
            onClick={() =>
              request({ kind: "free-file", path: asset.path, file: variant })
            }
          >
            <Cloud />
            {title["free-file"]}
          </button>
          {offline && (
            <small>
              Reconnect to verify the original before removing a local copy.
            </small>
          )}
        </>
      )}
    </section>
  );
}
