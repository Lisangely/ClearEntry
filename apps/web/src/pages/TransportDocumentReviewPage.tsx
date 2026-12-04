import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  emptyTransportDocument,
  type DocumentExtraction,
  type DocumentSelection,
  type ExtractedTransportDocument,
  type OcrSegmentDto,
  type ShipmentTransportApplyField,
  type TransportFieldComparison,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LoadingIndicator } from "@/components/loading-indicator";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
  applyTransportFields,
  assignManualMapping,
  getDocumentReview,
  getTransportComparison,
  listDocumentOcrSegments,
  rejectDocumentReview,
  runRegionOcr,
  updateDocumentReview,
} from "@/services/extractions";

type LoadState = "loading" | "ready" | "error";

export function TransportDocumentReviewPage() {
  const { shipmentId = "", documentId = "" } = useParams();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const approval = useDocumentApproval(
    "Unable to apply transportation fields",
  );
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [extraction, setExtraction] = useState<DocumentExtraction | null>(null);
  const [draft, setDraft] = useState<ExtractedTransportDocument>(
    emptyTransportDocument(),
  );
  const [comparisons, setComparisons] = useState<TransportFieldComparison[]>(
    [],
  );
  const [highlight, setHighlight] = useState<DocumentPreviewHighlight | null>(
    null,
  );
  const [selectionMode, setSelectionMode] =
    useState<DocumentSelectionMode>("idle");
  const [ocrSegments, setOcrSegments] = useState<OcrSegmentDto[]>([]);
  const [activeSelection, setActiveSelection] =
    useState<DocumentSelection | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);
  const [preferredAssignField, setPreferredAssignField] = useState<
    string | null
  >(null);
  const [shipmentUpdatedAt, setShipmentUpdatedAt] = useState<string | null>(
    null,
  );
  const [extractionId, setExtractionId] = useState<string | null>(null);
  const [selected, setSelected] = useState<
    Record<ShipmentTransportApplyField, boolean>
  >({
    billOfLadingNumber: false,
    supplier: false,
    consignee: false,
    containerNumber: false,
    transportationMode: false,
  });
  const [proposed, setProposed] = useState<
    Record<ShipmentTransportApplyField, string>
  >({
    billOfLadingNumber: "",
    supplier: "",
    consignee: "",
    containerNumber: "",
    transportationMode: "",
  });
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const load = useCallback(async () => {
    setLoadState("loading");
    setError(null);
    try {
      const data = await getDocumentReview(documentId);
      setExtraction(data);
      setDraft(data.transport ?? emptyTransportDocument());
      const comparison = await getTransportComparison(documentId);
      setComparisons(comparison.comparisons);
      setShipmentUpdatedAt(comparison.shipmentUpdatedAt);
      setExtractionId(comparison.extractionId);
      setSelected(
        Object.fromEntries(
          comparison.comparisons.map((row) => [row.field, row.selectedByDefault]),
        ) as Record<ShipmentTransportApplyField, boolean>,
      );
      setProposed(
        Object.fromEntries(
          comparison.comparisons.map((row) => [
            row.field,
            row.proposedValue ?? "",
          ]),
        ) as Record<ShipmentTransportApplyField, string>,
      );
      setLoadState("ready");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load transport extraction",
      );
      setLoadState("error");
    }
  }, [documentId]);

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

  const canEdit =
    extraction?.status === "ready_for_review" ||
    extraction?.status === "in_review";

  const transportKind =
    extraction?.extractionKind === "air_waybill"
      ? "air_waybill"
      : extraction?.extractionKind === "bill_of_lading"
        ? "bill_of_lading"
        : "transport_document";

  const selectedChanges = useMemo(
    () =>
      comparisons.filter(
        (row) => selected[row.field] && (proposed[row.field] ?? "") !== "",
      ),
    [comparisons, proposed, selected],
  );

  async function handleSave() {
    setSaving(true);
    try {
      const updated = await updateDocumentReview(documentId, {
        ...draft,
        acknowledgeWarnings: true,
      });
      setExtraction(updated);
      setDraft(updated.transport ?? draft);
      pushToast({
        tone: "success",
        title: "Transport review saved",
        description: "Corrections were stored. Shipment fields were not changed.",
      });
      await load();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Save failed",
        description:
          err instanceof ApiError ? err.message : "Unable to save review",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleReject() {
    try {
      const updated = await rejectDocumentReview(documentId, {
        reason: "Transport extraction rejected during review",
      });
      setExtraction(updated);
      pushToast({
        tone: "success",
        title: "Extraction rejected",
        description: "Rejected data will not update the shipment.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Reject failed",
        description:
          err instanceof ApiError ? err.message : "Unable to reject extraction",
      });
    }
  }

  async function handleConfirmApply() {
    if (!extractionId || !shipmentUpdatedAt) return;
    const result = await approval.runApproval(async () => {
      try {
        const applied = await applyTransportFields(documentId, {
          extractionId,
          expectedShipmentUpdatedAt: shipmentUpdatedAt,
          fields: selectedChanges.map((row) => ({
            field: row.field,
            value: proposed[row.field] || null,
          })),
        });
        setConfirmOpen(false);
        pushToast({
          tone: "success",
          title: "Document approved",
          description: `Applied ${applied.appliedFields.length} field(s). Opening Shipment Details.`,
        });
        navigate(`/shipments/${shipmentId}`);
      } catch (err) {
        throw new Error(
          formatApprovalError(err, "Unable to apply transportation fields"),
        );
      }
    });

    if (result.duplicate) return;
    if (!result.ok) {
      pushToast({
        tone: "error",
        title: "Update failed",
        description:
          result.error ?? "Unable to apply transportation fields",
      });
      approval.reset();
    }
  }

  function setField<K extends keyof ExtractedTransportDocument>(
    key: K,
    value: ExtractedTransportDocument[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  if (loadState === "loading") {
    return <LoadingIndicator label="Loading transport extraction..." />;
  }

  if (loadState === "error" || !extraction) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Review transportation data"
          description={error ?? "Extraction not found"}
        />
        <Link
          to={`/shipments/${shipmentId}`}
          className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm"
        >
          Back to shipment
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Review transportation data"
        description={`${extraction.originalFilename} · ${extraction.provider}${extraction.modelId ? ` · ${extraction.modelId}` : ""}`}
        actions={
          <StatusBadge
            label={extraction.status}
            tone={
              extraction.status === "approved"
                ? "success"
                : extraction.status === "rejected" ||
                    extraction.status === "failed"
                  ? "danger"
                  : "info"
            }
          />
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="min-h-[28rem] space-y-3 overflow-hidden rounded-xl border border-border bg-card p-3">
          <DocumentPreviewPane
            document={{
              id: documentId,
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
              documentKind={transportKind}
              preferredFieldPath={preferredAssignField}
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
              onConfirm={async ({ fieldPath, correctedValue }) => {
                setAssignBusy(true);
                try {
                  const result = await assignManualMapping(documentId, {
                    fieldPath,
                    selectedText: activeSelection.text || correctedValue,
                    correctedValue,
                    sourcePage: activeSelection.pageNumber,
                    boundingBoxes: activeSelection.boundingBoxes,
                    method: activeSelection.method,
                  });
                  setExtraction(result.extraction);
                  setDraft(
                    result.extraction.transport ?? emptyTransportDocument(),
                  );
                  setActiveSelection(null);
                  setSelectionMode("idle");
                  setPreferredAssignField(null);
                  pushToast({
                    title: "Assignment saved",
                    description: `${fieldPath} updated from document selection. Confirm Apply to update the shipment.`,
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
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            Extracted values are proposals only. Select fields below and confirm
            before updating the shipment.
          </div>

          {(extraction.warnings.length > 0 ||
            extraction.detectionWarnings.length > 0) && (
            <div className="space-y-2 rounded-xl border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-950">
              {[
                ...extraction.detectionWarnings,
                ...extraction.warnings.map((warning) => warning.message),
              ].map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Apply</th>
                  <th className="px-3 py-2">Field</th>
                  <th className="px-3 py-2">Current shipment</th>
                  <th className="px-3 py-2">Extracted</th>
                  <th className="px-3 py-2">Proposed</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {comparisons.map((row) => (
                  <tr key={row.field} className="border-t border-border">
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={Boolean(selected[row.field])}
                        disabled={!row.extractedValue && !proposed[row.field]}
                        onChange={(event) =>
                          setSelected((current) => ({
                            ...current,
                            [row.field]: event.target.checked,
                          }))
                        }
                      />
                    </td>
                    <td className="px-3 py-2 font-medium">{row.label}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {row.currentValue ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {row.extractedValue ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        value={proposed[row.field] ?? ""}
                        onChange={(event) =>
                          setProposed((current) => ({
                            ...current,
                            [row.field]: event.target.value,
                          }))
                        }
                      />
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        label={row.status.replaceAll("_", " ")}
                        tone={
                          row.status === "different"
                            ? "danger"
                            : row.status === "same"
                              ? "success"
                              : "neutral"
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {(
              [
                ["documentNumber", "Document number"],
                ["documentDate", "Document date"],
                ["shipper", "Shipper"],
                ["consignee", "Consignee"],
                ["notifyParty", "Notify party"],
                ["carrier", "Carrier"],
                ["vesselName", "Vessel name"],
                ["voyageNumber", "Voyage number"],
                ["flightNumber", "Flight number"],
                ["portOfLoading", "Port of loading"],
                ["portOfDischarge", "Port of discharge"],
                ["placeOfDelivery", "Place of delivery"],
                ["cargoDescription", "Cargo description"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="space-y-1 text-sm"
                onClick={() => {
                  setPreferredAssignField(key);
                  const source = draft.fieldSources?.[key] ?? null;
                  setHighlight({
                    locations: source ? [source] : [],
                    label,
                  });
                }}
              >
                <span className="font-medium text-foreground">{label}</span>
                <Input
                  value={String(draft[key] ?? "")}
                  onChange={(event) =>
                    setField(key, event.target.value || null)
                  }
                />
              </label>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
            >
              {saving ? "Saving..." : "Save review progress"}
            </Button>
            <Button
              type="button"
              disabled={selectedChanges.length === 0 || approval.isBusy}
              onClick={() => setConfirmOpen(true)}
            >
              Apply Selected Fields to Shipment
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleReject()}
            >
              Reject extracted data
            </Button>
            <Link
              to={`/shipments/${shipmentId}`}
              className="inline-flex h-8 items-center rounded-lg px-3 text-sm text-foreground hover:bg-muted"
            >
              Back to shipment
            </Link>
          </div>
        </div>
      </div>

      <DocumentApprovalOverlay
        phase={approval.phase}
        label="Approving Document..."
      />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm shipment updates"
        description={`You are about to update ${selectedChanges.length} shipment field${selectedChanges.length === 1 ? "" : "s"} using information extracted from this document.`}
        confirmLabel={approval.isBusy ? "Approving..." : "Confirm Updates"}
        cancelLabel="Cancel"
        busy={approval.isBusy}
        keepOpenOnConfirm
        onConfirm={() => void handleConfirmApply()}
      >
        <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
          {selectedChanges.map((row) => (
            <li key={row.field}>
              <span className="font-medium text-foreground">{row.label}:</span>{" "}
              {row.currentValue ?? "—"} → {proposed[row.field] || "—"}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
