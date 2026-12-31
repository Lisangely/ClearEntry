import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import {
  buildPackingListValidation,
  extractionStatusLabel,
  type DocumentExtraction,
  type DocumentSelection,
  type OcrSegmentDto,
  type PackingLine,
  type ShipmentDetails,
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

export function PackingListReviewPage() {
  const { shipmentId = "", documentId = "" } = useParams();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [shipment, setShipment] = useState<ShipmentDetails | null>(null);
  const [extraction, setExtraction] = useState<DocumentExtraction | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const approval = useDocumentApproval("Unable to approve packing list");
  const approving = approval.isBusy;
  const [extracting, setExtracting] = useState(false);
  const [acknowledgeWarnings, setAcknowledgeWarnings] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  const [highlight, setHighlight] = useState<DocumentPreviewHighlight | null>(
    null,
  );
  const [selectionMode, setSelectionMode] =
    useState<DocumentSelectionMode>("idle");
  const [ocrSegments, setOcrSegments] = useState<OcrSegmentDto[]>([]);
  const [activeSelection, setActiveSelection] =
    useState<DocumentSelection | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);
  const [retryingField, setRetryingField] = useState<string | null>(null);
  const [preferredAssignField, setPreferredAssignField] = useState<
    string | null
  >(null);
  const [packingListNumber, setPackingListNumber] = useState("");
  const [packingListDate, setPackingListDate] = useState("");
  const [supplier, setSupplier] = useState("");
  const [consignee, setConsignee] = useState("");
  const [shipmentReference, setShipmentReference] = useState("");
  const [countryOfOrigin, setCountryOfOrigin] = useState("");
  const [totalPackages, setTotalPackages] = useState("");
  const [totalGrossWeight, setTotalGrossWeight] = useState("");
  const [totalNetWeight, setTotalNetWeight] = useState("");
  const [weightUnit, setWeightUnit] = useState("");
  const [lines, setLines] = useState<PackingLine[]>([]);

  const isCustomsProductList =
    extraction?.extractionKind === "customs_product_list";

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
    setPreferredAssignField(null);
    const packing = data.packingList;
    setPackingListNumber(packing?.packingListNumber ?? "");
    setPackingListDate(packing?.packingListDate ?? "");
    setSupplier(packing?.supplier ?? "");
    setConsignee(packing?.consignee ?? "");
    setShipmentReference(packing?.shipmentReference ?? "");
    setCountryOfOrigin(packing?.countryOfOrigin ?? "");
    setTotalPackages(
      packing?.totalPackages == null ? "" : String(packing.totalPackages),
    );
    setTotalGrossWeight(
      packing?.totalGrossWeight == null ? "" : String(packing.totalGrossWeight),
    );
    setTotalNetWeight(
      packing?.totalNetWeight == null ? "" : String(packing.totalNetWeight),
    );
    setWeightUnit(packing?.weightUnit ?? "");
    setLines(packing?.lines ?? []);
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
        err instanceof ApiError
          ? err.message
          : "Unable to load packing list review",
      );
      setLoadState("error");
    }
  }, [documentId, hydrate, shipmentId]);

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

  const livePackingList = useMemo(
    () => ({
      packingListNumber: packingListNumber.trim() || null,
      packingListDate: packingListDate.trim() || null,
      supplier: supplier.trim() || null,
      consignee: consignee.trim() || null,
      shipmentReference: shipmentReference.trim() || null,
      countryOfOrigin: countryOfOrigin.trim() || null,
      totalPackages: totalPackages.trim() === "" ? null : Number(totalPackages),
      totalGrossWeight:
        totalGrossWeight.trim() === "" ? null : Number(totalGrossWeight),
      totalNetWeight:
        totalNetWeight.trim() === "" ? null : Number(totalNetWeight),
      weightUnit: weightUnit.trim() || null,
      lines,
    }),
    [
      consignee,
      countryOfOrigin,
      lines,
      packingListDate,
      packingListNumber,
      shipmentReference,
      supplier,
      totalGrossWeight,
      totalNetWeight,
      totalPackages,
      weightUnit,
    ],
  );

  const validation = useMemo(
    () => buildPackingListValidation({ packingList: livePackingList }),
    [livePackingList],
  );
  const blocking = validation.filter(
    (issue) => issue.severity === "error" || issue.severity === "missing",
  );
  const warnings = validation.filter((issue) => issue.severity === "warning");
  const canEdit =
    extraction?.status === "ready_for_review" ||
    extraction?.status === "in_review";

  const missingProductCells = useMemo(() => {
    const items: Array<{ lineKey: string; name: string; fields: string[] }> =
      [];
    for (const line of lines) {
      const fields: string[] = [];
      if (line.quantity == null) fields.push("quantity");
      if (line.lineTotal == null) fields.push("extended value");
      if (!line.countryOfOrigin) fields.push("COO");
      if (!line.documentHtsCode) fields.push("HTS");
      if (fields.length > 0) {
        items.push({
          lineKey: line.lineKey,
          name: line.productName ?? line.description ?? line.lineKey,
          fields,
        });
      }
    }
    return items;
  }, [lines]);

  const incompleteTableWarnings = useMemo(() => {
    const codes = new Set([
      "missing_schedule_rows",
      "incomplete_table_rows",
      "incomplete_product_row_seeded",
      "table_rows_missing",
    ]);
    return (extraction?.warnings ?? []).filter((issue) => codes.has(issue.code));
  }, [extraction?.warnings]);

  function handleRetryMissingFields() {
    if (!canEdit) return;
    let recovered = 0;
    for (const item of missingProductCells) {
      const line = lines.find((entry) => entry.lineKey === item.lineKey);
      if (!line) continue;
      if (item.fields.includes("quantity")) {
        const value = recoverLineCellFromSource(line, "quantity");
        if (value) {
          updateLine(line.lineKey, { quantity: Number(value) });
          recovered += 1;
        }
      }
      if (item.fields.includes("COO")) {
        const value = recoverLineCellFromSource(line, "countryOfOrigin");
        if (value) {
          updateLine(line.lineKey, { countryOfOrigin: value });
          recovered += 1;
        }
      }
      if (item.fields.includes("HTS")) {
        const value = recoverLineCellFromSource(line, "documentHtsCode");
        if (value) {
          updateLine(line.lineKey, { documentHtsCode: value });
          recovered += 1;
        }
      }
    }
    if (recovered > 0) {
      markDirty();
      pushToast({
        title: "Retry Missing Fields",
        description: `Recovered ${recovered} field candidate(s) from source text. Confirm before saving.`,
        tone: "success",
      });
    } else {
      pushToast({
        title: "Retry Missing Fields",
        description:
          "No additional candidates found in source text. Enter values manually or Re-Scan.",
        tone: "error",
      });
    }
  }

  async function handleRetryHeaderField(
    fieldPath: string,
    apply: (value: string) => void,
  ) {
    if (!documentId || !canEdit) return;
    setRetryingField(fieldPath);
    try {
      const result = await recoverExtractionField(documentId, fieldPath);
      if (result.value) {
        apply(result.value);
        markDirty();
        if (result.source) {
          setHighlight({
            label: fieldPath,
            locations: [result.source as never],
          });
        }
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
    } catch (err) {
      pushToast({
        title: "Retry failed",
        description:
          err instanceof ApiError ? err.message : "Unable to retry field",
        tone: "error",
      });
    } finally {
      setRetryingField(null);
    }
  }

  function recoverLineCellFromSource(
    line: PackingLine,
    field: "countryOfOrigin" | "documentHtsCode" | "quantity",
  ) {
    const sourceText = line.sources?.description?.sourceText ?? "";
    if (!sourceText) return null;
    if (field === "quantity") {
      const match = sourceText.match(/^[\s|\[]*(\d{1,4})\b/);
      return match?.[1] ?? null;
    }
    if (field === "countryOfOrigin") {
      const tokens = [...sourceText.matchAll(/\b([A-Za-z]{2})\b/g)];
      const known = new Set([
        "CN",
        "PH",
        "VN",
        "MX",
        "TW",
        "TH",
        "MY",
        "US",
        "ON",
        "PN",
        "WN",
      ]);
      const fix: Record<string, string> = {
        ON: "CN",
        PN: "PH",
        WN: "VN",
        CH: "CN",
      };
      for (let i = tokens.length - 1; i >= 0; i -= 1) {
        const raw = (tokens[i]?.[1] ?? "").toUpperCase();
        if (!known.has(raw) && !fix[raw]) continue;
        return fix[raw] ?? raw;
      }
      return null;
    }
    const cleaned = sourceText.replace(/\s+[a-z]\s*$/i, "");
    const match = cleaned.match(/(\d{4}(?:[.\s]?\d{2}){1,3}|\d{8,10})\s*$/);
    if (!match?.[1]) return null;
    const digits = match[1].replace(/\D/g, "");
    if (digits.length === 10) {
      return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}`;
    }
    if (digits.length === 8) {
      return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}`;
    }
    return null;
  }

  function handleRetryLineCell(
    line: PackingLine,
    field: "countryOfOrigin" | "documentHtsCode" | "quantity",
  ) {
    const recovered = recoverLineCellFromSource(line, field);
    if (!recovered) {
      pushToast({
        title: "Field not detected",
        description: "No candidate found in the source region. Enter manually.",
        tone: "error",
      });
      return;
    }
    if (field === "quantity") {
      updateLine(line.lineKey, { quantity: Number(recovered) });
    } else if (field === "countryOfOrigin") {
      updateLine(line.lineKey, { countryOfOrigin: recovered });
    } else {
      updateLine(line.lineKey, { documentHtsCode: recovered });
    }
    markDirty();
    const source = line.sources?.description;
    if (source) {
      setHighlight({ label: field, locations: [source] });
    }
    pushToast({
      title: "Field recovery",
      description: `Candidate recovered: ${recovered}. Confirm before saving.`,
      tone: "success",
    });
  }

  function markDirty() {
    setDirty(true);
  }

  function updateLine(lineKey: string, patch: Partial<PackingLine>) {
    setLines((current) =>
      current.map((line) =>
        line.lineKey === lineKey
          ? { ...line, ...patch, manuallyEdited: true }
          : line,
      ),
    );
    markDirty();
  }

  function addLine() {
    setLines((current) => [
      ...current,
      {
        lineKey: newLineKey(),
        sku: null,
        description: null,
        quantity: null,
        unitOfMeasure: "EA",
        unitPrice: null,
        lineTotal: null,
        countryOfOrigin: countryOfOrigin || null,
        packages: null,
        grossWeight: null,
        netWeight: null,
        dimensions: null,
        packageReferences: null,
        selected: true,
        manuallyEdited: true,
      },
    ]);
    markDirty();
  }

  function buildDraftPayload() {
    return {
      ...livePackingList,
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
            ? "Packing list ready for review"
            : "Extraction incomplete",
        description:
          data.status === "ready_for_review"
            ? `${data.packingList?.lines.length ?? 0} line(s) detected.`
            : data.errors[0]?.message ?? "Review extraction errors.",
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
        description: "Packing list review draft was saved.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Save failed",
        description:
          err instanceof ApiError ? err.message : "Unable to save draft",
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
          acknowledgeWarnings: true,
          ...(reimportMode ? { reimportMode } : {}),
        });
        hydrate(response.data.extraction);
        pushToast({
          tone: "success",
          title: "Document approved",
          description:
            response.data.importedProductIds.length === 1
              ? "Approved document and imported 1 product into this shipment."
              : `Approved document and imported ${response.data.importedProductIds.length} products into this shipment.`,
        });
        setApproveOpen(false);
        navigate(`/shipments/${shipmentId}`);
      } catch (err) {
        throw new Error(
          formatApprovalError(err, "Unable to approve packing list"),
        );
      }
    });

    if (result.duplicate) return;
    if (!result.ok) {
      pushToast({
        tone: "error",
        title: "Approval failed",
        description: result.error ?? "Unable to approve packing list",
      });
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
        description: "The packing list review was marked as rejected.",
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
        <LoadingIndicator label="Loading packing list review" />
      </div>
    );
  }

  if (loadState === "error" || loadState === "missing") {
    return (
      <EmptyState
        title="Unable to open packing list review"
        description={error ?? "The packing list review could not be loaded."}
        action={
          <Button type="button" onClick={() => void load()}>
            Retry
          </Button>
        }
      />
    );
  }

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
            Packing List Review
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
              tone={
                extraction.status === "approved"
                  ? "success"
                  : extraction.status === "ready_for_review" ||
                      extraction.status === "in_review"
                    ? "info"
                    : "danger"
              }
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
          description="Run Extract Data on this packing list to begin review."
          action={
            <Button
              type="button"
              onClick={() => void handleExtract()}
              disabled={extracting}
            >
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
              {extraction.originalFilename} · {extraction.format.toUpperCase()}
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
                      boundingBox: selection.boundingBoxes[0] ?? null,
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
                documentKind={
                  isCustomsProductList ? "customs_product_list" : "packing_list"
                }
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
                      description:
                        result.text || "Try another area or type the value.",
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
          </section>

          <section className="space-y-5">
            <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground">
                Validation and warnings
              </h2>
              {blocking.length === 0 && warnings.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No blocking issues detected.
                </p>
              ) : null}
              {blocking.map((issue) => (
                <p
                  key={`${issue.code}-${issue.message}`}
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                >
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
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={acknowledgeWarnings}
                    onChange={(event) => {
                      setAcknowledgeWarnings(event.target.checked);
                      markDirty();
                    }}
                  />
                  {isCustomsProductList
                    ? "I acknowledge customs product list warnings before approval"
                    : "I acknowledge packing list warnings before approval"}
                </label>
              ) : null}
            </div>

            <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground">
                {isCustomsProductList
                  ? "Customs product list information"
                  : "Packing list information"}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["Packing list number", packingListNumber, setPackingListNumber, extraction.originalPackingList?.packingListNumber, "packingListNumber"],
                    ["Packing list date", packingListDate, setPackingListDate, extraction.originalPackingList?.packingListDate, "packingListDate"],
                    [
                      "Packing list number",
                      packingListNumber,
                      setPackingListNumber,
                      extraction.originalPackingList?.packingListNumber,
                      "packingListNumber",
                      true,
                    ],
                    [
                      "Packing list date",
                      packingListDate,
                      setPackingListDate,
                      extraction.originalPackingList?.packingListDate,
                      "packingListDate",
                      true,
                    ],
                    [
                      "Supplier / Shipper",
                      supplier,
                      setSupplier,
                      extraction.originalPackingList?.supplier,
                      "supplier",
                      true,
                    ],
                    [
                      "Consignee",
                      consignee,
                      setConsignee,
                      extraction.originalPackingList?.consignee,
                      "consignee",
                      true,
                    ],
                    [
                      "Shipment reference",
                      shipmentReference,
                      setShipmentReference,
                      extraction.originalPackingList?.shipmentReference,
                      "shipmentReference",
                      true,
                    ],
                    [
                      "Country of origin",
                      countryOfOrigin,
                      setCountryOfOrigin,
                      extraction.originalPackingList?.countryOfOrigin,
                      null,
                      true,
                    ],
                    [
                      "Total packages",
                      totalPackages,
                      setTotalPackages,
                      extraction.originalPackingList?.totalPackages == null
                        ? null
                        : String(extraction.originalPackingList.totalPackages),
                      "totalPackages",
                      true,
                    ],
                    [
                      "Total gross weight",
                      totalGrossWeight,
                      setTotalGrossWeight,
                      extraction.originalPackingList?.totalGrossWeight == null
                        ? null
                        : String(
                            extraction.originalPackingList.totalGrossWeight,
                          ),
                      "totalGrossWeight",
                      true,
                    ],
                    [
                      "Total net weight",
                      totalNetWeight,
                      setTotalNetWeight,
                      extraction.originalPackingList?.totalNetWeight == null
                        ? null
                        : String(extraction.originalPackingList.totalNetWeight),
                      "totalNetWeight",
                      true,
                    ],
                    [
                      "Weight unit",
                      weightUnit,
                      setWeightUnit,
                      extraction.originalPackingList?.weightUnit,
                      null,
                      true,
                    ],
                  ] as const
                ).map(
                  ([label, value, setter, original, sourceKey, optional]) => (
                  <div
                    key={label}
                    className="space-y-1.5"
                    onClick={() => {
                      if (sourceKey) setPreferredAssignField(sourceKey);
                      const source =
                        sourceKey && extraction.packingList?.fieldSources
                          ? extraction.packingList.fieldSources[sourceKey]
                          : null;
                      setHighlight({
                        locations: source ? [source] : [],
                        label,
                      });
                    }}
                  >
                    <Label>
                      {label}
                      {optional ? (
                        <span className="ml-1 font-normal text-muted-foreground">
                          (optional)
                        </span>
                      ) : null}
                    </Label>
                    <Input
                      value={value}
                      disabled={!canEdit}
                      onChange={(event) => {
                        setter(event.target.value);
                        markDirty();
                      }}
                    />
                    {(original ?? "") !== value ? (
                      <p className="text-[11px] text-amber-700">
                        Original: {original?.trim() ? original : "empty"}
                      </p>
                    ) : !value.trim() ? (
                      <p className="text-[11px] text-muted-foreground">
                        Field not detected
                        {optional
                          ? " (optional)"
                          : " — manual review required"}
                      </p>
                    ) : null}
                    {canEdit && sourceKey && !String(value).trim() ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-1"
                        disabled={retryingField === sourceKey}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleRetryHeaderField(sourceKey, (next) => {
                            setter(next);
                          });
                        }}
                      >
                        {retryingField === sourceKey
                          ? "Searching…"
                          : "Retry Field Extraction"}
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-foreground">
                  {isCustomsProductList
                    ? `Customs product schedule (${lines.length} rows)`
                    : "Packing list products"}
                </h2>
                {canEdit ? (
                  <Button type="button" variant="outline" size="sm" onClick={addLine}>
                    <Plus className="size-4" />
                    Add line
                  </Button>
                ) : null}
              </div>
              {incompleteTableWarnings.length > 0 ? (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
                  <p className="font-medium">
                    Some product rows or values may not have been extracted
                    correctly. Please review the highlighted sections.
                  </p>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {incompleteTableWarnings.slice(0, 4).map((issue) => (
                      <li key={`${issue.code}-${issue.message}`}>
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {missingProductCells.length > 0 ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">
                      Missing product fields ({missingProductCells.length} row
                      {missingProductCells.length === 1 ? "" : "s"})
                    </p>
                    {canEdit ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleRetryMissingFields}
                      >
                        Retry Missing Fields
                      </Button>
                    ) : null}
                  </div>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {missingProductCells.slice(0, 8).map((item) => (
                      <li key={item.lineKey}>
                        {item.name}: {item.fields.join(", ")}
                      </li>
                    ))}
                    {missingProductCells.length > 8 ? (
                      <li>
                        …and {missingProductCells.length - 8} more
                      </li>
                    ) : null}
                  </ul>
                </div>
              ) : null}
              <p className="text-sm text-muted-foreground">
                Products proposed for import:{" "}
                {lines.filter((line) => line.selected !== false).length}. Detail
                rows: {lines.filter((line) => line.rowRole === "detail").length}.
                Subtotals detected:{" "}
                {lines.filter((line) => line.rowRole === "summary").length}.
                Consolidated products:{" "}
                {lines.filter((line) => line.rowRole === "consolidated").length}.
                Detail rows stay in the preview and are not imported when a
                consolidated product replaces them. Separate detail rows remain
                proposed for import. Subtotals are excluded from import.
              </p>
              <div className="overflow-x-auto">
                <table className="min-w-[1500px] w-full text-left text-sm">
                  <thead className="bg-muted/60">
                    <tr>
                      {isCustomsProductList ? (
                        <>
                          <th className="px-2 py-2">Excel Row</th>
                          <th className="px-2 py-2">Worksheet</th>
                          <th className="px-2 py-2">Section</th>
                          <th className="px-2 py-2">Qty</th>
                          <th className="px-2 py-2">Product Name</th>
                          <th className="px-2 py-2">Extended Value</th>
                          <th className="px-2 py-2">COO</th>
                          <th className="px-2 py-2">Original HTS Code</th>
                          <th className="px-2 py-2">Chapter 98 HTS</th>
                          <th className="px-2 py-2">Row Role</th>
                          <th className="px-2 py-2">FDA Reference</th>
                          <th className="px-2 py-2">Source OCR</th>
                          <th className="px-2 py-2">Status</th>
                          <th className="px-2 py-2" />
                        </>
                      ) : (
                        <>
                          <th className="px-2 py-2">SKU</th>
                          <th className="px-2 py-2">Description</th>
                          <th className="px-2 py-2">Qty</th>
                          <th className="px-2 py-2">UOM</th>
                          <th className="px-2 py-2">Packages</th>
                          <th className="px-2 py-2">Gross</th>
                          <th className="px-2 py-2">Net</th>
                          <th className="px-2 py-2">Origin</th>
                          <th className="px-2 py-2">Excel Row</th>
                          <th className="px-2 py-2">Original HTS Code</th>
                          <th className="px-2 py-2">Chapter 98 HTS</th>
                          <th className="px-2 py-2">Row Role</th>
                          <th className="px-2 py-2" />
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => (
                      <tr
                        key={line.lineKey}
                        className="border-t border-border"
                        onClick={() => {
                          const source =
                            line.sources?.productName ??
                            line.sources?.description ??
                            line.sources?.quantity ??
                            null;
                          setHighlight({
                            locations: source ? [source] : [],
                            label: line.productName ?? line.description ?? "Line",
                          });
                        }}
                      >
                        {isCustomsProductList ? (
                          <>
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
                            <td className="px-2 py-2">
                              <Input
                                value={line.sectionLabel ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    sectionLabel: event.target.value || null,
                                  })
                                }
                                className="min-w-24"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <Input
                                value={line.quantity ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    quantity:
                                      event.target.value === ""
                                        ? null
                                        : Number(event.target.value),
                                  })
                                }
                                className="w-20"
                              />
                              {line.quantity == null ? (
                                <p className="text-[11px] text-amber-700">Uncertain</p>
                              ) : null}
                            </td>
                            <td className="px-2 py-2">
                              <Input
                                value={line.productName ?? line.description ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    productName: event.target.value || null,
                                    description: event.target.value || null,
                                  })
                                }
                                className="min-w-44"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <Input
                                value={line.lineTotal ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    lineTotal:
                                      event.target.value === ""
                                        ? null
                                        : Number(event.target.value),
                                  })
                                }
                                className="w-28"
                              />
                              {line.lineTotal == null ? (
                                <p className="text-[11px] text-amber-700">Missing</p>
                              ) : null}
                            </td>
                            <td className="px-2 py-2">
                              <Input
                                value={line.countryOfOrigin ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    countryOfOrigin: event.target.value || null,
                                  })
                                }
                                className="w-16"
                              />
                              {!line.countryOfOrigin ? (
                                <div className="space-y-1">
                                  <p className="text-[11px] text-amber-700">
                                    Missing
                                  </p>
                                  {canEdit ? (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2 text-[11px]"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        handleRetryLineCell(
                                          line,
                                          "countryOfOrigin",
                                        );
                                      }}
                                    >
                                      Retry Field Extraction
                                    </Button>
                                  ) : null}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-2 py-2">
                              <Input
                                aria-label="Original HTS Code"
                                value={line.documentHtsCode ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    documentHtsCode: event.target.value || null,
                                    documentHtsLookup:
                                      event.target.value.replace(/[^0-9A-Za-z]/g, "") ||
                                      null,
                                  })
                                }
                                className="min-w-32 font-mono"
                              />
                              {line.sourceTariffCode &&
                              line.sourceTariffCode !== line.documentHtsCode ? (
                                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                                  Source: {line.sourceTariffCode}
                                </p>
                              ) : null}
                              {line.documentHtsKind ? (
                                <p className="text-[11px] text-muted-foreground">
                                  {line.documentHtsKind === "hs"
                                    ? "HS code"
                                    : line.documentHtsKind === "hts"
                                      ? "US HTS"
                                      : "Document code"}
                                </p>
                              ) : null}
                              {!line.documentHtsCode ? (
                                <div className="space-y-1">
                                  <p className="text-[11px] text-amber-700">
                                    Missing
                                  </p>
                                  {canEdit ? (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-7 px-2 text-[11px]"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        handleRetryLineCell(
                                          line,
                                          "documentHtsCode",
                                        );
                                      }}
                                    >
                                      Retry Field Extraction
                                    </Button>
                                  ) : null}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-2 py-2">
                              <Input
                                aria-label="Chapter 98 HTS"
                                value={line.chapter98HtsCode ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    chapter98HtsCode: event.target.value || null,
                                  })
                                }
                                className="min-w-32 font-mono"
                              />
                            </td>
                            <td className="px-2 py-2 text-xs">
                              {line.rowRole ?? "product"}
                              {line.consolidationNote ? (
                                <p className="mt-1 text-[11px] text-muted-foreground">
                                  {line.consolidationNote}
                                </p>
                              ) : null}
                              {line.rowRole === "consolidated" &&
                              line.sourceRowNumbers?.length ? (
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
                                          Row {rowNumber}: qty {detail?.quantity ?? "—"},
                                          extended {detail?.lineTotal ?? "—"}, HTS{" "}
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
                              {line.importStatus ? (
                                <p className="mt-1 text-[11px]">{line.importStatus}</p>
                              ) : null}
                            </td>
                            <td className="px-2 py-2">
                              <Input
                                value={line.fdaReference ?? ""}
                                disabled={!canEdit}
                                onChange={(event) =>
                                  updateLine(line.lineKey, {
                                    fdaReference: event.target.value || null,
                                  })
                                }
                                className="w-20"
                              />
                            </td>
                            <td className="px-2 py-2 max-w-[220px]">
                              <p
                                className="truncate text-[11px] text-muted-foreground"
                                title={
                                  line.sources?.description?.sourceText ??
                                  line.sources?.productName?.sourceText ??
                                  undefined
                                }
                              >
                                {line.sources?.description?.sourceText ??
                                  line.sources?.productName?.sourceText ??
                                  "—"}
                              </p>
                            </td>
                            <td className="px-2 py-2 text-xs text-muted-foreground">
                              {line.reviewStatus ?? "extracted"}
                            </td>
                          </>
                        ) : (
                          <>
                        <td className="px-2 py-2">
                          <Input
                            value={line.sku ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                sku: event.target.value || null,
                              })
                            }
                            className="min-w-24"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            value={line.description ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                description: event.target.value || null,
                              })
                            }
                            className="min-w-40"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            value={line.quantity ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                quantity:
                                  event.target.value === ""
                                    ? null
                                    : Number(event.target.value),
                              })
                            }
                            className="w-20"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            value={line.unitOfMeasure ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                unitOfMeasure: event.target.value || null,
                              })
                            }
                            className="w-16"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            value={line.packages ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                packages:
                                  event.target.value === ""
                                    ? null
                                    : Number(event.target.value),
                              })
                            }
                            className="w-20"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            value={line.grossWeight ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                grossWeight:
                                  event.target.value === ""
                                    ? null
                                    : Number(event.target.value),
                              })
                            }
                            className="w-20"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            value={line.netWeight ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                netWeight:
                                  event.target.value === ""
                                    ? null
                                    : Number(event.target.value),
                              })
                            }
                            className="w-20"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            value={line.countryOfOrigin ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                countryOfOrigin: event.target.value || null,
                              })
                            }
                            className="min-w-24"
                          />
                        </td>
                        <td className="px-2 py-2 whitespace-nowrap">
                          {line.sourceRowNumber ?? "—"}
                          {line.sourceWorksheetName ? (
                            <p className="text-[11px] text-muted-foreground">
                              {line.sourceWorksheetName}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            aria-label="Original HTS Code"
                            value={line.documentHtsCode ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                documentHtsCode: event.target.value || null,
                                documentHtsLookup:
                                  event.target.value.replace(/[^0-9A-Za-z]/g, "") ||
                                  null,
                              })
                            }
                            className="min-w-32 font-mono"
                          />
                          {line.sourceTariffCode &&
                          line.sourceTariffCode !== line.documentHtsCode ? (
                            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                              Source: {line.sourceTariffCode}
                            </p>
                          ) : null}
                          {line.documentHtsKind ? (
                            <p className="text-[11px] text-muted-foreground">
                              {line.documentHtsKind === "hs"
                                ? "HS code"
                                : line.documentHtsKind === "hts"
                                  ? "US HTS"
                                  : "Document code"}
                            </p>
                          ) : null}
                          {!line.documentHtsCode ? (
                            <p className="text-[11px] text-amber-700">Missing</p>
                          ) : null}
                        </td>
                        <td className="px-2 py-2">
                          <Input
                            aria-label="Chapter 98 HTS"
                            value={line.chapter98HtsCode ?? ""}
                            disabled={!canEdit}
                            onChange={(event) =>
                              updateLine(line.lineKey, {
                                chapter98HtsCode: event.target.value || null,
                              })
                            }
                            className="min-w-32 font-mono"
                          />
                        </td>
                        <td className="px-2 py-2 text-xs">
                          {line.rowRole ?? "product"}
                          {line.consolidationNote ? (
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {line.consolidationNote}
                            </p>
                          ) : null}
                          {line.rowRole === "consolidated" &&
                          line.sourceRowNumbers?.length ? (
                            <details className="mt-1">
                              <summary>Original Excel rows</summary>
                              <ul className="list-disc pl-4">
                                {(line.sourceHtsCodes?.length
                                  ? line.sourceHtsCodes
                                  : line.sourceRowNumbers.map((rowNumber) => ({
                                      row: rowNumber,
                                      hts:
                                        lines.find(
                                          (candidate) =>
                                            candidate.sourceRowNumber === rowNumber &&
                                            candidate.rowRole === "detail",
                                        )?.documentHtsCode ?? null,
                                    }))
                                ).map((entry) => (
                                  <li key={entry.row}>
                                    Row {entry.row}: HTS {entry.hts ?? "—"}
                                  </li>
                                ))}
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
                          </>
                        )}
                        <td className="px-2 py-2">
                          {canEdit ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() =>
                                setLines((current) =>
                                  current.filter(
                                    (item) => item.lineKey !== line.lineKey,
                                  ),
                                )
                              }
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {canEdit ? (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setRejectOpen(true)}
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
                    blocking.length > 0 ||
                    (warnings.length > 0 && !acknowledgeWarnings)
                  }
                >
                  Approve Packing List
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={approving}
                  onClick={() => {
                    void handleApprove("view_existing");
                  }}
                >
                  View Existing Import
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={approving}
                  onClick={() => {
                    void handleApprove("reprocess");
                  }}
                >
                  Reprocess Import
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={approving}
                  onClick={() => {
                    void handleApprove("update_from_source");
                  }}
                >
                  Update From Source
                </Button>
              </div>
            ) : null}
          </section>
        </div>
      )}

      <DocumentApprovalOverlay phase={approval.phase} />

      <ConfirmDialog
        open={approveOpen}
        onOpenChange={setApproveOpen}
        title="Approve packing list?"
        description="Selected packing lines will be imported as shipment products (unit price 0 when missing). Packing data is also saved for document comparison."
        confirmLabel={approving ? "Approving..." : "Approve"}
        busy={approving}
        keepOpenOnConfirm
        onConfirm={() => {
          void handleApprove();
        }}
      />

      <ConfirmDialog
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        title="Reject packing list extraction?"
        description="Rejected reviews cannot be approved. You can extract again later."
        confirmLabel="Reject"
        tone="danger"
        onConfirm={() => {
          void handleReject();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="pl-reject-reason">Reason (optional)</Label>
          <Input
            id="pl-reject-reason"
            value={rejectReason}
            onChange={(event) => setRejectReason(event.target.value)}
          />
        </div>
      </ConfirmDialog>

    </div>
  );
}
