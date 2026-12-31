import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import {
  buildExtractionValidation,
  calculateInvoiceProductTotalMajor,
  extractionStatusLabel,
  formatMinorAsCurrency,
  resolveExtractedLineAmounts,
  toMinorUnits,
  type DocumentExtraction,
  type DocumentSelection,
  type ExtractedLine,
  type FieldReviewStatus,
  type OcrSegmentDto,
  type ShipmentDetails,
  type SourceLocation,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AssignSelectedValuePanel } from "@/features/documents/assign-selected-value-panel";
import { DocumentApprovalOverlay } from "@/features/documents/document-approval-overlay";
import {
  DocumentPreviewPane,
  type DocumentPreviewHighlight,
  type DocumentSelectionMode,
} from "@/features/documents/document-preview-pane";
import { formatApprovalError } from "@/features/documents/format-approval-error";
import { useDocumentApproval } from "@/features/documents/use-document-approval";
import { ApiError } from "@/services/api";
import {
  approveDocumentReview,
  assignManualMapping,
  extractDocument,
  getDocumentReview,
  listDocumentOcrSegments,
  recoverExtractionField,
  rejectDocumentReview,
  runRegionOcr,
  updateDocumentReview,
} from "@/services/extractions";
import { getShipment } from "@/services/shipments";

type LoadState = "loading" | "ready" | "error" | "missing";

function newLineKey() {
  return `line-${crypto.randomUUID().slice(0, 8)}`;
}

function extractionTone(
  status: DocumentExtraction["status"],
): "neutral" | "info" | "success" | "warning" | "danger" {
  switch (status) {
    case "approved":
      return "success";
    case "ready_for_review":
    case "in_review":
      return "info";
    case "rejected":
    case "failed":
    case "unsupported":
      return "danger";
    case "extracting":
      return "warning";
    default:
      return "neutral";
  }
}

