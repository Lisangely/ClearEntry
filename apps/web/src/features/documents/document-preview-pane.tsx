import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type {
  DocumentSelection,
  OcrSegmentDto,
  SourceLocation,
} from "@clearentry/shared";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Button } from "@/components/ui/button";
import { downloadDocumentFile, fetchDocumentBlob } from "@/services/documents";
import {
  boxesIntersect,
  clientPointToNormalized,
  mergeNormalizedBoxes,
  normalizedBoxFromPoints,
} from "@/features/documents/selection-coordinates";
import {
  openPdfDocument,
  renderPdfPageToObjectUrl,
} from "@/features/ocr/pdf-page-renderer";

export interface DocumentPreviewHighlight {
  locations: SourceLocation[];
  label?: string | null;
  calculated?: boolean;
  calculatedNote?: string | null;
}

export type DocumentSelectionMode = "idle" | "text" | "region";

interface DocumentPreviewPaneProps {
  document: {
    id: string;
    originalFilename: string;
    mimeType: string;
    previewable: boolean;
    downloadUrl: string;
  } | null;
  highlight?: DocumentPreviewHighlight | null;
  selectionMode?: DocumentSelectionMode;
  ocrSegments?: OcrSegmentDto[];
  onSelectionModeChange?: (mode: DocumentSelectionMode) => void;
  onSelection?: (selection: DocumentSelection) => void;
  activeSelection?: DocumentSelection | null;
}

function transformBox(
  box: NonNullable<SourceLocation["boundingBox"]>,
  rotation: 0 | 90 | 180 | 270,
) {
  switch (rotation) {
    case 90:
      return {
        x: 1 - box.y - box.height,
        y: box.x,
        width: box.height,
        height: box.width,
      };
    case 180:
      return {
        x: 1 - box.x - box.width,
        y: 1 - box.y - box.height,
        width: box.width,
        height: box.height,
      };
    case 270:
      return {
        x: box.y,
        y: 1 - box.x - box.width,
        width: box.height,
        height: box.width,
      };
    default:
      return box;
  }
}

