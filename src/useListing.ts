import { useState, useEffect } from "react";
import type { Listing } from "./library";
import { list } from "./api";
export function useListing(path: string, q: string, revision: number) {
  const [data, setData] = useState<Listing | null>();
  const [error, setError] = useState("");
  useEffect(() => {
    const control = new AbortController();
    setError("");
    setData(undefined);
    const timer = setTimeout(
      () => {
        list(path, q, control.signal)
          .then((result) => {
            if (!control.signal.aborted) setData(result);
          })
          .catch((e) => {
            if (!control.signal.aborted) setError(e.message);
          });
      },
      q ? 240 : 0,
    );
    return () => {
      clearTimeout(timer);
      control.abort();
    };
  }, [path, q, revision]);
  return { data, error };
}
