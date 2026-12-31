import { useEffect, useState } from "react";
import { Dialog } from "./Dialog";
import { useHasDrafts } from "./MetadataEditor";

export function UpdatePrompt({ selecting }: { selecting: boolean }) {
  const drafts = useHasDrafts();
  const [state, setState] = useState<
    "check" | "ask" | "later" | "closing" | "failed"
  >();
  useEffect(() => window.desktop?.onUpdate(() => setState("check")), []);

  function restart() {
    setState("closing");
    window.desktop!.restartForUpdate().catch(() => setState("failed"));
  }
  useEffect(() => {
    if (state !== "check") return;
    // A save, import or offline transfer must finish before we close Electron.
    const timer = setInterval(() => {
      if (document.querySelector('[aria-busy="true"]')) return;
      clearInterval(timer);
      if (
        drafts ||
        selecting ||
        document.querySelector('dialog[open], [data-unsaved="true"]')
      )
        setState("ask");
      else restart();
    }, 250);
    return () => clearInterval(timer);
  }, [state, drafts, selecting]);

  const later = () => setState("later");
  if (state === "ask")
    return (
      <Dialog title="Update available" busy={false} close={later}>
        <p>
          You have unsaved changes or an open dialog. Restarting will discard
          unfinished work.
        </p>
        <footer>
          <button className="primary" onClick={later}>
            Keep editing
          </button>
          <button className="danger" onClick={restart}>
            Discard and restart
          </button>
        </footer>
      </Dialog>
    );
  if (state === "later")
    return (
      <div className="file-notice" role="status">
        <span>Update ready. Save your changes before restarting.</span>
        <button onClick={() => setState("check")}>Restart to update</button>
      </div>
    );
  if (state === "failed")
    return (
      <p role="alert">
        Could not restart. Close the app and run npm run watch again.
      </p>
    );
  return null;
}
