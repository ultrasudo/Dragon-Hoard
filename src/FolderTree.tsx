import { useState } from "react";
import { ChevronDown, ChevronRight, Folder } from "lucide-react";
import type { Entry } from "./library";
import { useListing } from "./useListing";
type Navigation = {
  current: string;
  go: (path: string) => void;
  revision: number;
};

function Branch({ entry, nav }: { entry: Entry; nav: Navigation }) {
  const [open, setOpen] = useState(false);
  const active = nav.current === entry.path;
  const expanded = open || nav.current.startsWith(entry.path + "/");
  return (
    <div className="branch">
      <div className={"row " + (active ? "active" : "")}>
        <button
          aria-label={"Toggle " + entry.name}
          aria-expanded={expanded}
          onClick={() => {
            if (nav.current.startsWith(entry.path + "/")) nav.go(entry.path);
            setOpen(!expanded);
          }}
        >
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </button>
        <button
          onClick={() => {
            nav.go(entry.path);
            setOpen(true);
          }}
        >
          <Folder />
          <span>{entry.name}</span>
        </button>
      </div>
      {expanded && <FolderTree path={entry.path} nav={nav} />}
    </div>
  );
}
export function FolderTree({ path, nav }: { path: string; nav: Navigation }) {
  const { data, error } = useListing(path, "", nav.revision);
  if (error) return <small>Unavailable</small>;
  return data?.entries
    .filter((e) => e.folder)
    .map((entry) => <Branch key={entry.path} entry={entry} nav={nav} />);
}