export function InvoiceExtractionReviewPage() {
  const { shipmentId = "", documentId = "" } = useParams();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [shipment, setShipment] = useState<ShipmentDetails | null>(null);
  const [extraction, setExtraction] = useState<DocumentExtraction | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const approval = useDocumentApproval("Unable to approve review");
  const approving = approval.isBusy;
  const [extracting, setExtracting] = useState(false);
  const [acknowledgeWarnings, setAcknowledgeWarnings] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [highlight, setHighlight] = useState<DocumentPreviewHighlight | null>(
    null,
  );
  const [selectedSourceKey, setSelectedSourceKey] = useState<string | null>(
    null,
  );
  const [filterNeedsReview, setFilterNeedsReview] = useState(false);
  const [selectionMode, setSelectionMode] =
    useState<DocumentSelectionMode>("idle");
  const [ocrSegments, setOcrSegments] = useState<OcrSegmentDto[]>([]);
  const [activeSelection, setActiveSelection] =
    useState<DocumentSelection | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);
  const [preferredAssignField, setPreferredAssignField] = useState<
    string | null
  >(null);

  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [supplier, setSupplier] = useState("");
  const [consignee, setConsignee] = useState("");
  const [currency, setCurrency] = useState("");
  const [countryOfOrigin, setCountryOfOrigin] = useState("");
  const [invoiceTotal, setInvoiceTotal] = useState("");
  const [lines, setLines] = useState<ExtractedLine[]>([]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const hydrate = useCallback((data: DocumentExtraction) => {
    setExtraction(data);
    setActiveSelection(null);
    setSelectionMode("idle");
    setInvoiceNumber(data.invoice.invoiceNumber ?? "");
    setInvoiceDate(data.invoice.invoiceDate ?? "");
    setSupplier(data.invoice.supplier ?? "");
    setConsignee(data.invoice.consignee ?? "");
    setCurrency(data.invoice.currency?.trim() || "USD");
    setCountryOfOrigin(data.invoice.countryOfOrigin ?? "");
    setInvoiceTotal(
      data.invoice.invoiceTotal == null ? "" : String(data.invoice.invoiceTotal),
    );
    setLines(
      data.invoice.lines.map((line) => {
        const amounts = resolveExtractedLineAmounts(line);
        return {
          ...line,
          selected: line.selected !== false,
          quantity: amounts.quantity,
          unitPrice: amounts.unitPrice,
          lineTotal: amounts.lineTotal,
        };
      }),
    );
    setAcknowledgeWarnings(data.warningsAcknowledged);
    setDirty(false);
  }, []);

  const load = useCallback(async () => {
    if (!shipmentId || !documentId) {
      setLoadState("missing");
      setError("Shipment or document id is missing");
      return;
    }

    setLoadState("loading");
    setError(null);
    try {
      const shipmentData = await getShipment(shipmentId);
      setShipment(shipmentData);
      try {
        const review = await getDocumentReview(documentId);
        if (review.shipmentId !== shipmentId) {
          throw new ApiError(404, "Document does not belong to this shipment");
        }
        // Browser OCR may classify a Commercial Invoice upload as packing /
        // customs (lines live on packingList). Route to the matching review UI.
        if (
          review.extractionKind === "packing_list" ||
          review.extractionKind === "customs_product_list"
        ) {
          navigate(
            `/shipments/${shipmentId}/documents/${documentId}/packing-review`,
            { replace: true },
          );
          return;
        }
        hydrate(review);
        setLoadState("ready");
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setExtraction(null);
          setLoadState("ready");
          return;
        }
        throw err;
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to load extraction review",
      );
      setLoadState("error");
    }
  }, [documentId, hydrate, navigate, shipmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!extraction?.documentId) {
      setOcrSegments([]);
      return;
    }
    let cancelled = false;
    void listDocumentOcrSegments(extraction.documentId, extraction.id)
      .then((segments) => {
        if (!cancelled) setOcrSegments(segments);
      })
      .catch(() => {
        if (!cancelled) setOcrSegments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [extraction?.documentId, extraction?.id]);

  const calculatedTotal = useMemo(
    () => calculateInvoiceProductTotalMajor(lines),
    [lines],
  );

  const liveInvoice = useMemo(
    () => ({
      invoiceNumber: invoiceNumber.trim() || null,
      invoiceDate: invoiceDate.trim() || null,
      supplier: supplier.trim() || null,
      consignee: consignee.trim() || null,
      currency: currency.trim() ? currency.trim().toUpperCase() : "USD",
      countryOfOrigin: countryOfOrigin.trim() || null,
      invoiceTotal: invoiceTotal.trim() === "" ? null : Number(invoiceTotal),
      lines,
    }),
    [
      consignee,
      countryOfOrigin,
      currency,
      invoiceDate,
      invoiceNumber,
      invoiceTotal,
      lines,
      supplier,
    ],
  );

  const validation = useMemo(
    () =>
      buildExtractionValidation({
        invoice: liveInvoice,
        shipmentCurrency: shipment?.currency,
        warningsAcknowledged: acknowledgeWarnings,
        documentType:
          extraction?.confirmedDocumentType ??
          extraction?.detectedDocumentType ??
          extraction?.documentType,
      }),
    [
      acknowledgeWarnings,
      extraction?.confirmedDocumentType,
      extraction?.detectedDocumentType,
      extraction?.documentType,
      liveInvoice,
      shipment?.currency,
    ],
  );

  const canEdit =
    extraction?.status === "ready_for_review" ||
    extraction?.status === "in_review";

  function markDirty() {
    setDirty(true);
  }

  function updateLine(lineKey: string, patch: Partial<ExtractedLine>) {
    setLines((current) =>
      current.map((line) => {
        if (line.lineKey !== lineKey) {
          return line;
        }
        const next = {
          ...line,
          ...patch,
          manuallyEdited: true,
        };
        const amounts = resolveExtractedLineAmounts(next);
        next.quantity = amounts.quantity;
        next.unitPrice = amounts.unitPrice;
        next.lineTotal = amounts.lineTotal;
        return next;
      }),
    );
    markDirty();
  }

  function addLine() {
    setLines((current) => [
      ...current,
      {
        lineKey: newLineKey(),
        sku: null,
        productName: null,
        description: null,
        quantity: null,
        unitOfMeasure: "EA",
        unitPrice: null,
        lineTotal: null,
        countryOfOrigin: countryOfOrigin || null,
        selected: true,
        manuallyEdited: true,
      },
    ]);
    markDirty();
  }

  function removeLine(lineKey: string) {
    setLines((current) => current.filter((line) => line.lineKey !== lineKey));
    markDirty();
  }

  function selectLineCell(
    line: ExtractedLine,
    cell:
      | "sku"
      | "productName"
      | "description"
      | "quantity"
      | "unitOfMeasure"
      | "unitPrice"
      | "lineTotal"
      | "countryOfOrigin",
    label: string,
  ) {
    setSelectedSourceKey(`${line.lineKey}:${cell}`);
    setPreferredAssignField(`lines.${line.lineKey}.${cell}`);
    const sources = line.sources as
      | Record<string, unknown>
      | null
      | undefined;
    setHighlight(
      highlightFromSource(
        label,
        (sources?.[cell] as Parameters<typeof highlightFromSource>[1]) ?? null,
      ),
    );
  }

  function buildDraftPayload() {
    return {
      invoiceNumber: invoiceNumber.trim() || null,
      invoiceDate: invoiceDate.trim() || null,
      supplier: supplier.trim() || null,
      consignee: consignee.trim() || null,
      currency: currency.trim() ? currency.trim().toUpperCase() : "USD",
      countryOfOrigin: countryOfOrigin.trim() || null,
      invoiceTotal: invoiceTotal.trim() === "" ? null : Number(invoiceTotal),
      lines,
      acknowledgeWarnings,
    };
  }

  async function handleExtract() {
    setExtracting(true);
    try {
      const data = await extractDocument(documentId);
      hydrate(data);
      pushToast({
        tone: data.status === "ready_for_review" ? "success" : "error",
        title:
          data.status === "ready_for_review"
            ? "Extraction ready for review"
            : "Extraction incomplete",
        description:
          data.status === "ready_for_review"
            ? `${data.invoice.lines.length} product line(s) detected.`
            : data.errors[0]?.message ?? "Review the extraction errors.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Extraction failed",
        description:
          err instanceof ApiError ? err.message : "Unable to extract document",
      });
    } finally {
      setExtracting(false);
    }
  }

  async function handleSaveDraft() {
    setSaving(true);
    try {
      const data = await updateDocumentReview(documentId, buildDraftPayload());
      hydrate(data);
      pushToast({
        tone: "success",
        title: "Draft saved",
        description: "Reviewed values were saved. Original extraction remains available.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Save failed",
        description:
          err instanceof ApiError ? err.message : "Unable to save review draft",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleApprove(
    reimportMode?: "view_existing" | "reprocess" | "update_from_source",
  ) {
    const result = await approval.runApproval(async () => {
      try {
        if (dirty || canEdit) {
          await updateDocumentReview(documentId, buildDraftPayload());
        }
        const response = await approveDocumentReview(documentId, {
          lineKeys: lines
            .filter((line) => line.selected !== false)
            .map((l) => l.lineKey),
          acknowledgeWarnings: true,
          ...(reimportMode ? { reimportMode } : {}),
        });
        hydrate(response.data.extraction);
        const importedCount = response.data.importedProductIds.length;
        pushToast({
          tone: "success",
          title: "Document approved",
          description: `${importedCount} product line(s) imported. Opening Shipment Details.`,
        });
        setApproveOpen(false);
        navigate(`/shipments/${shipmentId}`);
      } catch (err) {
        throw new Error(formatApprovalError(err, "Unable to approve review"));
      }
    });

    if (result.duplicate) return;
    if (!result.ok) {
      pushToast({
        tone: "error",
        title: "Approval failed",
        description: result.error ?? "Unable to approve review",
      });
      // Stay on review; preserve corrections; allow retry.
      approval.reset();
    }
  }

  async function handleReject() {
    try {
      const data = await rejectDocumentReview(documentId, {
        reason: rejectReason.trim() || undefined,
      });
      hydrate(data);
      setRejectOpen(false);
      pushToast({
        tone: "success",
        title: "Extraction rejected",
        description: "The review was marked as rejected.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Reject failed",
        description:
          err instanceof ApiError ? err.message : "Unable to reject review",
      });
    }
  }

  if (loadState === "loading") {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-16">
        <LoadingIndicator label="Loading extraction review" />
      </div>
    );
  }

  if (loadState === "error" || loadState === "missing") {
    return (
      <EmptyState
        title="Unable to open review"
        description={error ?? "The extraction review could not be loaded."}
        action={
          <Button type="button" onClick={() => void load()}>
            Retry
          </Button>
        }
      />
    );
  }

  const selectedCount = lines.filter((line) => line.selected !== false).length;
  const blocking = validation.filter(
    (issue) => issue.severity === "error" || issue.severity === "missing",
  );
  const warnings = validation.filter((issue) => issue.severity === "warning");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Link
            to={`/shipments/${shipmentId}`}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            Back to Shipment
          </Link>
          <h1 className="text-xl font-semibold text-foreground">
            Invoice Extraction Review
          </h1>
          <p className="text-sm text-muted-foreground">
            {shipment?.reference ?? "—"} · {shipment?.company.name ?? "—"} ·{" "}
            {extraction?.originalFilename ?? "No extraction yet"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {extraction ? (
            <StatusBadge
              label={extractionStatusLabel(extraction.status)}
              tone={extractionTone(extraction.status)}
            />
          ) : (
            <StatusBadge label="Pending Extraction" tone="neutral" />
          )}
          {!extraction ||
          extraction.status === "failed" ||
          extraction.status === "unsupported" ||
          extraction.status === "rejected" ? (
            <Button
              type="button"
              onClick={() => void handleExtract()}
              disabled={extracting}
            >
              {extracting ? "Extracting..." : "Extract Data"}
            </Button>
          ) : null}
        </div>
      </div>

      {!extraction ? (
        <EmptyState
          title="No extraction yet"
          description="Run Extract Data on this commercial invoice to begin the review workflow."
          action={
            <Button type="button" onClick={() => void handleExtract()} disabled={extracting}>
              {extracting ? "Extracting..." : "Extract Data"}
            </Button>
          }
        />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
          <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
            <h2 className="text-sm font-semibold text-foreground">
              Source document
            </h2>
            <p className="text-sm text-muted-foreground">
              {extraction.originalFilename} · {extraction.format.toUpperCase()} ·{" "}
              {extraction.mimeType}
            </p>
            <DocumentPreviewPane
              document={{
                id: extraction.documentId,
                originalFilename: extraction.originalFilename,
                mimeType: extraction.mimeType,
                previewable: extraction.previewable,
                downloadUrl: extraction.downloadUrl,
              }}
              highlight={highlight}
              selectionMode={canEdit ? selectionMode : "idle"}
              ocrSegments={ocrSegments}
              activeSelection={activeSelection}
              onSelectionModeChange={(mode) => {
                setSelectionMode(mode);
                if (mode === "idle") setActiveSelection(null);
              }}
              onSelection={(selection) => {
                setActiveSelection(selection);
                setHighlight({
                  label: selection.text || "Selected region",
                  locations: [
                    {
                      documentId: extraction.documentId,
                      pageNumber: selection.pageNumber,
                      boundingBox:
                        selection.boundingBoxes[0] ??
                        null,
                      coordinateSystem: "normalized",
                      sourceText: selection.text,
                      extractionMethod: selection.method,
                    },
                  ],
                });
              }}
            />
            {activeSelection && canEdit ? (
              <AssignSelectedValuePanel
                selection={activeSelection}
                documentKind="commercial_invoice"
                preferredFieldPath={preferredAssignField}
                lineOptions={lines.map((line, index) => ({
                  lineKey: line.lineKey,
                  label: `Line ${index + 1}${line.sku ? ` (${line.sku})` : ""}`,
                }))}
                busy={assignBusy}
                canReadRegion={
                  activeSelection.method === "region_ocr" ||
                  !activeSelection.text.trim()
                }
                onCancel={() => {
                  setActiveSelection(null);
                  setSelectionMode("idle");
                }}
                onReadRegion={async () => {
                  if (!activeSelection.boundingBoxes[0]) return;
                  setAssignBusy(true);
                  try {
                    const result = await runRegionOcr(documentId, {
                      pageNumber: activeSelection.pageNumber,
                      boundingBox: activeSelection.boundingBoxes[0],
                    });
                    setActiveSelection({
                      ...activeSelection,
                      text: result.text,
                      method: "region_ocr",
                    });
                    pushToast({
                      title: result.text
                        ? "Region OCR complete"
                        : "No text in region",
                      description: result.text || "Try another area or type the value.",
                      tone: result.text ? "success" : "error",
                    });
                  } catch (err) {
                    pushToast({
                      title: "Region OCR failed",
                      description:
                        err instanceof ApiError
                          ? err.message
                          : "Unable to read selected region",
                      tone: "error",
                    });
                  } finally {
                    setAssignBusy(false);
                  }
                }}
                onConfirm={async ({ fieldPath, lineItemId, correctedValue }) => {
                  setAssignBusy(true);
                  try {
                    const result = await assignManualMapping(documentId, {
                      fieldPath,
                      lineItemId,
                      selectedText: activeSelection.text || correctedValue,
                      correctedValue,
                      sourcePage: activeSelection.pageNumber,
                      boundingBoxes: activeSelection.boundingBoxes,
                      method: activeSelection.method,
                    });
                    hydrate(result.extraction);
                    setPreferredAssignField(null);
                    pushToast({
                      title: "Assignment saved",
                      description: `${fieldPath} updated from document selection.`,
                      tone: "success",
                    });
                  } catch (err) {
                    pushToast({
                      title: "Assignment failed",
                      description:
                        err instanceof ApiError
                          ? err.message
                          : "Unable to assign selected value",
                      tone: "error",
                    });
                  } finally {
                    setAssignBusy(false);
                  }
                }}
              />
            ) : null}
            {extraction.provider === "local_ocr" ? (
              <p className="text-xs text-muted-foreground">
                Extraction method: Local OCR
              </p>
            ) : extraction.provider === "local_deterministic" ? (
              <p className="text-xs text-muted-foreground">
                Extraction method: Direct PDF Text / Structured Spreadsheet Parser
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Extraction method: {extraction.provider}
              </p>
            )}
          </section>

          <section className="space-y-5">
            <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground">
                Validation and warnings
              </h2>
              {blocking.length === 0 && warnings.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No blocking issues detected for the current review values.
                </p>
              ) : null}
              {blocking.map((issue) => (
                <p
                  key={`${issue.code}-${issue.message}`}
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                >
                  {issue.severity === "missing" ? "Missing" : "Error"}:{" "}
                  {issue.message}
                </p>
              ))}
              {warnings.map((issue) => (
                <p
                  key={`${issue.code}-${issue.message}`}
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
                >
                  Warning: {issue.message}
                </p>
              ))}
              {warnings.length > 0 && canEdit ? (
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <input
                    type="checkbox"
                    checked={acknowledgeWarnings}
                    onChange={(event) => {
                      setAcknowledgeWarnings(event.target.checked);
                      markDirty();
                    }}
                  />
                  I acknowledge invoice total or other warnings before approval
                </label>
              ) : null}
            </div>

            <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  Extracted invoice information
                </h2>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={filterNeedsReview}
                    onChange={(event) =>
                      setFilterNeedsReview(event.target.checked)
                    }
                  />
                  Show fields needing review only
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    {
                      key: "invoiceNumber",
                      label: "Invoice number",
                      value: invoiceNumber,
                      original: extraction.originalInvoice.invoiceNumber,
                      set: setInvoiceNumber,
                    },
                    {
                      key: "invoiceDate",
                      label: "Invoice date",
                      value: invoiceDate,
                      original: extraction.originalInvoice.invoiceDate,
                      set: setInvoiceDate,
                    },
                    {
                      key: "supplier",
                      label: "Supplier / Seller",
                      value: supplier,
                      original: extraction.originalInvoice.supplier,
                      set: setSupplier,
                    },
                    {
                      key: "consignee",
                      label: "Buyer / Consignee",
                      value: consignee,
                      original: extraction.originalInvoice.consignee,
                      set: setConsignee,
                    },
                    {
                      key: "currency",
                      label: "Currency",
                      value: currency,
                      original: extraction.originalInvoice.currency,
                      set: setCurrency,
                    },
                    {
                      key: "countryOfOrigin",
                      label: "Country of origin",
                      value: countryOfOrigin,
                      original:
                        extraction.originalInvoice.countryOfOrigin ?? null,
                      set: setCountryOfOrigin,
                    },
                    {
                      key: "invoiceTotal",
                      label: "Invoice total",
                      value: invoiceTotal,
                      original:
                        extraction.originalInvoice.invoiceTotal == null
                          ? null
                          : String(extraction.originalInvoice.invoiceTotal),
                      set: setInvoiceTotal,
                    },
                  ] as const
                )
                  .filter((field) => {
                    if (!filterNeedsReview) return true;
                    const status =
                      extraction.invoice.fieldStatuses?.[field.key] ??
                      (field.value.trim() ? "extracted" : "missing");
                    return (
                      status === "needs_review" ||
                      status === "missing" ||
                      status === "ambiguous"
                    );
                  })
                  .map((field) => (
                    <EditableField
                      key={field.key}
                      label={field.label}
                      value={field.value}
                      original={field.original}
                      disabled={!canEdit}
                      active={selectedSourceKey === field.key}
                      status={
                        extraction.invoice.fieldStatuses?.[field.key] ??
                        (field.value.trim() ? "extracted" : "missing")
                      }
                      onFocusSource={() => {
                        setSelectedSourceKey(field.key);
                        setPreferredAssignField(field.key);
                        setHighlight(
                          highlightFromSource(
                            field.label,
                            extraction.invoice.fieldSources?.[field.key] ??
                              null,
                          ),
                        );
                      }}
                      onRetryExtraction={
                        canEdit && documentId
                          ? async () => {
                              try {
                                const result = await recoverExtractionField(
                                  documentId,
                                  field.key,
                                );
                                if (result.value) {
                                  field.set(result.value);
                                  markDirty();
                                  setHighlight(
                                    highlightFromSource(
                                      field.label,
                                      result.source as SourceLocation | null,
                                    ),
                                  );
                                  pushToast({
                                    title: "Field recovery",
                                    description: result.message,
                                    tone: "success",
                                  });
                                } else {
                                  pushToast({
                                    title: "Field not detected",
                                    description: result.message,
                                    tone: "error",
                                  });
                                }
                              } catch (error) {
                                pushToast({
                                  title: "Recovery failed",
                                  description:
                                    error instanceof ApiError
                                      ? error.message
                                      : "Could not retry field extraction",
                                  tone: "error",
                                });
                              }
                            }
                          : undefined
                      }
                      onChange={(value) => {
                        field.set(value);
                        markDirty();
                      }}
                    />
                  ))}
                <button
                  type="button"
                  className={`space-y-1.5 rounded-lg border px-3 py-2 text-left ${
                    selectedSourceKey === "calculatedProductTotal"
                      ? "border-amber-500 bg-amber-50"
                      : "border-border bg-muted/30"
                  }`}
                  onClick={() => {
                    setSelectedSourceKey("calculatedProductTotal");
                    setHighlight({
                      locations: [],
                      label: "Calculated product total",
                      calculated: true,
                      calculatedNote:
                        "Sum of selected line totals (quantity × unit price)",
                    });
                  }}
                >
                  <Label>Calculated product total</Label>
                  <p className="text-sm font-medium">
                    {formatMinorAsCurrency(
                      toMinorUnits(calculatedTotal),
                      currency || shipment?.currency || "USD",
                    )}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Calculated · not present on the document
                  </p>
                </button>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-foreground">
                  Extracted products
                </h2>
                {canEdit ? (
                  <Button type="button" variant="outline" size="sm" onClick={addLine}>
                    <Plus className="size-4" />
                    Add product
                  </Button>
                ) : null}
              </div>

              <p className="text-sm text-muted-foreground">
                Products proposed for import:{" "}
                {lines.filter((line) => line.selected !== false).length}. Detail
                rows: {lines.filter((line) => line.rowRole === "detail").length}.
                Subtotals detected:{" "}
                {lines.filter((line) => line.rowRole === "summary").length}.
                Consolidated products:{" "}
                {lines.filter((line) => line.rowRole === "consolidated").length}.
              </p>
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-muted/60">
                    <tr>
                      <th className="px-2 py-2">Import</th>
                      <th className="px-2 py-2">Excel Row</th>
                      <th className="px-2 py-2">Worksheet</th>
                      <th className="px-2 py-2">Document HTS</th>
                      <th className="px-2 py-2">Chapter 98 HTS</th>
                      <th className="px-2 py-2">SKU</th>
                      <th className="px-2 py-2">Product Name</th>
                      <th className="px-2 py-2">Description</th>
                      <th className="px-2 py-2">Origin</th>
                      <th className="px-2 py-2">Qty</th>
                      <th className="px-2 py-2">UOM</th>
                      <th className="px-2 py-2">Unit price</th>
                      <th className="px-2 py-2">Line total</th>
                      <th className="px-2 py-2">Row Role</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => {
                      const lineIssues = validation.filter(
                        (issue) => issue.lineKey === line.lineKey,
                      );
                      const statusLabel =
                        lineIssues.length === 0
                          ? "Valid"
                          : lineIssues.some((issue) => issue.severity === "error")
                            ? "Error"
                            : lineIssues.some((issue) => issue.severity === "missing")
                              ? "Missing"
                              : "Warning";
                      return (
                        <tr key={line.lineKey} className="border-t border-border align-top">
                          <td className="px-2 py-2">
                            <input
                              type="checkbox"
                              checked={line.selected !== false}
                              disabled={!canEdit}
                              onChange={(event) =>
                                updateLine(line.lineKey, {
                                  selected: event.target.checked,
                                })
                              }
                            />
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            {line.sourceRowNumber ?? "—"}
                            {line.repeatedNameNote ? (
                              <p className="text-[11px] text-muted-foreground">
                                {line.repeatedNameNote}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            {line.sourceWorksheetName ?? "—"}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            <Input
                              aria-label="Original HTS Code"
                              value={line.documentHtsCode ?? ""}
                              disabled={!canEdit}
                              onChange={(event) =>
                                updateLine(line.lineKey, {
                                  documentHtsCode: event.target.value || null,
                                  manuallyEdited: true,
                                })
                              }
                              className="min-w-32 font-mono text-xs"
                            />
                            {line.sourceTariffCode &&
                            line.sourceTariffCode !== line.documentHtsCode ? (
                              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                                Source: {line.sourceTariffCode}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-2 py-2 whitespace-nowrap">
                            <Input
                              aria-label="Chapter 98 HTS"
                              value={line.chapter98HtsCode ?? ""}
                              disabled={!canEdit}
                              onChange={(event) =>
                                updateLine(line.lineKey, {
                                  chapter98HtsCode: event.target.value || null,
                                  manuallyEdited: true,
                                })
                              }
                              className="min-w-32 font-mono text-xs"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <SourceCell
                              active={selectedSourceKey === `${line.lineKey}:sku`}
                              onSelect={() =>
                                selectLineCell(
                                  line,
                                  "sku",
                                  `SKU ${line.sku ?? ""}`.trim(),
                                )
                              }
                            >
                              <Input
                                value={line.sku ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    sku: event.target.value || null,
                                    manuallyEdited: true,
                                    reviewStatus: "manually_corrected",
                                  })
                                }
                                className="min-w-24"
                              />
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2">
                            <SourceCell
                              active={
                                selectedSourceKey ===
                                `${line.lineKey}:productName`
                              }
                              onSelect={() =>
                                selectLineCell(
                                  line,
                                  "productName",
                                  `Product Name ${line.productName ?? ""}`.trim(),
                                )
                              }
                            >
                              <Input
                                value={line.productName ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    productName: event.target.value || null,
                                    manuallyEdited: true,
                                    reviewStatus: "manually_corrected",
                                  })
                                }
                                className="min-w-36"
                                placeholder="Product Name"
                              />
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2">
                            <SourceCell
                              active={
                                selectedSourceKey ===
                                `${line.lineKey}:description`
                              }
                              onSelect={() =>
                                selectLineCell(
                                  line,
                                  "description",
                                  `Description ${line.description ?? ""}`.trim(),
                                )
                              }
                            >
                              <Input
                                value={line.description ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    description: event.target.value || null,
                                    manuallyEdited: true,
                                    reviewStatus: "manually_corrected",
                                  })
                                }
                                className="min-w-40"
                                placeholder="Description"
                              />
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2">
                            <SourceCell
                              active={
                                selectedSourceKey ===
                                `${line.lineKey}:countryOfOrigin`
                              }
                              onSelect={() =>
                                selectLineCell(
                                  line,
                                  "countryOfOrigin",
                                  `Origin ${line.countryOfOrigin ?? ""}`.trim(),
                                )
                              }
                            >
                              <Input
                                value={line.countryOfOrigin ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    countryOfOrigin: event.target.value || null,
                                    manuallyEdited: true,
                                    reviewStatus: "manually_corrected",
                                  })
                                }
                                className="min-w-24"
                              />
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2">
                            <SourceCell
                              active={
                                selectedSourceKey === `${line.lineKey}:quantity`
                              }
                              onSelect={() =>
                                selectLineCell(
                                  line,
                                  "quantity",
                                  `Quantity ${line.quantity ?? ""}`.trim(),
                                )
                              }
                            >
                              <Input
                                value={line.quantity ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    quantity:
                                      event.target.value === ""
                                        ? null
                                        : Number(event.target.value),
                                    manuallyEdited: true,
                                    reviewStatus: "manually_corrected",
                                  })
                                }
                                className="w-20"
                              />
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2">
                            <SourceCell
                              active={
                                selectedSourceKey ===
                                `${line.lineKey}:unitOfMeasure`
                              }
                              onSelect={() =>
                                selectLineCell(
                                  line,
                                  "unitOfMeasure",
                                  `UOM ${line.unitOfMeasure ?? ""}`.trim(),
                                )
                              }
                            >
                              <Input
                                value={line.unitOfMeasure ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    unitOfMeasure: event.target.value || null,
                                    manuallyEdited: true,
                                    reviewStatus: "manually_corrected",
                                  })
                                }
                                className="w-16"
                              />
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2">
                            <SourceCell
                              active={
                                selectedSourceKey === `${line.lineKey}:unitPrice`
                              }
                              onSelect={() =>
                                selectLineCell(
                                  line,
                                  "unitPrice",
                                  `Unit price ${line.unitPrice ?? ""}`.trim(),
                                )
                              }
                            >
                              <Input
                                value={line.unitPrice ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    unitPrice:
                                      event.target.value === ""
                                        ? null
                                        : Number(event.target.value),
                                    manuallyEdited: true,
                                    reviewStatus: "manually_corrected",
                                  })
                                }
                                className="w-24"
                              />
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2 text-muted-foreground">
                            <SourceCell
                              active={
                                selectedSourceKey ===
                                `${line.lineKey}:lineTotal`
                              }
                              onSelect={() => {
                                const source = line.sources?.lineTotal ?? null;
                                setSelectedSourceKey(`${line.lineKey}:lineTotal`);
                                if (source) {
                                  setHighlight(
                                    highlightFromSource(
                                      `Line total ${line.lineTotal ?? ""}`,
                                      source,
                                    ),
                                  );
                                  return;
                                }
                                setHighlight({
                                  locations: [],
                                  label: `Line total ${line.lineTotal ?? ""}`,
                                  calculated: true,
                                  calculatedNote:
                                    "Recalculated from quantity × unit price when not printed on the document",
                                });
                              }}
                            >
                              {line.lineTotal == null
                                ? "—"
                                : formatMinorAsCurrency(
                                    toMinorUnits(line.lineTotal),
                                    currency || shipment?.currency || "USD",
                                  )}
                              {line.manuallyEdited ? (
                                <span className="mt-1 block text-[11px] text-amber-700">
                                  Manually corrected
                                </span>
                              ) : null}
                            </SourceCell>
                          </td>
                          <td className="px-2 py-2 text-xs">
                            {line.rowRole ?? "product"}
                            {line.consolidationNote ? (
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {line.consolidationNote}
                              </p>
                            ) : null}
                            {line.rowRole === "consolidated" && line.sourceRowNumbers?.length ? (
                              <details className="mt-1">
                                <summary>Original Excel rows</summary>
                                <ul className="list-disc pl-4">
                                  {line.sourceRowNumbers.map((rowNumber) => {
                                    const detail = lines.find(
                                      (candidate) =>
                                        candidate.sourceRowNumber === rowNumber &&
                                        candidate.rowRole === "detail",
                                    );
                                    return (
                                      <li key={rowNumber}>
                                        Row {rowNumber}: qty {detail?.quantity ?? "—"}, extended{" "}
                                        {detail?.lineTotal ?? "—"}, HTS{" "}
                                        {detail?.documentHtsCode ?? "—"}
                                      </li>
                                    );
                                  })}
                                  {line.summaryRowNumber ? (
                                    <li>
                                      Summary row {line.summaryRowNumber}
                                      {line.summaryHtsCode
                                        ? `, HTS ${line.summaryHtsCode}`
                                        : ""}
                                    </li>
                                  ) : null}
                                </ul>
                              </details>
                            ) : null}
                          </td>
                          <td className="px-2 py-2 text-xs text-muted-foreground">
                            {line.importStatus ?? statusLabel}
                          </td>
                          <td className="px-2 py-2">
                            {canEdit ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label="Remove line"
                                onClick={() => removeLine(line.lineKey)}
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {canEdit ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setRejectOpen(true)}
                    disabled={saving || approving}
                  >
                    Reject
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleSaveDraft()}
                    disabled={saving || approving}
                  >
                    {saving ? "Saving..." : "Save Draft"}
                  </Button>
                  <Button
                    type="button"
                    onClick={() => setApproveOpen(true)}
                    disabled={
                      saving ||
                      approving ||
                      selectedCount === 0 ||
                      blocking.length > 0 ||
                      (warnings.length > 0 && !acknowledgeWarnings)
                    }
                  >
                    Approve & Import Products
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={approving || selectedCount === 0}
                    onClick={() => {
                      void handleApprove("view_existing");
                    }}
                  >
                    View Existing Import
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={approving || selectedCount === 0}
                    onClick={() => {
                      void handleApprove("reprocess");
                    }}
                  >
                    Reprocess Import
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={approving || selectedCount === 0}
                    onClick={() => {
                      void handleApprove("update_from_source");
                    }}
                  >
                    Update From Source
                  </Button>
                </>
              ) : null}
            </div>
          </section>
        </div>
      )}

      <DocumentApprovalOverlay phase={approval.phase} />

      <ConfirmDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title="Approve & import products?"
        description={`Import ${selectedCount} product line(s) totaling ${formatMinorAsCurrency(
          toMinorUnits(calculatedTotal),
          currency || shipment?.currency || "USD",
        )} into this shipment. Existing manual products will not be changed.`}
        confirmLabel={approving ? "Approving..." : "Approve & Import"}
        busy={approving}
        keepOpenOnConfirm
        onConfirm={() => {
          void handleApprove();
        }}
      />

      <ConfirmDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject extraction?"
        description="Rejected reviews cannot be approved. You can extract again later."
        confirmLabel="Reject"
        tone="danger"
        onConfirm={() => {
          void handleReject();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="reject-reason">Reason (optional)</Label>
          <Input
            id="reject-reason"
            value={rejectReason}
            onChange={(event) => setRejectReason(event.target.value)}
            placeholder="Why is this extraction being rejected?"
          />
        </div>
      </ConfirmDialog>

    </div>
  );
}

