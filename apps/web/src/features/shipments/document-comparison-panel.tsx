import { useCallback, useEffect, useMemo, useState } from "react";
import {
  discrepancyReviewStatusLabel,
  matchStatusLabel,
  type DocumentComparison,
  type DocumentComparisonResult,
  type DocumentExtraction,
  type MatchStatus,
  type ShipmentDetails,
  type ShipmentDocument,
} from "@clearentry/shared";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";
import { ApiError } from "@/services/api";
import {
  createShipmentComparison,
  getComparison,
  listShipmentComparisons,
  updateComparisonResult,
} from "@/services/comparisons";
import { listShipmentDocuments } from "@/services/documents";
import { getDocumentReview } from "@/services/extractions";

interface DocumentComparisonPanelProps {
  shipment: ShipmentDetails;
}

type FilterId =
  | "all"
  | "matched"
  | "mismatch"
  | "missing"
  | "unexpected"
  | "requires_review"
  | "not_comparable";

function matchTone(
  status: MatchStatus,
): "success" | "danger" | "warning" | "neutral" | "info" {
  switch (status) {
    case "matched":
      return "success";
    case "mismatch":
    case "missing":
    case "unexpected":
      return "danger";
    case "requires_review":
      return "warning";
    default:
      return "neutral";
  }
}

