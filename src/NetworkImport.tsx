import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { bytes } from "./api";
import { sourceLink, sourceLimit } from "./assetDetails";
import { Dialog } from "./Dialog";
import { assetKind, extension } from "./formats";
import {
  packageMember,
  unrealPackage,
  unrealPayload,
  unrealProject,
} from "./unreal";
import { materialQuality, qualityOf } from "./modelFiles";
import type { InboxBatch, InboxFile } from "./inboxFiles";

type Role = "Model" | "Materials" | "Companion" | "Skip";
const unrealAsset = (name: string) =>
  unrealPackage(name) || unrealProject(name);
interface Listing {
  folder: string;
  files: InboxFile[];
  pending: number;
}

function BraveSetup() {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  async function copyExtension() {
    if (!window.desktop) return;
    try {
      await window.desktop.copyBraveFolder();
      setCopied(true);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <details className="direct-downloads brave-setup">
      <summary>Set up Download all in Brave</summary>
      <ol>
        <li>
          Open <code>brave://extensions</code>, enable <b>Developer mode</b>,
          then choose <b>Load unpacked</b> and paste the extension folder path.
          <button className="import-pick" onClick={copyExtension}>
            <Copy />{" "}
            {copied ? "Extension path copied" : "Copy extension folder"}
          </button>
          {error && (
            <p role="alert">
              Choose the dist/brave-fab folder in Dragon Hoard.
            </p>
          )}
        </li>
        <li>
          In <code>brave://settings/downloads</code>, set <b>Location</b> to the
          network folder above. Turn off <b>Ask where to save each file</b>.
          This affects every download in this profile. Restore your settings
          after the batch.
        </li>
        <li>
          Reload Fab, open the file list and choose <b>Download all</b>. Allow
          multiple downloads for Fab if Brave asks. Keep the list open until the
          batch finishes.
        </li>
      </ol>
    </details>
  );
}

export function NetworkImport({
  library,
  close,
  review,
}: {
  library: string;
  close: () => void;
  review: (batch: InboxBatch) => void;
}) {
  const [url, setUrl] = useState("");
  const [listing, setListing] = useState<Listing>();
  const [failed, setFailed] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [links, setLinks] = useState("");
  const [progress, setProgress] = useState("");
  const [problem, setProblem] = useState("");
  const downloading = useRef(false);
  function stop() {
    if (downloading.current) window.desktop?.stopDownload();
    downloading.current = false;
  }
  useEffect(() => stop, []);
  const queue = [
    ...new Set(
      links
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
  async function download() {
    if (!window.desktop || downloading.current) return;
    if (queue.some((item) => !sourceLink(item)))
      return setProblem("Enter one direct HTTP or HTTPS link per line.");
    downloading.current = true;
    setProblem("");
    const remaining = [];
    try {
      for (const [i, item] of queue.entries()) {
        if (!downloading.current) {
          remaining.push(...queue.slice(i));
          break;
        }
        setProgress(
          "Downloading " +
            (i + 1) +
            " of " +
            queue.length +
            " to the network drive…",
        );
        const error = await window.desktop.downloadModel(library, item);
        if (error) {
          remaining.push(item);
          setProblem(error);
        }
      }
      setLinks(remaining.join("\n"));
    } catch {
      setProblem("Could not finish the downloads. Check the network drive.");
    } finally {
      downloading.current = false;
      setProgress("");
    }
  }
  const [main, setMain] = useState("");
  const [roles, setRoles] = useState<Record<string, Role>>({});
  const link = sourceLink(url.trim());
  const fab = !!link && /^https:\/\/(www\.)?fab\.com\//i.test(link);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const res = await fetch("/api/inbox", {
          method: "POST",
          headers: { "X-Hoard-Library": library },
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(await res.text());
        const data: Listing = await res.json();
        if (!controller.signal.aborted) {
          setListing(data);
          setFailed("");
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setFailed(
            error instanceof Error ? error.message : "Check the network drive.",
          );
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 1800);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [library]);
  async function open() {
    if (!link || !window.desktop) return;
    try {
      await window.desktop.openSource(link);
      setMessage(
        fab
          ? "Sign in if needed, then open Fab’s download list in Brave."
          : "Finish any store sign-in or download choices in your browser.",
      );
    } catch {
      setMessage("Could not open your default browser.");
    }
  }
  function role(file: InboxFile): Role {
    return roles[file.inboxToken] ?? defaultRole(file.name);
  }
  const files = listing?.files ?? [];
  const models = files.filter((f) => role(f) === "Model");
  const primary =
    models.find((f) => f.inboxToken === main) ??
    models.find(
      (f) => extension(f.name) === "glb" && qualityOf(f.name) === "High",
    ) ??
    models.find((f) => extension(f.name) === "glb") ??
    models[0];

  function selectedRole(file: InboxFile): Role {
    // Only move a loose package as the primary, with its own payloads.
    // Unrelated packages must stay intact for a later import.
    if (file === primary) return "Model";
    if (unrealAsset(file.name)) return "Skip";
    if (unrealPayload(file.name))
      return primary && packageMember(primary.name, file.name)
        ? role(file)
        : "Skip";
    if (primary && unrealAsset(primary.name) && !roles[file.inboxToken])
      return "Skip";
    return role(file);
  }

  function proceed() {
    if (!primary) return;
    const source = link ? new URL(link) : undefined;
    // Never write signed download parameters to shared metadata.
    review({
      primary,
      source: source ? source.origin + source.pathname : "",
      companions: files.filter((file) => selectedRole(file) === "Companion"),
      formats: models.filter(
        (f) => f !== primary && selectedRole(f) === "Model",
      ),
      materials: files
        .filter((f) => selectedRole(f) === "Materials")
        .map((file) => ({
          file,
          quality: materialQuality(file.name),
          path: file.name,
        })),
    });
  }
  return (
    <Dialog title="Import from link" busy={!!progress} close={close}>
      <div className="import-content inbox">
        <label className="field">
          Fab or store link
          <input
            placeholder="https://www.fab.com/listings/…"
            type="url"
            maxLength={sourceLimit}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <p>
          {fab
            ? "Use Dragon Hoard’s Download all button on Fab in Brave, or save files manually to this network folder."
            : "Save files for one model in this network folder. Paste a Fab link to set up batch downloads in Brave."}
        </p>
        {listing && (
          <div className="import-destination">
            <code>{listing.folder}</code>
            <button
              aria-label="Copy download folder"
              title="Copy download folder"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(listing.folder);
                  setCopied(true);
                } catch {
                  setMessage("Select the folder path and copy it manually.");
                }
              }}
            >
              <Copy />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        )}
        {fab && <BraveSetup />}
        <button
          className="import-pick"
          disabled={!listing || !!failed || !link}
          onClick={open}
        >
          <ExternalLink /> Open in default browser
        </button>
        {message && <p>{message}</p>}
        <details className="direct-downloads">
          <summary>Download direct file links to the NAS</summary>
          <p>
            Paste links that open files without a browser login. Dragon Hoard
            saves them directly in the network folder.
          </p>
          <textarea
            rows={3}
            disabled={!!progress}
            aria-label="Direct file links"
            value={links}
            placeholder="One file URL per line"
            onChange={(event) => setLinks(event.target.value)}
            spellCheck={false}
          />
          <button
            className="import-pick"
            disabled={!!progress || !listing || !!failed || !queue.length}
            onClick={download}
          >
            Download {queue.length || ""}{" "}
            {queue.length === 1 ? "file" : "files"} to NAS
          </button>
        </details>
        {progress && <p role="status">{progress}</p>}
        {problem && <p role="alert">{problem}</p>}
        {failed ? (
          <p role="alert">{failed}</p>
        ) : (
          <p role="status">
            {!listing
              ? "Connecting to the network drive…"
              : files.length
                ? files.length +
                  " files detected. Choose the main asset and skip unrelated files."
                : "Waiting for downloads…"}
          </p>
        )}
        <div className="inbox-files">
          {files.map((file) => (
            <div key={file.inboxToken}>
              <input
                type="radio"
                aria-label={"Main file " + file.name}
                checked={file === primary}
                disabled={role(file) !== "Model"}
                onChange={() => setMain(file.inboxToken)}
              />
              <div title={file.name}>
                {file.name}
                <small>{bytes(file.size)}</small>
              </div>
              <select
                aria-label={"Use " + file.name + " as"}
                value={selectedRole(file)}
                onChange={(e) => {
                  if (unrealAsset(file.name) && e.target.value === "Model")
                    setMain(file.inboxToken);
                  setRoles({
                    ...roles,
                    [file.inboxToken]: e.target.value as Role,
                  });
                }}
              >
                {defaultRole(file.name) === "Model" ||
                extension(file.name) === "zip" ? (
                  <option value="Model">
                    {unrealAsset(file.name) ? "Asset" : "Model"}
                  </option>
                ) : null}
                {unrealPayload(file.name)
                  ? primary &&
                    packageMember(primary.name, file.name) && (
                      <option>Companion</option>
                    )
                  : !unrealAsset(file.name) && <option>Materials</option>}
                <option>Skip</option>
              </select>
            </div>
          ))}
        </div>
        {!!listing?.pending && <small>Checking for completed downloads…</small>}
      </div>
      <footer>
        <button className="cancel" onClick={progress ? stop : close}>
          {progress ? "Stop downloads" : "Cancel"}
        </button>
        <button
          className="primary"
          disabled={
            !!progress ||
            !primary ||
            !!failed ||
            !!listing?.pending ||
            (!!url && !link)
          }
          onClick={proceed}
        >
          Review import
        </button>
      </footer>
    </Dialog>
  );
}
function defaultRole(name: string): Role {
  if (unrealAsset(name)) return "Model";
  if (unrealPayload(name)) return "Companion";
  const ext = extension(name);
  if (ext === "zip")
    return /(?:^|[_ .-])(exr|maps?|textures?|materials?)(?:[_ .-]|$)/i.test(
      name,
    )
      ? "Materials"
      : "Model";
  return assetKind(name) === "3D models" ? "Model" : "Materials";
}
