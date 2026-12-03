"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";

export default function PdfPreview({ bytes, ko }: { bytes: Uint8Array<ArrayBuffer>; ko: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [loadError, setLoadError] = useState(false);
  const [renderError, setRenderError] = useState(false);

  useEffect(() => {
    let active = true;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      if (!active) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href;
      task = pdfjs.getDocument({ data: bytes.slice(), useWasm: false, enableXfa: false });
      const loaded = await task.promise;
      if (active) setDocument(loaded);
    }
    void load().catch(() => { if (active) setLoadError(true); });
    return () => {
      active = false;
      void task?.destroy().catch(() => {});
    };
  }, [bytes]);

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const surface = canvas.current;
    if (!surface || !document || width <= 0) return;
    let active = true;
    let task: RenderTask | undefined;
    setRenderError(false);
    async function render(pdf: PDFDocumentProxy, surface: HTMLCanvasElement) {
      const sheet = await pdf.getPage(page);
      if (!active) return;
      const natural = sheet.getViewport({ scale: 1 });
      const scale = width * zoom / natural.width;
      const display = sheet.getViewport({ scale });
      const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(4_000_000 / (display.width * display.height)));
      const scaled = sheet.getViewport({ scale: scale * density });
      surface.width = Math.max(1, Math.floor(scaled.width));
      surface.height = Math.max(1, Math.floor(scaled.height));
      surface.style.width = `${display.width}px`;
      surface.style.height = `${display.height}px`;
      task = sheet.render({ canvas: surface, viewport: scaled });
      await task.promise;
    }
    void render(document, surface).catch(() => { if (active) setRenderError(true); });
    return () => {
      active = false;
      task?.cancel();
    };
  }, [document, page, width, zoom]);

  const failed = loadError || renderError;
  return (
    <>
      {document && !loadError && <div className="pdf-controls">
        <button type="button" disabled={page <= 1} onClick={() => { setPage(page - 1); viewport.current?.scrollTo(0, 0); }}>
          {ko ? "이전" : "Previous"}
        </button>
        <span aria-live="polite">{page} / {document.numPages}</span>
        <button type="button" disabled={page >= document.numPages} onClick={() => { setPage(page + 1); viewport.current?.scrollTo(0, 0); }}>
          {ko ? "다음" : "Next"}
        </button>
        <button type="button" disabled={zoom === 1} aria-label={ko ? "축소" : "Zoom out"} onClick={() => setZoom(zoom - 0.5)}>−</button>
        <button type="button" disabled={zoom === 3} aria-label={ko ? "확대" : "Zoom in"} onClick={() => setZoom(zoom + 0.5)}>+</button>
      </div>}
      {failed && <p role="status">{ko ? "미리보기를 표시할 수 없습니다. 새 탭에서 열거나 다운로드해 주세요." : "Preview unavailable. Open the PDF in a new tab or download it."}</p>}
      {!failed && !document && <p role="status">{ko ? "PDF를 불러오는 중입니다." : "Loading PDF…"}</p>}
      <div className="pdf-viewport" ref={viewport} hidden={loadError}>
        <canvas ref={canvas} hidden={!document || failed} role="img" aria-label={ko ? `PDF ${page}페이지` : `PDF page ${page}`} />
      </div>
    </>
  );
}
