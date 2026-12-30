import { useEffect, useState } from "react";
import { bytes } from "./api";
import { fileContents, readPrefix, textLimit } from "./fileContents";

type Props = { url: string; size: number };

export function FilePreview({ url, size, note }: Props & { note?: string }) {
  const [sample, setSample] = useState<ReturnType<
    typeof fileContents
  > | null>();
  useEffect(() => {
    const controller = new AbortController();
    readPrefix(url, size, textLimit, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted)
          setSample(fileContents(new Uint8Array(data), size));
      })
      .catch(() => {
        if (!controller.signal.aborted) setSample(null);
      });
    return () => controller.abort();
  }, [url, size]);

  if (!sample)
    return (
      <p>
        {sample === null ? "Could not read file contents." : "Reading file…"}
      </p>
    );
  return (
    <div className="file-preview">
      {note && <small>{note}</small>}
      <small>
        {sample.label}
        {sample.count < size && " · First " + bytes(sample.count)}
      </small>
      <pre
        className={sample.binary ? "binary" : undefined}
        aria-label="File contents"
        tabIndex={0}
      >
        {sample.text}
      </pre>
    </div>
  );
}

export function FontPreview({ url, size }: Props) {
  const [family, setFamily] = useState<string | null>();
  useEffect(() => {
    const controller = new AbortController();
    let font: FontFace | undefined;
    const name = "HoardFont" + Math.random().toString(36).slice(2);
    readPrefix(url, size, size, controller.signal)
      .then((data) => new FontFace(name, data).load())
      .then((loaded) => {
        if (controller.signal.aborted) return;
        document.fonts.add(loaded);
        font = loaded;
        setFamily(name);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFamily(null);
      });
    return () => {
      controller.abort();
      if (font) document.fonts.delete(font);
    };
  }, [url, size]);
  if (family === null)
    return (
      <FilePreview url={url} size={size} note="Font preview unavailable." />
    );
  if (!family) return <p>Loading font…</p>;
  return (
    <div className="font-preview" style={{ fontFamily: family }}>
      <div>Aa Gg</div>
      ABCDEFGHIJKLMNOPQRSTUVWXYZ
      <br />
      abcdefghijklmnopqrstuvwxyz
      <br />
      0123456789 !?&amp;#
    </div>
  );
}
