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
