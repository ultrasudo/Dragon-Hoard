import { BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "./Dialog";
import "./pdfBook.css";

GlobalWorkerOptions.workerSrc = worker;

// Render one page at a time. No document scripts, forms or links are mounted.
function Page({
  pdf,
  number,
  full = false,
}: {
  pdf: PDFDocumentProxy;
  number: number;
  full?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let task: RenderTask | undefined;
    async function paint() {
      const page = await pdf.getPage(number);
      if (!active) return;
      const { width, height } = page.getViewport({ scale: 1 });
      const edge = full ? 2500 : 640;
      const viewport = page.getViewport({
        scale: edge / Math.max(width, height),
      });
      const target = canvas.current!;
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      task = page.render({ canvas: target, viewport });
      await task.promise;
      page.cleanup();
    }
    paint().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [pdf, number, full]);
  return failed ? (
    <p role="alert">This page could not be displayed.</p>
  ) : (
    <canvas ref={canvas} aria-label={"Page " + number} />
  );
}

export default function PdfBook({
  url,
  name,
  cover,
}: {
  url: string;
  name: string;
  cover: ReactNode;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState(1);
  useEffect(() => {
    let active = true;
    // Seek using the library's range endpoint instead of preloading a large book.
    const task = getDocument({
      url,
      disableAutoFetch: true,
      disableStream: true,
      useWasm: false,
    });
    task.promise
      .then((doc) => {
        if (active) setPdf(doc);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      void task.destroy();
    };
  }, [url]);
  if (!pdf)
    return (
      <>
        {cover}
        <p className="book-note">
          {failed
            ? "PDF preview unavailable. Download the book to open it in your reader."
            : "Opening PDF…"}
        </p>
      </>
    );
  return (
    <>
      {cover || <Page pdf={pdf} number={1} />}
      <button className="read-pdf" onClick={() => setOpen(true)}>
        <BookOpen />
        Read PDF · {pdf.numPages} {pdf.numPages === 1 ? "page" : "pages"}
      </button>
      {open &&
        createPortal(
          <Dialog title={name} busy={false} close={() => setOpen(false)}>
            <div className="book-page" key={number}>
              <Page pdf={pdf} number={number} full />
            </div>
            <footer>
              <button
                aria-label="Previous page"
                disabled={number === 1}
                onClick={() => setNumber(number - 1)}
              >
                <ChevronLeft />
              </button>
              <label>
                Page
                <input
                  type="number"
                  key={number}
                  min={1}
                  max={pdf.numPages}
                  defaultValue={number}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  onBlur={(e) => {
                    const next = e.currentTarget.valueAsNumber;
                    if (
                      Number.isInteger(next) &&
                      next >= 1 &&
                      next <= pdf.numPages
                    )
                      setNumber(next);
                    else e.currentTarget.value = String(number);
                  }}
                />{" "}
                of {pdf.numPages}
              </label>
              <button
                aria-label="Next page"
                disabled={number === pdf.numPages}
                onClick={() => setNumber(number + 1)}
              >
                <ChevronRight />
              </button>
            </footer>
          </Dialog>,
          document.body,
        )}
    </>
  );
}