export function DocumentComparisonPanel({
  shipment,
}: DocumentComparisonPanelProps) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [documents, setDocuments] = useState<ShipmentDocument[]>([]);
  const [approvedByDocument, setApprovedByDocument] = useState<
    Record<string, DocumentExtraction>
  >({});
  const [comparisons, setComparisons] = useState<DocumentComparison[]>([]);
  const [activeComparison, setActiveComparison] =
    useState<DocumentComparison | null>(null);
  const [invoiceDocumentId, setInvoiceDocumentId] = useState("");
  const [packingListDocumentId, setPackingListDocumentId] = useState("");
  const [filter, setFilter] = useState<FilterId>("all");
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const docsResponse = await listShipmentDocuments(shipment.id, {});
      setDocuments(docsResponse.data);

      const candidates = docsResponse.data.filter(
        (doc) =>
          doc.documentType === "commercial_invoice" ||
          doc.documentType === "packing_list",
      );
      const approvedEntries = await Promise.all(
        candidates.map(async (doc) => {
          try {
            const review = await getDocumentReview(doc.id);
            if (review.status === "approved") {
              return [doc.id, review] as const;
            }
          } catch {
            return null;
          }
          return null;
        }),
      );
      const approved = Object.fromEntries(
        approvedEntries.filter(Boolean) as Array<
          readonly [string, DocumentExtraction]
        >,
      );
      setApprovedByDocument(approved);

      const comparisonList = await listShipmentComparisons(shipment.id);
      setComparisons(comparisonList);
      const latestActive =
        comparisonList.find((row) => row.status === "active") ??
        comparisonList[0] ??
        null;
      if (latestActive) {
        const detailed = await getComparison(latestActive.id);
        setActiveComparison(detailed);
        setInvoiceDocumentId(detailed.invoiceDocumentId);
        setPackingListDocumentId(detailed.packingListDocumentId);
      } else {
        setActiveComparison(null);
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to load comparisons",
        description:
          err instanceof ApiError ? err.message : "Something went wrong",
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast, shipment.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const approvedInvoices = useMemo(
    () =>
      documents.filter(
        (doc) =>
          doc.documentType === "commercial_invoice" &&
          approvedByDocument[doc.id],
      ),
    [approvedByDocument, documents],
  );
  const approvedPackingLists = useMemo(
    () =>
      documents.filter(
        (doc) =>
          doc.documentType === "packing_list" && approvedByDocument[doc.id],
      ),
    [approvedByDocument, documents],
  );

  const results = activeComparison?.results ?? [];
  const filteredResults = results.filter((result) => {
    if (filter === "all") return true;
    if (filter === "mismatch") return result.matchStatus === "mismatch";
    if (filter === "missing") {
      return (
        result.matchStatus === "missing" || result.matchStatus === "unexpected"
      );
    }
    return result.matchStatus === filter;
  });

  const selectedResult =
    results.find((result) => result.id === selectedResultId) ?? null;

  async function handleCompare() {
    if (!invoiceDocumentId || !packingListDocumentId) {
      pushToast({
        tone: "error",
        title: "Select both documents",
        description:
          "Choose an approved Commercial Invoice and an approved Packing List.",
      });
      return;
    }
    setComparing(true);
    try {
      const comparison = await createShipmentComparison(shipment.id, {
        invoiceDocumentId,
        packingListDocumentId,
      });
      setActiveComparison(comparison);
      setComparisons((current) => [
        comparison,
        ...current.filter((row) => row.id !== comparison.id),
      ]);
      setSelectedResultId(null);
      pushToast({
        tone: "success",
        title: "Documents compared",
        description: `${comparison.summary.totalCompared} result(s) generated.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Comparison failed",
        description:
          err instanceof ApiError ? err.message : "Unable to compare documents",
      });
    } finally {
      setComparing(false);
    }
  }

  async function handleUpdateResult(
    result: DocumentComparisonResult,
    reviewStatus: DocumentComparisonResult["reviewStatus"],
  ) {
    try {
      const updated = await updateComparisonResult(result.id, {
        reviewStatus,
        reviewNotes: reviewNotes.trim() || null,
      });
      setActiveComparison((current) =>
        current
          ? {
              ...current,
              results: (current.results ?? []).map((row) =>
                row.id === updated.id ? updated : row,
              ),
            }
          : current,
      );
      pushToast({
        tone: "success",
        title: "Review updated",
        description: `Marked as ${discrepancyReviewStatusLabel(reviewStatus)}.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Update failed",
        description:
          err instanceof ApiError ? err.message : "Unable to update result",
      });
    }
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-16">
        <LoadingIndicator label="Loading document comparison" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <DetailSection
        title="Document Comparison"
        description="Compare an approved Commercial Invoice against an approved Packing List for this shipment."
      >
        <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1.5">
            <Label htmlFor="invoice-select">Approved Commercial Invoice</Label>
            <Select
              id="invoice-select"
              value={invoiceDocumentId}
              onChange={(event) => setInvoiceDocumentId(event.target.value)}
            >
              <option value="">Select invoice</option>
              {approvedInvoices.map((doc) => {
                const review = approvedByDocument[doc.id]!;
                return (
                  <option key={doc.id} value={doc.id}>
                    {doc.originalFilename}
                    {review.invoice.invoiceNumber
                      ? ` · ${review.invoice.invoiceNumber}`
                      : ""}
                    {review.importedAt
                      ? ` · approved ${new Date(review.importedAt).toLocaleDateString()}`
                      : ""}
                  </option>
                );
              })}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="packing-select">Approved Packing List</Label>
            <Select
              id="packing-select"
              value={packingListDocumentId}
              onChange={(event) => setPackingListDocumentId(event.target.value)}
            >
              <option value="">Select packing list</option>
              {approvedPackingLists.map((doc) => {
                const review = approvedByDocument[doc.id]!;
                return (
                  <option key={doc.id} value={doc.id}>
                    {doc.originalFilename}
                    {review.packingList?.packingListNumber
                      ? ` · ${review.packingList.packingListNumber}`
                      : ""}
                    {review.importedAt
                      ? ` · approved ${new Date(review.importedAt).toLocaleDateString()}`
                      : ""}
                  </option>
                );
              })}
            </Select>
          </div>
          <div className="flex items-end">
            <Button
              type="button"
              onClick={() => void handleCompare()}
              disabled={comparing}
            >
              {comparing ? "Comparing..." : "Compare Documents"}
            </Button>
          </div>
        </div>
        {approvedInvoices.length === 0 || approvedPackingLists.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Approve at least one Commercial Invoice and one Packing List in the
            Documents tab before comparing.
          </p>
        ) : null}
      </DetailSection>

      {activeComparison ? (
        <>
          {activeComparison.status === "outdated" ? (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              This comparison is outdated because a source document review
              changed. Run Compare Documents again.
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {(
              [
                ["Compared", activeComparison.summary.totalCompared],
                ["Matched", activeComparison.summary.matched],
                ["Discrepancies", activeComparison.summary.discrepancies],
                [
                  "Missing / Unexpected",
                  activeComparison.summary.missing +
                    activeComparison.summary.unexpected,
                ],
                ["Requires Review", activeComparison.summary.requiresReview],
              ] as const
            ).map(([label, value]) => (
              <div
                key={label}
                className="rounded-xl border border-border bg-card px-4 py-3 shadow-sm"
              >
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-2xl font-semibold text-foreground">
                  {value}
                </p>
              </div>
            ))}
          </div>

          <DetailSection
            title="Comparison results"
            description={`${activeComparison.invoiceFilename} vs ${activeComparison.packingListFilename}`}
          >
            <div className="mt-4 space-y-4">
              <Select
                aria-label="Filter comparison results"
                value={filter}
                onChange={(event) => setFilter(event.target.value as FilterId)}
                className="sm:w-56"
              >
                <option value="all">All Results</option>
                <option value="matched">Matches</option>
                <option value="mismatch">Mismatches</option>
                <option value="missing">Missing Information</option>
                <option value="requires_review">Requires Review</option>
                <option value="not_comparable">Not Comparable</option>
              </Select>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-muted/60">
                    <tr>
                      <th className="px-3 py-2">SKU / Product</th>
                      <th className="px-3 py-2">Invoice Qty</th>
                      <th className="px-3 py-2">Packing Qty</th>
                      <th className="px-3 py-2">Difference</th>
                      <th className="px-3 py-2">Match Status</th>
                      <th className="px-3 py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredResults.map((result) => (
                      <tr
                        key={result.id}
                        className={`cursor-pointer border-t border-border ${
                          selectedResultId === result.id ? "bg-muted/40" : ""
                        }`}
                        onClick={() => {
                          setSelectedResultId(result.id);
                          setReviewNotes(result.reviewNotes ?? "");
                        }}
                      >
                        <td className="px-3 py-2 font-medium">
                          {result.sku ? `${result.sku} · ` : ""}
                          {result.productLabel}
                        </td>
                        <td className="px-3 py-2">
                          {result.invoiceQuantity ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          {result.packingListQuantity ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          {result.quantityDifference == null
                            ? "—"
                            : result.quantityDifference}
                        </td>
                        <td className="px-3 py-2">
                          <StatusBadge
                            label={matchStatusLabel(result.matchStatus)}
                            tone={matchTone(result.matchStatus)}
                          />
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {result.details}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </DetailSection>

          {selectedResult ? (
            <DetailSection
              title="Discrepancy review"
              description="Review decisions are stored separately and do not modify source document data."
            >
              <div className="mt-4 space-y-3">
                <p className="text-sm text-foreground">
                  <span className="font-medium">{selectedResult.productLabel}</span>
                  {" · "}
                  {matchStatusLabel(selectedResult.matchStatus)}
                  {" · Review: "}
                  {discrepancyReviewStatusLabel(selectedResult.reviewStatus)}
                </p>
                <p className="text-sm text-muted-foreground">
                  Invoice: {selectedResult.invoiceDescription ?? "—"} / Qty{" "}
                  {selectedResult.invoiceQuantity ?? "—"}{" "}
                  {selectedResult.invoiceUnitOfMeasure ?? ""}
                </p>
                <p className="text-sm text-muted-foreground">
                  Packing List: {selectedResult.packingListDescription ?? "—"} /
                  Qty {selectedResult.packingListQuantity ?? "—"}{" "}
                  {selectedResult.packingListUnitOfMeasure ?? ""}
                </p>
                <p className="text-sm text-muted-foreground">
                  {selectedResult.details}
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="review-notes">Review note</Label>
                  <Input
                    id="review-notes"
                    value={reviewNotes}
                    onChange={(event) => setReviewNotes(event.target.value)}
                    placeholder="Add a compliance review note"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void handleUpdateResult(selectedResult, "reviewed")
                    }
                  >
                    Mark Reviewed
                  </Button>
                  <Button
                    type="button"
                    onClick={() =>
                      void handleUpdateResult(selectedResult, "resolved")
                    }
                  >
                    Mark Resolved
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      void handleUpdateResult(selectedResult, "open")
                    }
                  >
                    Reopen
                  </Button>
                </div>
              </div>
            </DetailSection>
          ) : null}
        </>
      ) : (
        <EmptyState
          title="No comparison yet"
          description="Select approved documents and click Compare Documents to review matches and discrepancies."
          className="border-0 bg-muted/30 py-12 shadow-none"
        />
      )}

      {comparisons.length > 1 ? (
        <p className="text-xs text-muted-foreground">
          {comparisons.length} comparison run(s) stored for this shipment.
          Previous runs remain available and may be marked outdated.
        </p>
      ) : null}
    </div>
  );
}
