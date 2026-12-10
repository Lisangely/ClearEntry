import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Download, Eye, FileText, ScanLine, ScanSearch, Trash2 } from "lucide-react";
import {
  DOCUMENT_TYPES,
  documentTypeLabel,
  extractionStatusLabel,
  formatFileSize,
  type DocumentExtraction,
  type DocumentType,
  type ExtractionJob,
  type ProductTotals,
  type ShipmentDetails,
  type ShipmentDocument,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { SearchInput } from "@/components/search-input";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { DocumentPreviewDialog } from "@/features/documents/document-preview-dialog";
import { DocumentUploadZone } from "@/features/documents/document-upload-zone";
import { createBrowserOcrProvider } from "@/features/ocr/browser-ocr-provider";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";
import { ApiError } from "@/services/api";
import {
  deleteDocument,
  downloadDocumentFile,
  fetchDocumentBlob,
  listShipmentDocuments,
  uploadShipmentDocument,
} from "@/services/documents";
import {
  cancelBrowserOcr,
  extractDocument,
  getAiExtractionSettings,
  getAiScanJob,
  getDocumentReview,
  getExtractionJob,
  startAiScan,
  submitBrowserOcr,
} from "@/services/extractions";

/** Spreadsheets must use server cell parsing — never Browser OCR / Tesseract. */
function isSpreadsheetDocument(document: ShipmentDocument) {
  const mime = (document.mimeType ?? "").toLowerCase();
  const name = (document.originalFilename ?? "").toLowerCase();
  return (
    mime === "text/csv" ||
    mime === "application/csv" ||
    mime === "application/vnd.ms-excel" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime.includes("spreadsheet") ||
    /\.(xlsx|xls|csv)$/.test(name)
  );
}

interface ShipmentDocumentsPanelProps {
  shipment: ShipmentDetails;
  onDocumentCountChange?: (documentCount: number) => void;
  onProductsImported?: (meta: ProductTotals) => void;
}

type LoadState = "loading" | "ready" | "error";

export function ShipmentDocumentsPanel({
  shipment,
  onDocumentCountChange,
}: ShipmentDocumentsPanelProps) {
  const { pushToast } = useToast();
  const [documents, setDocuments] = useState<ShipmentDocument[]>([]);
  const [documentCount, setDocumentCount] = useState(shipment.documentCount);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<DocumentType | "all">("all");
  const [uploading, setUploading] = useState(false);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [scanJobs, setScanJobs] = useState<Record<string, ExtractionJob | null>>(
    {},
  );
  const [latestByDocument, setLatestByDocument] = useState<
    Record<string, DocumentExtraction | null>
  >({});
  const [previewTarget, setPreviewTarget] = useState<ShipmentDocument | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<ShipmentDocument | null>(
    null,
  );
  const [browserOcrEnabled, setBrowserOcrEnabled] = useState(false);
  const [ocrLanguage, setOcrLanguage] = useState("eng");
  const [ocrMaxPages, setOcrMaxPages] = useState(20);
  const browserAbortRef = useRef<Record<string, AbortController>>({});

  useEffect(() => {
    let cancelled = false;
    void getAiExtractionSettings()
      .then((settings) => {
        if (cancelled) return;
        setBrowserOcrEnabled(Boolean(settings.browserOcrEnabled));
        setOcrLanguage(settings.ocrLanguage || "eng");
        setOcrMaxPages(settings.ocrMaxPages || 20);
      })
      .catch(() => {
        // Keep server OCR path if settings cannot be loaded.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadDocuments = useCallback(async () => {
    setLoadState("loading");
    setError(null);

    try {
      const response = await listShipmentDocuments(shipment.id, {
        search,
        documentType: typeFilter,
      });
      setDocuments(response.data);
      setDocumentCount(response.meta.documentCount);
      onDocumentCountChange?.(response.meta.documentCount);

      const latestEntries = await Promise.all(
        response.data.map(async (doc) => {
          try {
            const review = await getDocumentReview(doc.id);
            return [doc.id, review] as const;
          } catch {
            return [doc.id, null] as const;
          }
        }),
      );
      setLatestByDocument(Object.fromEntries(latestEntries));

      const jobEntries = await Promise.all(
        response.data.map(async (doc) => {
          try {
            const job = await getAiScanJob(doc.id);
            return [doc.id, job] as const;
          } catch {
            return [doc.id, null] as const;
          }
        }),
      );
      setScanJobs(Object.fromEntries(jobEntries));
      setLoadState("ready");
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to load documents";
      setError(message);
      setLoadState("error");
    }
  }, [shipment.id, search, typeFilter, onDocumentCountChange]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadDocuments();
    }, 250);
    return () => window.clearTimeout(handle);
  }, [loadDocuments]);

  async function handleUpload(input: {
    file: File;
    documentType: DocumentType;
    notes?: string;
  }) {
    setUploading(true);
    try {
      const response = await uploadShipmentDocument(shipment.id, input);
      setDocumentCount(response.meta.documentCount);
      onDocumentCountChange?.(response.meta.documentCount);
      pushToast({
        tone: "success",
        title: "Document uploaded",
        description: `${response.data.originalFilename} was attached. Starting scan…`,
      });
      await loadDocuments();
      // Auto-scan every uploaded document (all categories).
      void handleScanAi(response.data);
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to upload document";
      pushToast({
        tone: "error",
        title: "Upload failed",
        description: message,
      });
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(document: ShipmentDocument) {
    try {
      await downloadDocumentFile(document);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Download failed",
        description:
          err instanceof Error ? err.message : "Unable to download document",
      });
    }
  }

  async function handleExtract(document: ShipmentDocument) {
    setExtractingId(document.id);
    try {
      const extraction = await extractDocument(document.id);
      setLatestByDocument((current) => ({
        ...current,
        [document.id]: extraction,
      }));
      pushToast({
        tone:
          extraction.status === "ready_for_review" ? "success" : "error",
        title:
          extraction.status === "ready_for_review"
            ? "Extraction ready for review"
            : "Extraction incomplete",
        description:
          extraction.status === "ready_for_review"
            ? "Open Review Extraction to verify and approve products."
            : extraction.errors[0]?.message ??
              "Open Review Extraction for details.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Extraction failed",
        description:
          err instanceof ApiError
            ? err.message
            : "Unable to extract document data",
      });
    } finally {
      setExtractingId(null);
    }
  }

  async function pollScanJob(documentId: string, jobId: string) {
    const terminal = new Set([
      "completed",
      "partial",
      "failed",
      "cancelled",
    ]);
    // Multi-page local OCR can take several minutes; poll ~6 minutes.
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      try {
        const job = await getExtractionJob(jobId);
        setScanJobs((current) => ({ ...current, [documentId]: job }));
        if (terminal.has(job.status)) {
          return job;
        }
      } catch (err) {
        // Render Free may return 502 while OCR saturates the instance — keep polling.
        if (err instanceof ApiError && (err.status === 502 || err.status === 503)) {
          continue;
        }
        throw err;
      }
    }
    return getExtractionJob(jobId);
  }

  async function runBrowserScan(
    document: ShipmentDocument,
    job: ExtractionJob,
    force: boolean,
  ) {
    browserAbortRef.current[document.id]?.abort();
    const controller = new AbortController();
    browserAbortRef.current[document.id] = controller;

    pushToast({
      tone: "info",
      title: "Scan started",
      description:
        "Browser OCR is running on this device. Status updates here; open Review when ready.",
    });

    try {
      const blob = await fetchDocumentBlob(document, true);
      const provider = createBrowserOcrProvider();
      const result = await provider.run({
        blob,
        mimeType: document.mimeType || blob.type || "application/pdf",
        language: ocrLanguage,
        maxPages: ocrMaxPages,
        signal: controller.signal,
        onProgress: (progress) => {
          setScanJobs((current) => ({
            ...current,
            [document.id]: {
              ...(current[document.id] ?? job),
              status: "extracting_text",
              progressLabel: progress.label,
              provider: "browser_ocr",
            },
          }));
        },
      });

      if (result.cancelled) {
        const cancelled = await cancelBrowserOcr(document.id, {
          jobId: job.id,
        });
        setScanJobs((current) => ({ ...current, [document.id]: cancelled }));
        pushToast({
          tone: "info",
          title: "Scan cancelled",
          description: cancelled.progressLabel || "Browser OCR was cancelled.",
        });
        return;
      }

      const finished = await submitBrowserOcr(document.id, {
        jobId: job.id,
        force,
        pages: result.pages,
        progressLabel: `Browser OCR finished (${result.pages.length} page${result.pages.length === 1 ? "" : "s"})`,
      });
      setScanJobs((current) => ({ ...current, [document.id]: finished }));

      if (finished.status === "completed" || finished.status === "partial") {
        try {
          const review = await getDocumentReview(document.id);
          setLatestByDocument((current) => ({
            ...current,
            [document.id]: review,
          }));
        } catch {
          // Review may still be loading; user can refresh.
        }
        pushToast({
          tone: "success",
          title: "Scan ready for review",
          description:
            finished.progressLabel ||
            "Browser OCR finished. Open Review Extracted Data to verify rows.",
        });
      } else if (finished.status === "cancelled") {
        pushToast({
          tone: "info",
          title: "Scan cancelled",
          description: finished.progressLabel || "Browser OCR was cancelled.",
        });
      } else {
        pushToast({
          tone: "error",
          title: "Scan failed",
          description:
            finished.errorMessage ??
            "Browser OCR did not produce usable text. Try Scan Document again, or enter rows manually in Review if a prior extraction exists.",
        });
      }
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      const description =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Browser OCR failed";
      try {
        // Reclaim stuck "Waiting for browser OCR" so Scan can be retried.
        const failed = await cancelBrowserOcr(document.id, {
          jobId: job.id,
          asFailed: true,
          errorMessage: description.slice(0, 500),
        });
        setScanJobs((current) => ({ ...current, [document.id]: failed }));
      } catch {
        // Job may already be gone; still show the toast.
      }
      pushToast({
        tone: "error",
        title: "Scan failed",
        description,
      });
    } finally {
      delete browserAbortRef.current[document.id];
      setScanningId((current) => (current === document.id ? null : current));
    }
  }

  async function handleScanAi(document: ShipmentDocument) {
    setScanningId(document.id);
    try {
      const existing = scanJobs[document.id];
      const forceRetry =
        !existing ||
        ["failed", "cancelled"].includes(existing.status) ||
        (["queued", "preparing", "extracting_text", "ai_processing", "parsing"].includes(
          existing.status,
        ) &&
          Boolean(existing.updatedAt) &&
          Date.now() - new Date(existing.updatedAt).getTime() > 90_000);

      const job = await startAiScan(document.id, {
        documentType: document.documentType,
        force: forceRetry,
      });
      setScanJobs((current) => ({ ...current, [document.id]: job }));

      // Do not block the click handler on full OCR. A long await here made
      // gateway timeouts look like "Scan failed / Request failed (502)".
      if (["completed", "partial", "failed", "cancelled"].includes(job.status)) {
        if (job.status === "completed" || job.status === "partial") {
          pushToast({
            tone: "success",
            title: "Scan ready for review",
            description: job.progressLabel,
          });
        } else {
          pushToast({
            tone: "error",
            title: "Scan failed",
            description:
              job.errorMessage ??
              "Document scan did not complete. Try Scan Document again.",
          });
        }
        setScanningId(null);
        return;
      }

      const useBrowserOcr =
        !isSpreadsheetDocument(document) &&
        (browserOcrEnabled ||
          job.provider === "browser_ocr" ||
          job.progressLabel === "Waiting for browser OCR");

      if (useBrowserOcr) {
        void runBrowserScan(document, job, forceRetry);
        return;
      }

      pushToast({
        tone: "info",
        title: "Scan started",
        description:
          "Local OCR is running in the background. Status updates here; open Review when ready.",
      });

      void (async () => {
        try {
          const finished = await pollScanJob(document.id, job.id);
          if (finished.status === "completed" || finished.status === "partial") {
            const split =
              typeof finished.progressLabel === "string" &&
              finished.progressLabel.toLowerCase().includes("split into");
            if (split) {
              pushToast({
                tone: "success",
                title: "Packet split into separate documents",
                description:
                  finished.progressLabel +
                  ". Each part is scanning now — refresh in a moment to review.",
              });
              await loadDocuments();
            } else {
              try {
                const review = await getDocumentReview(document.id);
                setLatestByDocument((current) => ({
                  ...current,
                  [document.id]: review,
                }));
              } catch {
                // Review may still be loading; user can refresh.
              }
              pushToast({
                tone: "success",
                title: "Scan ready for review",
                description: finished.progressLabel,
              });
            }
          } else if (
            ["queued", "preparing", "extracting_text", "ai_processing", "parsing"].includes(
              finished.status,
            )
          ) {
            pushToast({
              tone: "info",
              title: "Scan still processing",
              description:
                finished.progressLabel ||
                "Local OCR is still running. Refresh in a minute and open Review when ready.",
            });
          } else {
            pushToast({
              tone: "error",
              title: "Scan failed",
              description:
                finished.errorMessage ??
                "Document scan did not complete. Try Scan Document again, or Extract Data for digital PDFs.",
            });
          }
        } catch (err) {
          pushToast({
            tone: "info",
            title: "Scan still processing",
            description:
              err instanceof ApiError
                ? `${err.message}. Refresh the shipment in a minute — OCR may still be running on the server.`
                : "Refresh the shipment in a minute — OCR may still be running on the server.",
          });
        } finally {
          setScanningId((current) =>
            current === document.id ? null : current,
          );
        }
      })();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Scan failed",
        description:
          err instanceof ApiError
            ? err.message
            : "Unable to start document scan",
      });
      setScanningId(null);
    }
  }

  function reviewPath(document: ShipmentDocument) {
    const latest = latestByDocument[document.id];
    const kind = latest?.extractionKind ?? document.documentType;
    if (kind === "packing_list" || kind === "customs_product_list") {
      return `/shipments/${shipment.id}/documents/${document.id}/packing-review`;
    }
    if (
      document.documentType === "packing_list" ||
      document.documentType === "customs_product_list"
    ) {
      return `/shipments/${shipment.id}/documents/${document.id}/packing-review`;
    }
    if (
      kind === "bill_of_lading" ||
      kind === "air_waybill" ||
      document.documentType === "bill_of_lading" ||
      document.documentType === "air_waybill"
    ) {
      return `/shipments/${shipment.id}/documents/${document.id}/transport-review`;
    }
    return `/shipments/${shipment.id}/documents/${document.id}/review`;
  }

  /** Every uploaded document can be scanned; review UI depends on category. */
  function isScannable(_type: DocumentType) {
    return true;
  }

  function supportsDirectExtract(type: DocumentType) {
    return (
      type === "commercial_invoice" ||
      type === "packing_list" ||
      type === "customs_product_list" ||
      type === "certificate_of_origin" ||
      type === "usmca_certificate_of_origin" ||
      type === "purchase_order" ||
      type === "other"
    );
  }

  async function handleDelete() {
    if (!deleteTarget) {
      return;
    }

    try {
      const response = await deleteDocument(deleteTarget.id);
      setDocumentCount(response.meta.documentCount);
      onDocumentCountChange?.(response.meta.documentCount);
      pushToast({
        tone: "success",
        title: "Document deleted",
        description: `${deleteTarget.originalFilename} was removed.`,
      });
      setDeleteTarget(null);
      await loadDocuments();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to delete document";
      pushToast({
        tone: "error",
        title: "Delete failed",
        description: message,
      });
    }
  }

  const columns = useMemo<DataTableColumn<ShipmentDocument>[]>(
    () => [
      {
        id: "filename",
        header: "Filename",
        cell: (row) => (
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">
              {row.originalFilename}
            </p>
            {isScannable(row.documentType) ? (
              <p className="mt-1 flex flex-wrap gap-1">
                <StatusBadge
                  label={
                    latestByDocument[row.id]
                      ? extractionStatusLabel(latestByDocument[row.id]!.status)
                      : "Pending Extraction"
                  }
                  tone={
                    latestByDocument[row.id]?.status === "approved"
                      ? "success"
                      : latestByDocument[row.id]?.status === "ready_for_review" ||
                          latestByDocument[row.id]?.status === "in_review"
                        ? "info"
                        : latestByDocument[row.id]?.status === "rejected" ||
                            latestByDocument[row.id]?.status === "failed" ||
                            latestByDocument[row.id]?.status === "unsupported"
                          ? "danger"
                          : "neutral"
                  }
                />
                {scanJobs[row.id] &&
                !(
                  // Avoid "Ready for Review" + "Failed" when Extract/prior scan
                  // already produced a reviewable extraction (e.g. OCR network flake).
                  (latestByDocument[row.id]?.status === "ready_for_review" ||
                    latestByDocument[row.id]?.status === "in_review" ||
                    latestByDocument[row.id]?.status === "approved") &&
                  (scanJobs[row.id]!.status === "failed" ||
                    scanJobs[row.id]!.status === "cancelled")
                ) ? (
                  <StatusBadge
                    label={
                      scanJobs[row.id]!.status === "failed" &&
                      scanJobs[row.id]!.errorMessage
                        ? scanJobs[row.id]!.errorMessage!
                        : scanJobs[row.id]!.progressLabel
                    }
                    tone={
                      scanJobs[row.id]!.status === "completed" ||
                      scanJobs[row.id]!.status === "partial"
                        ? "success"
                        : scanJobs[row.id]!.status === "failed"
                          ? "danger"
                          : "info"
                    }
                  />
                ) : null}
              </p>
            ) : null}
          </div>
        ),
      },
      {
        id: "type",
        header: "Category",
        cell: (row) => documentTypeLabel(row.documentType),
      },
      {
        id: "size",
        header: "Size",
        cell: (row) => formatFileSize(row.fileSize),
      },
      {
        id: "uploaded",
        header: "Upload date",
        cell: (row) => new Date(row.uploadedAt).toLocaleString(),
      },
      {
        id: "actions",
        header: "Actions",
        className: "w-[1%] whitespace-nowrap",
        cell: (row) => (
          <div className="flex flex-wrap items-center gap-1">
            {isScannable(row.documentType) ? (
              <>
                {supportsDirectExtract(row.documentType) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Extract data from ${row.originalFilename}`}
                    disabled={extractingId === row.id || scanningId === row.id}
                    onClick={() => void handleExtract(row)}
                  >
                    <ScanSearch className="size-4" />
                    {extractingId === row.id ? "Extracting..." : "Extract Data"}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Scan ${row.originalFilename}`}
                  disabled={scanningId === row.id || extractingId === row.id}
                  onClick={() => void handleScanAi(row)}
                >
                  <ScanLine className="size-4" />
                  {scanningId === row.id ? "Scanning..." : "Scan Document"}
                </Button>
                {scanningId === row.id &&
                (browserOcrEnabled ||
                  scanJobs[row.id]?.provider === "browser_ocr") ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Cancel scan for ${row.originalFilename}`}
                    onClick={() => {
                      browserAbortRef.current[row.id]?.abort();
                      void cancelBrowserOcr(row.id, {
                        jobId: scanJobs[row.id]?.id,
                      }).then((cancelled) => {
                        setScanJobs((current) => ({
                          ...current,
                          [row.id]: cancelled,
                        }));
                      });
                    }}
                  >
                    Cancel
                  </Button>
                ) : null}
                <Link
                  to={reviewPath(row)}
                  className="inline-flex h-7 items-center rounded-lg px-2.5 text-[0.8rem] font-medium text-foreground hover:bg-muted"
                >
                  {latestByDocument[row.id]
                    ? "Review Extracted Data"
                    : row.documentType === "packing_list"
                      ? "Review Packing List"
                      : row.documentType === "customs_product_list"
                        ? "Review Customs Product List"
                        : row.documentType === "bill_of_lading" ||
                            row.documentType === "air_waybill"
                          ? "Review Transport Data"
                          : "Review Extraction"}
                </Link>
              </>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Preview ${row.originalFilename}`}
              disabled={!row.previewable}
              onClick={() => setPreviewTarget(row)}
            >
              <Eye className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Download ${row.originalFilename}`}
              onClick={() => void handleDownload(row)}
            >
              <Download className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${row.originalFilename}`}
              onClick={() => setDeleteTarget(row)}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        ),
      },
    ],
    [
      extractingId,
      scanningId,
      latestByDocument,
      scanJobs,
      shipment.id,
      browserOcrEnabled,
    ],
  );

  return (
    <div className="space-y-6">
      <DetailSection
        title="Upload document"
        description="Attach shipping files of any category. Every upload starts a document scan automatically."
      >
        <div className="mt-4">
          <DocumentUploadZone uploading={uploading} onUpload={handleUpload} />
        </div>
      </DetailSection>

      <DetailSection
        title="Shipment documents"
        description={`${documentCount} document${documentCount === 1 ? "" : "s"} linked. All categories can be scanned. Approve commercial invoice or packing list reviews to import products.`}
      >
        <div className="mt-4 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <SearchInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by filename or notes"
              aria-label="Search shipment documents"
              containerClassName="sm:max-w-xs"
            />
            <Select
              aria-label="Filter by document category"
              value={typeFilter}
              onChange={(event) =>
                setTypeFilter(event.target.value as DocumentType | "all")
              }
              className="sm:w-56"
            >
              <option value="all">All categories</option>
              {DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {documentTypeLabel(type)}
                </option>
              ))}
            </Select>
          </div>

          {loadState === "error" ? (
            <EmptyState
              icon={FileText}
              title="Unable to load documents"
              description={error ?? "Something went wrong."}
              action={
                <Button type="button" onClick={() => void loadDocuments()}>
                  Retry
                </Button>
              }
              className="border-0 bg-muted/30 py-12 shadow-none"
            />
          ) : (
            <DataTable
              columns={columns}
              rows={documents}
              getRowId={(row) => row.id}
              loading={loadState === "loading"}
              emptyIcon={FileText}
              emptyTitle="No documents uploaded yet"
              emptyDescription="Upload a commercial invoice CSV, XLSX, or digital PDF to extract product lines."
              className="border-0 shadow-none"
            />
          )}
        </div>
      </DetailSection>

      <DocumentPreviewDialog
        document={previewTarget}
        open={Boolean(previewTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewTarget(null);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        title="Delete document?"
        description={
          deleteTarget
            ? `${deleteTarget.originalFilename} will be permanently removed from this shipment and local storage.`
            : "This document will be permanently removed."
        }
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          void handleDelete();
        }}
      />
    </div>
  );
}
