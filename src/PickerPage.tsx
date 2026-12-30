import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Gallery } from "./catalog";
import { pageSize } from "./limits";

export function usePickerPage(
  filters: Record<string, string>,
  library?: string,
) {
  const [q, search] = useState("");
  const [offset, page] = useState(0);
  const [data, setData] = useState<Gallery>();
  const [failed, setFailed] = useState(false);
  const query = new URLSearchParams({
    q,
    offset: String(offset),
    ...filters,
  }).toString();
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setFailed(false);
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch("/api/gallery?" + query, {
            signal: controller.signal,
          });
          if (!response.ok) throw new Error();
          const gallery: Gallery = await response.json();
          if (library && gallery.id !== library) throw new Error();
          if (!controller.signal.aborted) setData(gallery);
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        }
      },
      q ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, q, library]);

  function find(value: string) {
    search(value);
    page(0);
  }
  return { q, find, offset, page, data, failed };
}

export function PickerPages({
  matched,
  offset,
  page,
  noun = "assets",
}: {
  matched: number;
  offset: number;
  page: (offset: number) => void;
  noun?: string;
}) {
  if (matched <= pageSize && !offset) return null;
  return (
    <div className="pages">
      <button
        aria-label={"Previous " + noun}
        disabled={!offset}
        onClick={() => page(offset - pageSize)}
      >
        <ChevronLeft />
      </button>
      {offset / pageSize + 1}/{Math.ceil(matched / pageSize)}
      <button
        aria-label={"Next " + noun}
        disabled={offset + pageSize >= matched}
        onClick={() => page(offset + pageSize)}
      >
        <ChevronRight />
      </button>
    </div>
  );
}
