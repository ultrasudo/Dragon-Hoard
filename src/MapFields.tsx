import { FolderPlus, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Picker } from "./ImportPicker";
import { mapRoles, type MapRole } from "./materialMaps";
import { materialQualities, type MaterialQuality } from "./modelFiles";

export function MapField({
  name,
  value,
  change,
}: {
  name: string;
  value: MapRole;
  change: (value: MapRole) => void;
}) {
  return (
    <select
      aria-label={"Map type for " + name}
      title="Map type"
      value={value}
      onChange={(event) => change(event.target.value as MapRole)}
    >
      {mapRoles.map((role) => (
        <option key={role}>{role}</option>
      ))}
    </select>
  );
}

export function QualityField({
  name,
  value,
  change,
}: {
  name: string;
  value: MaterialQuality;
  change: (value: MaterialQuality) => void;
}) {
  return (
    <select
      aria-label={"Quality for " + name}
      title="Quality"
      value={value}
      onChange={(event) => change(event.target.value as MaterialQuality)}
    >
      {materialQualities.map((level) => (
        <option key={level}>{level}</option>
      ))}
    </select>
  );
}

export function MaterialToolbar({
  title,
  kind,
  choose,
  children,
}: {
  title: ReactNode;
  kind: "Dependency" | "Material";
  choose: (files: File[]) => void;
  children?: ReactNode;
}) {
  return (
    <div className="material-toolbar">
      <h3>{title}</h3>
      <div
        className="material-actions"
        role="group"
        aria-label={
          kind === "Dependency" ? "Add dependencies" : "Add material files"
        }
      >
        {children}
        <Picker
          title="Add files"
          inputLabel={kind + " files"}
          choose={choose}
          multiple
        >
          <Plus />
        </Picker>
        <Picker
          title="Add folder"
          inputLabel={kind + " folder"}
          choose={choose}
          directory
          multiple
        >
          <FolderPlus />
        </Picker>
      </div>
    </div>
  );
}