function highlightFromSource(
  label: string,
  source: SourceLocation | null | undefined,
): DocumentPreviewHighlight {
  if (!source) {
    return { locations: [], label };
  }
  return { locations: [source], label };
}

function reviewStatusLabel(status: FieldReviewStatus) {
  switch (status) {
    case "extracted":
      return "Extracted";
    case "needs_review":
      return "Needs Review";
    case "missing":
      return "Missing";
    case "ambiguous":
      return "Ambiguous";
    case "manually_corrected":
      return "Manually Corrected";
    case "approved":
      return "Approved";
    default:
      return status;
  }
}

function SourceCell({
  children,
  active,
  onSelect,
}: {
  children: ReactNode;
  active?: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      className={`rounded-md ${active ? "ring-2 ring-amber-500" : ""}`}
    >
      {children}
    </div>
  );
}

function EditableField({
  label,
  value,
  original,
  onChange,
  disabled,
  active,
  status,
  onFocusSource,
  onRetryExtraction,
}: {
  label: string;
  value: string;
  original: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
  active?: boolean;
  status?: FieldReviewStatus;
  onFocusSource?: () => void;
  onRetryExtraction?: () => void | Promise<void>;
}) {
  const id = label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-");
  const changed = (original ?? "") !== value;
  const effectiveStatus: FieldReviewStatus = changed
    ? "manually_corrected"
    : (status ?? (value.trim() ? "extracted" : "missing"));
  const [retrying, setRetrying] = useState(false);
  const showRetry =
    Boolean(onRetryExtraction) &&
    !disabled &&
    (effectiveStatus === "missing" ||
      effectiveStatus === "ambiguous" ||
      effectiveStatus === "needs_review");
  return (
    <div
      className={`space-y-1.5 rounded-lg border p-2 ${
        active ? "border-amber-500 bg-amber-50" : "border-transparent"
      }`}
      onClick={() => onFocusSource?.()}
      onFocusCapture={() => onFocusSource?.()}
    >
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
          {reviewStatusLabel(effectiveStatus)}
        </span>
      </div>
      <Input
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {changed ? (
        <p className="text-[11px] text-amber-700">
          Original: {original?.trim() ? original : "empty"}
        </p>
      ) : !value.trim() ? (
        <p className="text-[11px] text-muted-foreground">Field not detected</p>
      ) : null}
      {showRetry ? (
        <button
          type="button"
          className="text-[11px] font-medium text-foreground underline-offset-2 hover:underline disabled:opacity-50"
          disabled={retrying}
          onClick={async (event) => {
            event.stopPropagation();
            setRetrying(true);
            try {
              await onRetryExtraction?.();
            } finally {
              setRetrying(false);
            }
          }}
        >
          {retrying ? "Searching…" : "Retry Field Extraction"}
        </button>
      ) : null}
    </div>
  );
}
