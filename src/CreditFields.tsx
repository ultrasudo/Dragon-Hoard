import { ExternalLink } from "lucide-react";
import {
  creatorLimit,
  licenseLimit,
  sourceLimit,
  sourceLink,
  type Credits,
} from "./assetDetails";

interface Props {
  fields: Credits;
  disabled: boolean;
  change: (next: Credits) => void;
  onError: (message: string) => void;
}

const fields = [
  ["creator", "Publisher / creator", "Studio or artist", creatorLimit],
  ["source", "Source", "URL or store name", sourceLimit],
  ["license", "License", "CC BY 4.0, commercial license or URL", licenseLimit],
] as const;

export function CreditFields({
  fields: values,
  disabled,
  change,
  onError,
}: Props) {
  return fields.map(([key, label, placeholder, limit]) => {
    const link = key !== "creator" && sourceLink(values[key]);
    return (
      <div key={key} className="source-field">
        <label className="field">
          {label}
          <input
            value={values[key]}
            maxLength={limit}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(event) =>
              change({ ...values, [key]: event.target.value })
            }
          />
        </label>
        {link && (
          <a
            href={link}
            aria-label={"Open " + key + " in browser"}
            title={link}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (!window.desktop) return;
              e.preventDefault();
              window.desktop
                .openSource(link)
                .catch(() =>
                  onError("Could not open the " + key + " in your browser."),
                );
            }}
          >
            <ExternalLink />
          </a>
        )}
      </div>
    );
  });
}
