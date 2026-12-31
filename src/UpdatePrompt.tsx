import { useEffect, useState } from "react";
import { CircleCheck, X } from "lucide-react";
import { Dialog } from "./Dialog";
import { useHasDrafts } from "./MetadataEditor";
import type { UpdateNotes } from "./updateNotes";
import "./updates.css";

function Changes({ notes }: { notes?: UpdateNotes }) {
  if (!notes?.subjects.length)
    return <p>Change details are unavailable for this update.</p>;
  const { from, to, subjects, total } = notes;
  return (
    <section className="changes" aria-label="What’s new">
      <div className="changes-heading">
        <strong>What’s new</strong>
        <small>
          {total > subjects.length && "Latest " + subjects.length + " of "}
          {total} {total === 1 ? "commit" : "commits"}
        </small>
        <code>
          {from.slice(0, 8)} → {to.slice(0, 8)}
        </code>
      </div>
      <ul tabIndex={0}>
        {subjects.map((subject, index) => (
          <li key={index}>{subject}</li>
        ))}
      </ul>
    </section>
  );
}

export function UpdatePrompt({ selecting }: { selecting: boolean }) {
  const drafts = useHasDrafts();
  const [notes, setNotes] = useState<UpdateNotes>();
  const [state, setState] = useState<
    "installed" | "check" | "ask" | "later" | "details" | "closing" | "failed"
  >();
  useEffect(
    () =>
      window.desktop?.onUpdate((update) => {
        setNotes(update.notes);
        setState(update.status === "installed" ? "installed" : "check");
      }),
    [],
  );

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
  if (state === "installed")
    return (
      <div className="update-notice">
        <div className="update-heading">
          <CircleCheck />
          <strong role="status">Dragon Hoard updated</strong>
          <button
            aria-label="Dismiss update notes"
            onClick={() => setState(undefined)}
          >
            <X />
          </button>
        </div>
        <Changes notes={notes} />
      </div>
    );
  if (state === "ask")
    return (
      <Dialog title="Update available" busy={false} close={later}>
        <Changes notes={notes} />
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
  if (state === "later" || state === "details")
    return (
      <div className="update-notice">
        <div className="update-heading">
          <strong role="status">Update ready</strong>
          <button
            aria-expanded={state === "details"}
            onClick={() => setState(state === "later" ? "details" : "later")}
          >
            What’s new
          </button>
          <button onClick={() => setState("check")}>Restart to update</button>
        </div>
        {state === "details" && <Changes notes={notes} />}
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
