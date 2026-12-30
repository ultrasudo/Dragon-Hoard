import { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import { previewUrl } from "./artwork";

interface Props {
  ids: string[];
  current: string;
  busy: boolean;
  choose: (id: string) => void;
}

export function PreviewGallery({ ids, current, busy, choose }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLButtonElement>(null);
  const index = ids.indexOf(current);
  const multiple = ids.length > 1;

  useEffect(() => {
    if (strip.current?.contains(document.activeElement))
      active.current?.focus({ preventScroll: true });
    active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, index]);

  function move(offset: number) {
    choose(ids[(index + offset + ids.length) % ids.length]);
  }

  return (
    <>
      <div className="featured">
        <img alt="Selected preview" src={previewUrl(current)} />
      </div>
      <div
        className="preview-navigation"
        role="group"
        aria-label="Browse previews"
        onKeyDown={(event) => {
          if (busy || !multiple) return;
          switch (event.key) {
            case "ArrowLeft":
              move(-1);
              break;
            case "ArrowRight":
              move(1);
              break;
            case "Home":
              choose(ids[0]);
              break;
            case "End":
              choose(ids[ids.length - 1]);
              break;
            default:
              return;
          }
          event.preventDefault();
        }}
      >
        {multiple && (
          <button
            aria-label="Previous preview"
            disabled={busy}
            onClick={() => move(-1)}
          >
            <ChevronLeft />
          </button>
        )}
        <div className="strip" ref={strip}>
          {ids.map((id, i) => (
            <button
              key={id}
              ref={id === current ? active : undefined}
              aria-label={"Preview " + (i + 1)}
              aria-pressed={id === current}
              tabIndex={id === current ? 0 : -1}
              disabled={busy}
              onClick={() => choose(id)}
            >
              <img loading="lazy" alt="" src={previewUrl(id, true)} />
              {!i && <Star />}
            </button>
          ))}
        </div>
        {multiple && (
          <button
            aria-label="Next preview"
            disabled={busy}
            onClick={() => move(1)}
          >
            <ChevronRight />
          </button>
        )}
      </div>
    </>
  );
}
