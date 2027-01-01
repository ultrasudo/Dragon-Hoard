import { useEffect, useState, type ReactNode } from "react";
import { LayoutGrid, List, RotateCcw, Settings2 } from "lucide-react";
import { defaultLayout, parseLayout, type Layout } from "./layout";

const key = "dragon-hoard.layout";

export function useLayout() {
  const [layout, setLayout] = useState(defaultLayout);
  const [error, report] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const saved = window.desktop
          ? await window.desktop.layout()
          : JSON.parse(localStorage.getItem(key) ?? "null");
        setLayout(parseLayout(saved));
      } catch {
        report("Could not read saved preferences.");
      } finally {
        setReady(true);
      }
    }
    void load();
  }, []);

  async function change(patch: Partial<Layout>) {
    const next = { ...layout, ...patch };
    setLayout(next);
    try {
      if (window.desktop) await window.desktop.saveLayout(next);
      else localStorage.setItem(key, JSON.stringify(next));
      report("");
    } catch {
      report("Changes apply to this session only.");
    }
  }
  return { layout, change, error, ready };
}

type Preferences = ReturnType<typeof useLayout>;

export function ViewSwitch({ layout, change, ready }: Preferences) {
  return (
    <div className="view-switch" role="group" aria-label="Gallery layout">
      {(["grid", "list"] as const).map((view) => {
        const Icon = view === "grid" ? LayoutGrid : List;
        const name = view === "grid" ? "Grid view" : "List view";
        return (
          <button
            key={view}
            title={name}
            aria-label={name}
            disabled={!ready}
            aria-pressed={layout.view === view}
            onClick={() => change({ view })}
          >
            <Icon />
          </button>
        );
      })}
    </div>
  );
}

export function Settings({
  preferences,
  children,
}: {
  preferences: Preferences;
  children?: ReactNode;
}) {
  const { layout, change, ready, error } = preferences;
  return (
    <>
      <button
        className="settings-button icon-button"
        popoverTarget="settings"
        aria-label="Settings"
        title="Settings"
      >
        <Settings2 />
      </button>
      <div id="settings" popover="auto" aria-label="Settings" role="dialog">
        <div className="settings-heading">
          <h2>Settings</h2>
          <button
            disabled={!ready}
            onClick={() => change(defaultLayout)}
            title="Reset layout"
          >
            <RotateCcw />
            Reset layout
          </button>
        </div>
        <fieldset disabled={!ready}>
          <legend>Appearance</legend>
          <label>
            Thumbnail size
            <input
              type="range"
              min="0"
              max="4"
              step="1"
              value={layout.size}
              onChange={(e) => change({ size: e.target.valueAsNumber })}
            />
          </label>
          <label className="sidebar-setting">
            Show sidebar
            <input
              type="checkbox"
              checked={layout.sidebar}
              onChange={(e) => change({ sidebar: e.target.checked })}
            />
          </label>
          <label>
            Show asset details
            <input
              type="checkbox"
              checked={layout.details}
              onChange={(e) => change({ details: e.target.checked })}
            />
          </label>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {children}
      </div>
    </>
  );
}
