import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  htsReviewStatusLabel,
  htsValidationStatusLabel,
  htsAutoApprovalStatusLabel,
  type HtsAutoApprovalRecord,
  type HtsShipmentSummary,
  type HtsValidationStatus,
  type ShipmentDetails,
} from "@clearentry/shared";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";
import { ApiError } from "@/services/api";
import {
  getShipmentHtsSummary,
  listShipmentHtsAutoApprovals,
} from "@/services/hts";

interface HtsClassificationPanelProps {
  shipment: ShipmentDetails;
}

type FilterId =
  | "all"
  | "missing"
  | "invalid"
  | "needs_review"
  | "confirmed";

function toneForValidation(
  status: HtsValidationStatus,
): "success" | "danger" | "warning" | "neutral" | "info" {
  switch (status) {
    case "valid_reference_code":
      return "success";
    case "missing_hts_code":
    case "invalid_format":
    case "code_not_found":
      return "danger";
    case "needs_classification_review":
    case "reference_data_unavailable":
      return "warning";
    default:
      return "neutral";
  }
}

export function HtsClassificationPanel({
  shipment,
}: HtsClassificationPanelProps) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<HtsShipmentSummary | null>(null);
  const [filter, setFilter] = useState<FilterId>("all");
  const [approvalsByProduct, setApprovalsByProduct] = useState<
    Record<string, HtsAutoApprovalRecord>
  >({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getShipmentHtsSummary(shipment.id);
      setSummary(data);
      try {
        const approvals = await listShipmentHtsAutoApprovals(shipment.id);
        const byProduct: Record<string, HtsAutoApprovalRecord> = {};
        for (const row of approvals) byProduct[row.productId] = row;
        setApprovalsByProduct(byProduct);
      } catch {
        setApprovalsByProduct({});
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to load HTS summary",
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

  const filtered = useMemo(() => {
    if (!summary) return [];
    const priority = (row: (typeof summary.products)[number]) => {
      const approval = approvalsByProduct[row.productId];
      if (
        row.validationStatus === "missing_hts_code" ||
        row.validationStatus === "invalid_format" ||
        row.validationStatus === "code_not_found" ||
        approval?.validationStatus === "validation_error" ||
        approval?.validationStatus === "obsolete_hts" ||
        approval?.validationStatus === "invalid_hts" ||
        approval?.validationStatus === "hts_check_failed" ||
        approval?.validationStatus === "missing_original_hts"
      ) {
        return 0;
      }
      if (approval?.validationStatus === "auto_approved") return 2;
      return 1;
    };
    return summary.products
      .filter((row) => {
      if (filter === "all") return true;
      if (filter === "missing") {
        return row.validationStatus === "missing_hts_code";
      }
      if (filter === "invalid") {
        return (
          row.validationStatus === "invalid_format" ||
          row.validationStatus === "code_not_found"
        );
      }
      if (filter === "needs_review") {
        const approval = approvalsByProduct[row.productId];
        if (approval?.validationStatus === "auto_approved") return false;
        return (
          row.validationStatus === "needs_classification_review" ||
          row.validationStatus === "reference_data_unavailable" ||
          row.flaggedForAdditionalReview ||
          row.reviewStatus === "flagged" ||
          approval?.validationStatus === "needs_review" ||
          approval?.validationStatus === "missing_original_hts" ||
          approval?.validationStatus === "validation_error" ||
          approval?.validationStatus === "obsolete_hts" ||
          approval?.validationStatus === "invalid_hts" ||
          approval?.validationStatus === "hts_check_failed"
        );
      }
      if (approvalsByProduct[row.productId]?.validationStatus === "auto_approved") {
        return true;
      }
      return row.reviewStatus === "confirmed";
    })
      .sort((left, right) => priority(left) - priority(right));
  }, [approvalsByProduct, filter, summary]);

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-12">
        <LoadingIndicator label="Loading HTS classification review" />
      </div>
    );
  }

  if (!summary) {
    return (
      <EmptyState
        title="Unable to load HTS classification review"
        description="Retry to load shipment HTS validation results."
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
      <DetailSection
        title="HTS Classification Review"
        description="Reference-code existence checks against imported USITC data. This is not automated legal classification."
      >
        {!summary.referenceDataAvailable ? (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            No HTS reference edition is imported yet. Import an official USITC CSV
            from Settings before validating code existence.
          </p>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            Reference edition: {summary.referenceEdition?.editionLabel} · Source:{" "}
            {summary.referenceEdition?.source}
          </p>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {(
            [
              ["Total Products", summary.totalProducts],
              ["Products With HTS Codes", summary.withHtsCodes],
              ["Missing HTS Codes", summary.missingHtsCodes],
              ["Invalid Reference Codes", summary.invalidReferenceCodes],
              ["Products Requiring Review", summary.needsReview],
              ["Confirmed Classifications", summary.confirmedClassifications],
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
      </DetailSection>

      <DetailSection
        title="Classification table"
        description="Statuses come from live product records and validation against the imported reference edition."
      >
        <div className="mt-4 space-y-4">
          <Select
            aria-label="Filter HTS classification results"
            value={filter}
            onChange={(event) => setFilter(event.target.value as FilterId)}
            className="sm:w-56"
          >
            <option value="all">All Products</option>
            <option value="missing">Missing Codes</option>
            <option value="invalid">Invalid Codes</option>
            <option value="needs_review">Needs Review</option>
            <option value="confirmed">Confirmed</option>
          </Select>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-muted/60">
                <tr>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2">Product Description</th>
                  <th className="px-3 py-2">Current HTS Code</th>
                  <th className="px-3 py-2">Official Reference Description</th>
                  <th className="px-3 py-2">Validation Status</th>
                  <th className="px-3 py-2">Review Status</th>
                  <th className="px-3 py-2">HTS Approval</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.productId} className="border-t border-border">
                    <td className="px-3 py-2 font-mono text-xs">{row.sku}</td>
                    <td className="px-3 py-2">{row.description}</td>
                    <td className="px-3 py-2">{row.htsCode || "—"}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {row.officialDescription || "—"}
                    </td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        label={htsValidationStatusLabel(row.validationStatus)}
                        tone={toneForValidation(row.validationStatus)}
                      />
                    </td>
                    <td className="px-3 py-2">
                      {row.reviewStatus
                        ? htsReviewStatusLabel(row.reviewStatus)
                        : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {approvalsByProduct[row.productId] ? (
                        <StatusBadge
                          label={htsAutoApprovalStatusLabel(
                            approvalsByProduct[row.productId]!.validationStatus,
                          )}
                          tone={
                            approvalsByProduct[row.productId]!
                              .validationStatus === "auto_approved"
                              ? "success"
                              : approvalsByProduct[row.productId]!
                                      .validationStatus === "validation_error" ||
                                  approvalsByProduct[row.productId]!
                                    .validationStatus === "invalid_hts" ||
                                  approvalsByProduct[row.productId]!
                                    .validationStatus === "hts_check_failed"
                                ? "danger"
                                : approvalsByProduct[row.productId]!
                                      .validationStatus === "obsolete_hts"
                                  ? "warning"
                                  : "warning"
                          }
                          title={
                            approvalsByProduct[row.productId]!.explanation
                          }
                        />
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <Link
                        to={`/shipments/${shipment.id}/products/${row.productId}/hts-review`}
                        className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
                      >
                        Review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </DetailSection>
    </div>
  );
}