export function DocumentPreviewPane({
  document,
  highlight = null,
  selectionMode = "idle",
  ocrSegments = [],
  onSelectionModeChange,
  onSelection,
  activeSelection = null,
}: DocumentPreviewPaneProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [usePageRender, setUsePageRender] = useState(false);
  const [pdfEpoch, setPdfEpoch] = useState(0);
  const [draftSegmentIds, setDraftSegmentIds] = useState<string[]>([]);
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [dragCurrent, setDragCurrent] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);

  const highlightPage = highlight?.locations[0]?.pageNumber ?? null;
  const selecting = selectionMode !== "idle";

  useEffect(() => {
    if (highlightPage != null && highlightPage !== pageNumber) {
      setPageNumber(highlightPage);
    }
  }, [highlightPage, pageNumber]);

  useEffect(() => {
    if (selecting && rotation !== 0) {
      setRotation(0);
    }
  }, [selecting, rotation]);

  useEffect(() => {
    setDraftSegmentIds([]);
    setDragOrigin(null);
    setDragCurrent(null);
  }, [selectionMode, pageNumber]);

  // Load PDF once via download URL (client PDF.js). Avoid Free /pages 502.
  useEffect(() => {
    let cancelled = false;
    let openedPdf: PDFDocumentProxy | null = null;

    async function loadDocument() {
      if (!document?.previewable) {
        setObjectUrl(null);
        setError(null);
        setLoading(false);
        setUsePageRender(false);
        setPageCount(1);
        pdfRef.current = null;
        return;
      }

      const isPdf = document.mimeType === "application/pdf";
      const isImage =
        document.mimeType === "image/jpeg" ||
        document.mimeType === "image/png";

      setLoading(true);
      setError(null);
      setObjectUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return null;
      });
      setPageNumber(1);

      try {
        if (isPdf) {
          const blob = await fetchDocumentBlob(document, true);
          if (cancelled) return;
          const data = await blob.arrayBuffer();
          if (cancelled) return;
          openedPdf = await openPdfDocument(data);
          if (cancelled) {
            await openedPdf.destroy().catch(() => undefined);
            return;
          }
          pdfRef.current = openedPdf;
          setUsePageRender(true);
          setPageCount(Math.max(1, openedPdf.numPages));
          setPdfEpoch((value) => value + 1);
        } else if (isImage) {
          pdfRef.current = null;
          const blob = await fetchDocumentBlob(document, true);
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          setUsePageRender(false);
          setPageCount(1);
          setObjectUrl(url);
          setLoading(false);
        } else {
          pdfRef.current = null;
          const blob = await fetchDocumentBlob(document, true);
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          setUsePageRender(false);
          setObjectUrl(url);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Unable to preview document",
          );
          setLoading(false);
        }
      }
    }

    void loadDocument();

    return () => {
      cancelled = true;
      const current = pdfRef.current;
      pdfRef.current = null;
      if (openedPdf && openedPdf !== current) {
        void openedPdf.destroy().catch(() => undefined);
      }
      if (current) {
        void current.destroy().catch(() => undefined);
      }
    };
  }, [document?.id, document?.mimeType, document?.previewable]);

  // Render the active PDF page client-side whenever page changes.
  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    const pdf = pdfRef.current;
    if (!document?.previewable || document.mimeType !== "application/pdf") {
      return;
    }
    if (!pdf) {
      return;
    }

    async function renderPage() {
      setLoading(true);
      setError(null);
      try {
        const rendered = await renderPdfPageToObjectUrl(pdf!, pageNumber, {
          maxEdgePx: 1600,
        });
        if (cancelled) {
          URL.revokeObjectURL(rendered.objectUrl);
          return;
        }
        createdUrl = rendered.objectUrl;
        setObjectUrl((previous) => {
          if (previous) URL.revokeObjectURL(previous);
          return createdUrl;
        });
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to render PDF page in browser",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void renderPage();

    return () => {
      cancelled = true;
    };
  }, [document?.id, document?.mimeType, document?.previewable, pageNumber, pdfEpoch]);

  const boxes = useMemo(() => {
    if (!highlight?.locations?.length) return [];
    return highlight.locations
      .filter((location) => location.pageNumber === pageNumber)
      .map((location) => location.boundingBox)
      .filter(
        (box): box is NonNullable<SourceLocation["boundingBox"]> => box != null,
      )
      .map((box) => transformBox(box, rotation));
  }, [highlight, pageNumber, rotation]);

  const pageSegments = useMemo(
    () =>
      ocrSegments
        .filter((segment) => segment.pageNumber === pageNumber)
        .filter((segment) => segment.boundingBox != null),
    [ocrSegments, pageNumber],
  );

  const dragBox =
    dragOrigin && dragCurrent
      ? normalizedBoxFromPoints(dragOrigin, dragCurrent)
      : null;

  const hasSourceUnavailable =
    Boolean(highlight) &&
    !highlight?.calculated &&
    (highlight?.locations.length === 0 ||
      highlight?.locations.every((location) => location.boundingBox == null));

  function emitTextSelection(ids: string[]) {
    const selected = pageSegments
      .filter((segment) => ids.includes(segment.id))
      .sort((a, b) => (a.readingOrder ?? 0) - (b.readingOrder ?? 0));
    if (selected.length === 0) return;
    const boxesForMerge = selected
      .map((segment) => segment.boundingBox)
      .filter(
        (box): box is NonNullable<OcrSegmentDto["boundingBox"]> => box != null,
      );
    onSelection?.({
      text: selected.map((segment) => segment.text).join(" ").trim(),
      pageNumber,
      boundingBoxes: boxesForMerge,
      method: "ocr_text_selection",
      segmentIds: selected.map((segment) => segment.id),
    });
  }

  function finishRegionSelection() {
    if (!dragBox || dragBox.width < 0.005 || dragBox.height < 0.005) {
      setDragOrigin(null);
      setDragCurrent(null);
      return;
    }
    const hits = pageSegments
      .filter(
        (segment) =>
          segment.boundingBox != null &&
          boxesIntersect(dragBox, segment.boundingBox),
      )
      .sort((a, b) => (a.readingOrder ?? 0) - (b.readingOrder ?? 0));
    const text = hits.map((segment) => segment.text).join(" ").trim();
    const boundingBoxes = hits
      .map((segment) => segment.boundingBox)
      .filter(
        (box): box is NonNullable<OcrSegmentDto["boundingBox"]> => box != null,
      );
    onSelection?.({
      text,
      pageNumber,
      boundingBoxes: boundingBoxes.length > 0 ? boundingBoxes : [dragBox],
      method: hits.length > 0 ? "region_selection" : "region_ocr",
      segmentIds: hits.map((segment) => segment.id),
    });
    setDragOrigin(null);
    setDragCurrent(null);
  }

  if (!document) {
    return (
      <div className="flex min-h-[420px] items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 px-4 text-center text-sm text-muted-foreground">
        No source document available.
      </div>
    );
  }

  const isPdf = document.mimeType === "application/pdf";
  const isImage =
    document.mimeType === "image/jpeg" || document.mimeType === "image/png";

  if (!document.previewable) {
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border bg-muted/20 px-4 text-center">
        <p className="text-sm text-muted-foreground">
          Inline preview is available for PDF and image files. Download the
          spreadsheet or CSV to compare extracted values.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void downloadDocumentFile(document);
          }}
        >
          Download original file
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {(isPdf || usePageRender) && pageCount > 1 ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pageNumber <= 1 || loading}
              onClick={() => setPageNumber((value) => Math.max(1, value - 1))}
            >
              Previous page
            </Button>
            <span className="text-xs text-muted-foreground">
              Page {pageNumber} of {pageCount}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pageNumber >= pageCount || loading}
              onClick={() =>
                setPageNumber((value) => Math.min(pageCount, value + 1))
              }
            >
              Next page
            </Button>
          </>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setZoom((value) => Math.max(0.5, Number((value - 0.25).toFixed(2))))
          }
        >
          Zoom out
        </Button>
        <span className="text-xs text-muted-foreground">
          {Math.round(zoom * 100)}%
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            setZoom((value) => Math.min(3, Number((value + 0.25).toFixed(2))))
          }
        >
          Zoom in
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={selecting}
          onClick={() =>
            setRotation((value) => ((value + 90) % 360) as 0 | 90 | 180 | 270)
          }
        >
          Rotate
        </Button>
        {onSelectionModeChange ? (
          <>
            <Button
              type="button"
              size="sm"
              variant={selectionMode === "text" ? "default" : "outline"}
              onClick={() =>
                onSelectionModeChange(
                  selectionMode === "text" ? "idle" : "text",
                )
              }
            >
              Select From Document
            </Button>
            <Button
              type="button"
              size="sm"
              variant={selectionMode === "region" ? "default" : "outline"}
              onClick={() =>
                onSelectionModeChange(
                  selectionMode === "region" ? "idle" : "region",
                )
              }
            >
              Draw Region
            </Button>
            {selecting ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onSelectionModeChange("idle")}
              >
                Exit selection
              </Button>
            ) : null}
          </>
        ) : null}
      </div>

      {selecting ? (
        <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          Selection mode active
          {selectionMode === "text"
            ? " — click OCR words (Shift+click to extend)."
            : " — drag a rectangle on the page."}{" "}
          Rotation is locked at 0° while selecting.
        </p>
      ) : null}

      {highlight?.label ? (
        <p className="text-xs text-muted-foreground">
          Selected: {highlight.label}
          {highlight.calculated
            ? ` · Calculated — ${highlight.calculatedNote ?? "no direct source on the document"}`
            : null}
        </p>
      ) : null}

      {hasSourceUnavailable ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Source location unavailable
        </p>
      ) : null}

      <div className="min-h-[420px] overflow-auto rounded-lg border border-border bg-muted/30">
        {loading ? (
          <div className="flex h-[420px] items-center justify-center">
            <LoadingIndicator label="Loading document preview" />
          </div>
        ) : null}

        {!loading && error ? (
          <div className="flex h-[420px] items-center justify-center px-6 text-center text-sm text-muted-foreground">
            {error}
          </div>
        ) : null}

        {!loading && !error && objectUrl && (isPdf || isImage) ? (
          <div className="flex min-h-[420px] items-start justify-center p-4">
            <div
              ref={pageRef}
              className={`relative origin-top ${
                selecting ? "cursor-crosshair" : ""
              }`}
              style={{
                transform: `scale(${zoom}) rotate(${rotation}deg)`,
                transformOrigin: "top center",
              }}
              onMouseDown={(event) => {
                if (selectionMode !== "region" || !pageRef.current) return;
                event.preventDefault();
                const rect = pageRef.current.getBoundingClientRect();
                const point = clientPointToNormalized(
                  event.clientX,
                  event.clientY,
                  rect,
                );
                setDragOrigin(point);
                setDragCurrent(point);
              }}
              onMouseMove={(event) => {
                if (selectionMode !== "region" || !dragOrigin || !pageRef.current) {
                  return;
                }
                const rect = pageRef.current.getBoundingClientRect();
                setDragCurrent(
                  clientPointToNormalized(event.clientX, event.clientY, rect),
                );
              }}
              onMouseUp={() => {
                if (selectionMode === "region") {
                  finishRegionSelection();
                }
              }}
              onMouseLeave={() => {
                if (selectionMode === "region" && dragOrigin) {
                  finishRegionSelection();
                }
              }}
            >
              <img
                src={objectUrl}
                alt={`${document.originalFilename} page ${pageNumber}`}
                className="max-w-full object-contain shadow-sm"
                draggable={false}
              />
              {boxes.map((box, index) => (
                <div
                  key={`${box.x}-${box.y}-${index}`}
                  className="pointer-events-none absolute border-2 border-amber-500 bg-amber-400/30"
                  style={{
                    left: `${box.x * 100}%`,
                    top: `${box.y * 100}%`,
                    width: `${box.width * 100}%`,
                    height: `${box.height * 100}%`,
                  }}
                />
              ))}
              {selectionMode === "text"
                ? pageSegments.map((segment) => {
                    const box = segment.boundingBox!;
                    const active = draftSegmentIds.includes(segment.id);
                    return (
                      <button
                        key={segment.id}
                        type="button"
                        title={segment.text}
                        className={`absolute border ${
                          active
                            ? "border-sky-600 bg-sky-400/40"
                            : "border-transparent bg-transparent hover:border-sky-400 hover:bg-sky-300/20"
                        }`}
                        style={{
                          left: `${box.x * 100}%`,
                          top: `${box.y * 100}%`,
                          width: `${box.width * 100}%`,
                          height: `${box.height * 100}%`,
                        }}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          const next = event.shiftKey
                            ? draftSegmentIds.includes(segment.id)
                              ? draftSegmentIds.filter((id) => id !== segment.id)
                              : [...draftSegmentIds, segment.id]
                            : [segment.id];
                          setDraftSegmentIds(next);
                          emitTextSelection(next);
                        }}
                      />
                    );
                  })
                : null}
              {dragBox ? (
                <div
                  className="pointer-events-none absolute border-2 border-sky-600 bg-sky-400/25"
                  style={{
                    left: `${dragBox.x * 100}%`,
                    top: `${dragBox.y * 100}%`,
                    width: `${dragBox.width * 100}%`,
                    height: `${dragBox.height * 100}%`,
                  }}
                />
              ) : null}
              {activeSelection?.pageNumber === pageNumber &&
              mergeNormalizedBoxes(activeSelection.boundingBoxes) ? (
                <div
                  className="pointer-events-none absolute border-2 border-emerald-600 bg-emerald-400/20"
                  style={{
                    left: `${mergeNormalizedBoxes(activeSelection.boundingBoxes)!.x * 100}%`,
                    top: `${mergeNormalizedBoxes(activeSelection.boundingBoxes)!.y * 100}%`,
                    width: `${mergeNormalizedBoxes(activeSelection.boundingBoxes)!.width * 100}%`,
                    height: `${mergeNormalizedBoxes(activeSelection.boundingBoxes)!.height * 100}%`,
                  }}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
