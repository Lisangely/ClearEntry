import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Package, Pencil, Plus, Trash2 } from "lucide-react";
import {
  formatMinorAsCurrency,
  htsAssignedValidationStatusLabel,
  type HtsAssignedValidationBulkSummary,
  type HtsAssignedValidationResult,
  type HtsAssignedValidationStatus,
  htsAutoApprovalMethodLabel,
  htsAutoApprovalStatusLabel,
  chapter98EligibilityLabel,
  chapter98ValidationLabel,
  type Chapter98ClassificationRecord,
  type HtsAutoApprovalRecord,
  type ShipmentDocument,
  type Product,
  type ProductComplianceWarning,
  type ProductTotals,
  type ShipmentDetails,
} from "@clearentry/shared";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { SearchInput } from "@/components/search-input";
import { StatusBadge } from "@/components/status-badge";
import { SummaryCard } from "@/components/summary-card";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";
import { ProductFormDialog } from "@/features/shipments/product-form";
import { ApiError } from "@/services/api";
import {
  bulkHtsRecommendations,
  bulkValidateAssignedHts,
  listShipmentAssignedHtsValidations,
  listShipmentHtsAutoApprovals,
  overrideProductHtsAutoApproval,
  prepareShipmentHtsClassification,
  reopenProductHtsAutoApproval,
} from "@/services/hts";
import { getShipmentComplianceSummary } from "@/services/product-compliance";
import {
  createProduct,
  deleteProduct,
  listProducts,
  updateProduct,
} from "@/services/products";
import {
  approveProductReturnedGoods,
  downloadCommercialInvoice,
  getProductReturnedGoods,
  rejectProductReturnedGoods,
  revalidateProductReturnedGoods,
  setShipmentReturnedGoods,
  updateProductReturnedGoods,
} from "@/services/returned-goods";
import { listShipmentDocuments } from "@/services/documents";

function validationTone(
  status: HtsAssignedValidationStatus | "not_yet_validated",
): "success" | "info" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "appears_appropriate":
      return "success";
    case "plausible_review_required":
      return "info";
    case "potential_mismatch":
    case "invalid_not_found":
    case "outdated_code":
      return "danger";
    case "insufficient_information":
    case "manual_review_required":
      return "warning";
    case "not_yet_validated":
    default:
      return "neutral";
  }
}

interface ShipmentProductsPanelProps {
  shipment: ShipmentDetails;
  onTotalsChange?: (totals: ProductTotals) => void;
  /** After invoice import: run HTS candidate search for products missing HTS. */
  autoFindHts?: boolean;
  onAutoFindHtsConsumed?: () => void;
}

type LoadState = "loading" | "ready" | "error";

export function ShipmentProductsPanel({
  shipment,
  onTotalsChange,
  autoFindHts = false,
  onAutoFindHtsConsumed,
}: ShipmentProductsPanelProps) {
  const { pushToast } = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [totals, setTotals] = useState<ProductTotals>({
    productCount: shipment.productCount,
    totalQuantity: shipment.totalQuantity,
    totalDeclaredValue: shipment.totalDeclaredValue,
    currency: shipment.currency,
  });
  const [warningsByProduct, setWarningsByProduct] = useState<
    Record<string, ProductComplianceWarning[]>
  >({});
  const [validationsByProduct, setValidationsByProduct] = useState<
    Record<string, HtsAssignedValidationResult>
  >({});
  const [validationFilter, setValidationFilter] = useState<string>("all");
  const [bulkValidating, setBulkValidating] = useState(false);
  const [bulkValidationSummary, setBulkValidationSummary] =
    useState<HtsAssignedValidationBulkSummary | null>(null);
  const [autoApprovalsByProduct, setAutoApprovalsByProduct] = useState<
    Record<string, HtsAutoApprovalRecord>
  >({});
  const [autoApprovalDetailId, setAutoApprovalDetailId] = useState<string | null>(
    null,
  );
  const [returnedGoodsDetailId, setReturnedGoodsDetailId] = useState<
    string | null
  >(null);
  const [returnedGoodsRecord, setReturnedGoodsRecord] =
    useState<Chapter98ClassificationRecord | null>(null);
  const [shipmentDocuments, setShipmentDocuments] = useState<ShipmentDocument[]>(
    [],
  );
  const [containsReturnedGoods, setContainsReturnedGoods] = useState(
    Boolean(shipment.containsReturnedGoods),
  );
  const [evidenceDraft, setEvidenceDraft] = useState("");
  const [returnReasonDraft, setReturnReasonDraft] = useState("");
  const [bulkAutoApprovalSummary, setBulkAutoApprovalSummary] = useState<{
    autoApproved: number;
    needsReview: number;
    missingOriginalHts: number;
    validationErrors: number;
  } | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [htsStatusLoading, setHtsStatusLoading] = useState(false);
  const classificationPollRef = useRef<number | null>(null);
  const loadGenerationRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [bulkMatching, setBulkMatching] = useState(false);
  const autoFindStartedRef = useRef(false);

  const runBulkHtsMatch = useCallback(
    async (productIds?: string[]) => {
      setBulkMatching(true);
      try {
        const result = await bulkHtsRecommendations(shipment.id, {
          productIds,
          limitPerProduct: 8,
        });
        if (result.data.autoApprovalSummary) {
          setBulkAutoApprovalSummary(result.data.autoApprovalSummary);
        }
        try {
          const approvals = await listShipmentHtsAutoApprovals(shipment.id);
          const byProduct: Record<string, HtsAutoApprovalRecord> = {};
          for (const row of approvals) byProduct[row.productId] = row;
          setAutoApprovalsByProduct(byProduct);
        } catch {
          // Keep the previous approval map if the refresh fails.
        }
        const needsInfo = result.data.rows.filter(
          (row) => row.requiresAdditionalInformation,
        ).length;
        const missingStill = result.data.rows.filter(
          (row) => !row.topSuggestedHtsCode,
        ).length;
        const metalWarnedProductIds = new Set(
          Object.entries(warningsByProduct)
            .filter(([, warnings]) =>
              warnings.some(
                (warning) => warning.warningType === "metal_worksheet",
              ),
            )
            .map(([productId]) => productId),
        );
        const metalCount = (productIds ?? products.map((product) => product.id))
          .filter((id) => metalWarnedProductIds.has(id)).length;
        pushToast({
          tone: "success",
          title: "HTS candidates ready",
          description: `${result.data.rows.length} product(s) searched in the USITC edition. ${needsInfo} need more info${missingStill ? `; ${missingStill} had no strong hit` : ""}. Review the batch summary for auto-approval results.`,
        });
        if (metalCount > 0) {
          pushToast({
            tone: "warning",
            durationMs: 7000,
            title: "⚠ May Need Steel Worksheet",
            description: `${metalCount} product(s) in this bulk run have active metal-content warnings. Review material composition and worksheet needs per product — Section 232 is not applied automatically.`,
          });
        }
      } catch (err) {
        pushToast({
          tone: "error",
          title: "Bulk matching failed",
          description:
            err instanceof ApiError
              ? err.message
              : "Unable to match products",
        });
      } finally {
        setBulkMatching(false);
      }
    },
    [products, pushToast, shipment.id, warningsByProduct],
  );
  const [formMode, setFormMode] = useState<"create" | "edit">("create");
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);

  function approvalIsProcessing(rows: HtsAutoApprovalRecord[]) {
    return rows.some(
      (row) =>
        row.validationStatus === "pending_hts_validation" ||
        row.validationStatus === "checking_hts",
    );
  }

  function validationLabel(status: string) {
    if (status === "missing_original_hts") return "Needs Review";
    if (status === "needs_review") return "Needs Review";
    return htsAutoApprovalStatusLabel(status);
  }

  function approvalTone(
    status: string,
  ): "success" | "info" | "warning" | "danger" | "neutral" {
    if (status === "auto_approved" || status === "manual_preserved") {
      return "success";
    }
    if (
      status === "validation_error" ||
      status === "hts_check_failed" ||
      status === "invalid_hts"
    ) {
      return "danger";
    }
    if (status === "obsolete_hts") return "warning";
    if (
      status === "pending_hts_validation" ||
      status === "checking_hts"
    ) {
      return "info";
    }
    return "warning";
  }

  const applyApprovals = useCallback((approvals: HtsAutoApprovalRecord[]) => {
    const byProduct: Record<string, HtsAutoApprovalRecord> = {};
    for (const row of approvals) byProduct[row.productId] = row;
    setAutoApprovalsByProduct(byProduct);
    if (classificationPollRef.current != null) {
      window.clearInterval(classificationPollRef.current);
      classificationPollRef.current = null;
    }
    if (!approvalIsProcessing(approvals)) return;
    classificationPollRef.current = window.setInterval(() => {
      void listShipmentHtsAutoApprovals(shipment.id)
        .then((next) => {
          const mapped: Record<string, HtsAutoApprovalRecord> = {};
          for (const row of next) mapped[row.productId] = row;
          setAutoApprovalsByProduct(mapped);
          if (
            !approvalIsProcessing(next) &&
            classificationPollRef.current != null
          ) {
            window.clearInterval(classificationPollRef.current);
            classificationPollRef.current = null;
          }
        })
        .catch(() => undefined);
    }, 1200);
  }, [shipment.id]);

  const loadSecondaryHtsState = useCallback(
    async (generation: number) => {
      setHtsStatusLoading(true);
      try {
        const [complianceResult, validationResult, approvalResult] =
          await Promise.allSettled([
            getShipmentComplianceSummary(shipment.id),
            listShipmentAssignedHtsValidations(shipment.id),
            listShipmentHtsAutoApprovals(shipment.id),
          ]);
        if (generation !== loadGenerationRef.current) return;

        if (complianceResult.status === "fulfilled") {
          const grouped: Record<string, ProductComplianceWarning[]> = {};
          for (const warning of complianceResult.value.warnings) {
            if (warning.outdated) continue;
            if (
              warning.status === "resolved" ||
              warning.status === "not_applicable"
            ) {
              continue;
            }
            const list = grouped[warning.productId] ?? [];
            list.push(warning);
            grouped[warning.productId] = list;
          }
          setWarningsByProduct(grouped);
        } else {
          setWarningsByProduct({});
        }

        if (validationResult.status === "fulfilled") {
          const byProduct: Record<string, HtsAssignedValidationResult> = {};
          for (const row of validationResult.value) {
            byProduct[row.productId] = row;
          }
          setValidationsByProduct(byProduct);
        } else {
          setValidationsByProduct({});
        }

        if (approvalResult.status === "fulfilled") {
          applyApprovals(approvalResult.value);
        } else {
          setAutoApprovalsByProduct({});
        }

        // Kick background classification / stale refresh without blocking UI.
        void prepareShipmentHtsClassification(shipment.id)
          .then((approvals) => {
            if (generation !== loadGenerationRef.current) return;
            applyApprovals(approvals);
          })
          .catch(() => undefined)
          .finally(() => {
            // One delayed refresh picks up background stale-rule updates.
            window.setTimeout(() => {
              if (generation !== loadGenerationRef.current) return;
              void listShipmentHtsAutoApprovals(shipment.id)
                .then((next) => {
                  if (generation !== loadGenerationRef.current) return;
                  applyApprovals(next);
                })
                .catch(() => undefined);
            }, 2500);
          });
      } finally {
        if (generation === loadGenerationRef.current) {
          setHtsStatusLoading(false);
        }
      }
    },
    [applyApprovals, shipment.id],
  );

  const loadProducts = useCallback(async () => {
    const generation = loadGenerationRef.current + 1;
    loadGenerationRef.current = generation;
    // Keep existing rows visible during search/refresh; only block first paint.
    setLoadState((current) => (current === "ready" ? "ready" : "loading"));
    setError(null);

    try {
      const response = await listProducts(shipment.id, search);
      if (generation !== loadGenerationRef.current) return;
      setProducts(response.data);
      setTotals(response.meta);
      onTotalsChange?.(response.meta);
      setLoadState("ready");
      void loadSecondaryHtsState(generation);
    } catch (err) {
      if (generation !== loadGenerationRef.current) return;
      const message =
        err instanceof ApiError ? err.message : "Unable to load products";
      setError(message);
      setLoadState("error");
    }
  }, [shipment.id, search, onTotalsChange, loadSecondaryHtsState]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadProducts();
    }, 250);
    return () => {
      window.clearTimeout(handle);
      if (classificationPollRef.current != null) {
        window.clearInterval(classificationPollRef.current);
        classificationPollRef.current = null;
      }
    };
  }, [loadProducts]);

  useEffect(() => {
    if (!autoFindHts) {
      autoFindStartedRef.current = false;
      return;
    }
    if (autoFindStartedRef.current || loadState !== "ready" || bulkMatching) {
      return;
    }
    autoFindStartedRef.current = true;
    const missingHtsIds = products
      .filter((product) => !product.htsCode?.trim())
      .map((product) => product.id);
    const targetIds =
      missingHtsIds.length > 0
        ? missingHtsIds
        : products.map((product) => product.id);
    if (targetIds.length === 0) {
      onAutoFindHtsConsumed?.();
      return;
    }
    void (async () => {
      await runBulkHtsMatch(targetIds);
      onAutoFindHtsConsumed?.();
    })();
  }, [
    autoFindHts,
    bulkMatching,
    loadState,
    onAutoFindHtsConsumed,
    products,
    runBulkHtsMatch,
  ]);

  async function handleSubmit(values: Record<string, unknown>) {
    setSubmitting(true);
    try {
      if (formMode === "create") {
        const response = await createProduct(shipment.id, values);
        setTotals(response.meta);
        onTotalsChange?.(response.meta);
        pushToast({
          tone: "success",
          title: "Product added",
          description: `${String(values.sku)} was saved successfully.`,
        });
      } else if (selectedProduct) {
        const response = await updateProduct(selectedProduct.id, values);
        setTotals(response.meta);
        onTotalsChange?.(response.meta);
        pushToast({
          tone: "success",
          title: "Product updated",
          description: `${response.data.sku} was updated successfully.`,
        });
      }

      setFormOpen(false);
      setSelectedProduct(null);
      await loadProducts();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to save product";
      pushToast({
        tone: "error",
        title: "Save failed",
        description: message,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleValidateAllHts() {
    setBulkValidating(true);
    try {
      const summary = await bulkValidateAssignedHts(shipment.id);
      setBulkValidationSummary(summary);
      try {
        const approvals = await listShipmentHtsAutoApprovals(shipment.id);
        const byProduct: Record<string, HtsAutoApprovalRecord> = {};
        for (const row of approvals) byProduct[row.productId] = row;
        setAutoApprovalsByProduct(byProduct);
      } catch {
        // Validation results remain visible if approval refresh fails.
      }
      const byProduct: Record<string, HtsAssignedValidationResult> = {};
      for (const row of summary.results) {
        byProduct[row.productId] = row;
      }
      setValidationsByProduct(byProduct);
      pushToast({
        tone: "success",
        title: "HTS validation complete",
        description: `${summary.productsWithHtsCodes} code(s) checked — ${summary.potentialMismatches} potential mismatch(es), ${summary.invalidOrOutdated} invalid/outdated. Existing codes were not changed.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Bulk validation failed",
        description:
          err instanceof ApiError ? err.message : "Unable to validate HTS codes",
      });
    } finally {
      setBulkValidating(false);
    }
  }

  const filteredProducts = useMemo(() => {
    if (validationFilter === "all") return products;
    return products.filter((product) => {
      const validation = validationsByProduct[product.id];
      if (validationFilter === "not_yet_validated") {
        return Boolean(product.htsCode?.trim()) && !validation;
      }
      return validation?.status === validationFilter;
    });
  }, [products, validationFilter, validationsByProduct]);

  async function handleDelete() {
    if (!deleteTarget) {
      return;
    }

    try {
      const response = await deleteProduct(deleteTarget.id);
      setTotals(response.meta);
      onTotalsChange?.(response.meta);
      pushToast({
        tone: "success",
        title: "Product deleted",
        description: `${deleteTarget.sku} was removed from this shipment.`,
      });
      setDeleteTarget(null);
      await loadProducts();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Unable to delete product";
      pushToast({
        tone: "error",
        title: "Delete failed",
        description: message,
      });
    }
  }

  const showReturnedGoodsColumns =
    containsReturnedGoods || products.some((product) => product.isReturnedGoods);
  const columns = useMemo<DataTableColumn<Product>[]>(
    () => [
      {
        id: "product",
        header: "Product",
        className: "min-w-[10rem] max-w-[16rem]",
        cell: (row) => {
          const title = row.productName?.trim() || row.description;
          const showDescription =
            Boolean(row.productName?.trim()) &&
            row.description.trim().toLowerCase() !==
              row.productName!.trim().toLowerCase();
          return (
            <div className="space-y-0.5">
              <p className="font-medium leading-snug text-foreground">{title}</p>
              <p className="font-mono text-[11px] tracking-wide text-muted-foreground">
                {row.sku}
                {row.skuGenerated ? " · generated key" : ""}
              </p>
              {showDescription ? (
                <p className="line-clamp-2 text-[11px] text-muted-foreground">
                  {row.description}
                </p>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "origin",
        header: "Origin",
        className: "w-[4.5rem]",
        cell: (row) => (
          <span className="text-xs font-medium uppercase tracking-wide">
            {row.countryOfOrigin}
          </span>
        ),
      },
      {
        id: "hts",
        header: "HTS",
        className: "min-w-[9rem]",
        cell: (row) => {
          const documentHts = row.documentHtsCode || row.sourceTariffCode;
          return (
            <div className="space-y-0.5 font-mono text-xs">
              <p>
                <span className="font-sans text-[10px] uppercase tracking-wide text-muted-foreground">
                  Approved{" "}
                </span>
                {row.htsCode || "—"}
              </p>
              <p className="text-muted-foreground">
                <span className="font-sans text-[10px] uppercase tracking-wide">
                  Doc{" "}
                </span>
                {documentHts || "—"}
              </p>
              {row.sourceRowNumber != null ? (
                <p className="font-sans text-[10px] text-muted-foreground">
                  {row.sourceWorksheetName ?? "Sheet"} {row.sourceRowNumber}
                </p>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "returnedGoods",
        header: "Returned",
        className: "w-[5.5rem]",
        cell: (row) => (
          <button
            type="button"
            className="text-left"
            onClick={() =>
              void updateProductReturnedGoods(row.id, {
                isReturnedGoods: !row.isReturnedGoods,
              }).then(() => loadProducts())
            }
          >
            {row.isReturnedGoods ? (
              <StatusBadge tone="info">Returned</StatusBadge>
            ) : (
              <span
                className="text-muted-foreground"
                title="Mark returned"
                aria-label={`Mark ${row.sku} as returned`}
              >
                —
              </span>
            )}
          </button>
        ),
      },
      {
        id: "chapter98",
        header: "Ch. 98",
        className: "min-w-[7rem]",
        cell: (row) => {
          if (!row.isReturnedGoods) {
            return <span className="text-muted-foreground">—</span>;
          }
          return (
            <div className="space-y-1">
              <StatusBadge
                tone={
                  row.chapter98EligibilityStatus === "eligible_approved"
                    ? "success"
                    : row.chapter98EligibilityStatus === "not_eligible"
                      ? "danger"
                      : "warning"
                }
              >
                {chapter98EligibilityLabel(row.chapter98EligibilityStatus)}
              </StatusBadge>
              <button
                type="button"
                className="block text-[11px] text-muted-foreground underline-offset-2 hover:underline"
                onClick={() => {
                  const next = returnedGoodsDetailId === row.id ? null : row.id;
                  setReturnedGoodsDetailId(next);
                  setReturnedGoodsRecord(null);
                  setReturnReasonDraft(row.returnReason ?? "");
                  setEvidenceDraft("");
                  if (next) {
                    void getProductReturnedGoods(row.id)
                      .then((result) => setReturnedGoodsRecord(result.data))
                      .catch(() => undefined);
                    void listShipmentDocuments(shipment.id)
                      .then((result) => setShipmentDocuments(result.data))
                      .catch(() => undefined);
                  }
                }}
              >
                Dual HTS
              </button>
            </div>
          );
        },
      },
      {
        id: "htsValidation",
        header: "Status",
        className: "min-w-[8rem]",
        cell: (row) => {
          const approval = autoApprovalsByProduct[row.id];
          const validation = validationsByProduct[row.id];
          if (approval?.validationStatus === "auto_approved") {
            return (
              <div className="space-y-1">
                <StatusBadge tone="success" title={approval.explanation}>
                  Auto-Approved
                </StatusBadge>
                <button
                  type="button"
                  className="block text-[11px] text-muted-foreground underline-offset-2 hover:underline"
                  onClick={() =>
                    setAutoApprovalDetailId((current) =>
                      current === row.id ? null : row.id,
                    )
                  }
                >
                  Details
                </button>
                {autoApprovalDetailId === row.id ? (
                  <div className="max-w-[240px] rounded-md border border-emerald-100 bg-emerald-50/60 p-2 text-[11px] text-foreground">
                    <p>{approval.explanation}</p>
                    <p>Original Document HTS: {approval.originalHtsCode ?? "—"}</p>
                    {approval.approvalMethod ===
                    "automatic_hierarchical_child_match" ? (
                      <>
                        <p>
                          Parent Recommendation:{" "}
                          {approval.recommendedHtsCode ?? "—"}
                        </p>
                        <p>
                          Matching Child Recommendation:{" "}
                          {approval.alternativeHtsCode ?? "—"}
                        </p>
                        <p>
                          Hierarchical relationship:{" "}
                          {approval.evidence.find((item) =>
                            item.startsWith("hierarchy:"),
                          ) ?? "Verified official parent-child relationship"}
                        </p>
                      </>
                    ) : (
                      <p>
                        Top recommendation: {approval.recommendedHtsCode ?? "—"}
                      </p>
                    )}
                    {approval.confidence != null ? (
                      <p>Confidence: {approval.confidence}%</p>
                    ) : null}
                    <p>Official edition: {approval.editionLabel ?? "—"}</p>
                    <p>
                      Approval method:{" "}
                      {htsAutoApprovalMethodLabel(approval.approvalMethod)}
                    </p>
                    <p>
                      Approval date:{" "}
                      {approval.approvedAt
                        ? new Date(approval.approvedAt).toLocaleString()
                        : "—"}
                    </p>
                    <p>Validation details: {approval.evidence.join("; ") || "—"}</p>
                    <div className="mt-1 flex gap-2">
                      <button
                        type="button"
                        className="underline"
                        onClick={() => {
                          void reopenProductHtsAutoApproval(row.id).then(() =>
                            loadProducts(),
                          );
                        }}
                      >
                        Reopen
                      </button>
                      <button
                        type="button"
                        className="underline"
                        onClick={() => {
                          void overrideProductHtsAutoApproval(row.id).then(() =>
                            loadProducts(),
                          );
                        }}
                      >
                        Override
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          }
          if (approval) {
            const showExplanation =
              approval.validationStatus === "hts_check_failed" ||
              approval.validationStatus === "obsolete_hts" ||
              approval.validationStatus === "invalid_hts" ||
              approval.validationStatus === "validation_error" ||
              approval.evidence.includes("recommendation_generation_failed") ||
              approval.evidence.includes("RECOMMENDATION_FAILED") ||
              approval.evidence.includes("HTS_CODE_OBSOLETE") ||
              approval.evidence.includes("HTS_CODE_NOT_FOUND");
            const detailTitle = [
              approval.explanation,
              approval.originalHtsCode
                ? `Original: ${approval.originalHtsCode}`
                : null,
              approval.recommendedHtsCode
                ? `Top: ${approval.recommendedHtsCode}`
                : null,
              approval.confidence != null
                ? `Confidence: ${approval.confidence}%`
                : null,
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div className="space-y-1">
                <StatusBadge
                  tone={approvalTone(approval.validationStatus)}
                  title={detailTitle}
                >
                  {validationLabel(approval.validationStatus)}
                </StatusBadge>
                {showExplanation ? (
                  <p className="max-w-[200px] text-[11px] leading-snug text-muted-foreground">
                    {approval.explanation}
                  </p>
                ) : null}
              </div>
            );
          }
          if (!validation) {
            return (
              <StatusBadge
                tone="warning"
                title="This product still needs HTS validation."
              >
                Pending HTS Validation
              </StatusBadge>
            );
          }
          const status = validation.status;
          return (
            <StatusBadge
              tone={validationTone(status)}
              title={validation.explanation}
            >
              {htsAssignedValidationStatusLabel(status)}
            </StatusBadge>
          );
        },
      },
      {
        id: "compliance",
        header: "Flags",
        className: "min-w-[4.5rem]",
        cell: (row) => {
          const warnings = warningsByProduct[row.id] ?? [];
          if (warnings.length === 0) {
            return <span className="text-muted-foreground">—</span>;
          }
          return (
            <div className="flex max-w-[140px] flex-wrap gap-1">
              {warnings.map((warning) => {
                const materials = Array.isArray(warning.details?.detectedMaterials)
                  ? (warning.details.detectedMaterials as string[]).join(", ")
                  : warning.category;
                const tooltip = [
                  warning.title,
                  materials ? `Material: ${materials}` : null,
                  `Evidence: ${warning.evidenceType}`,
                  warning.metalStatus
                    ? `Metal status: ${warning.metalStatus}`
                    : null,
                  warning.explanation,
                  warning.missingInformation.length > 0
                    ? `Missing: ${warning.missingInformation.join("; ")}`
                    : null,
                ]
                  .filter(Boolean)
                  .join("\n");
                const shortLabel =
                  warning.warningType === "metal_worksheet"
                    ? "Steel"
                    : warning.warningType === "usmca_origin"
                      ? "USMCA"
                      : warning.warningType === "fda_review"
                        ? "FDA"
                        : warning.title;
                return (
                  <StatusBadge
                    key={warning.id}
                    tone={
                      warning.warningType === "fda_review"
                        ? "warning"
                        : warning.warningType === "usmca_origin"
                          ? "info"
                          : "danger"
                    }
                    title={tooltip}
                  >
                    {shortLabel}
                  </StatusBadge>
                );
              })}
            </div>
          );
        },
      },
      {
        id: "value",
        header: "Qty / Value",
        className: "min-w-[7rem] whitespace-nowrap",
        cell: (row) => (
          <div className="space-y-0.5 text-xs">
            <p>
              {row.quantity} {row.unitOfMeasure}
            </p>
            <p className="font-medium">
              {formatMinorAsCurrency(row.lineTotal, row.currency)}
            </p>
          </div>
        ),
      },
      {
        id: "actions",
        header: "Actions",
        className: "w-[1%] whitespace-nowrap",
        cell: (row) => (
          <div className="flex flex-col items-start gap-0.5">
            <Link
              to={`/shipments/${shipment.id}/products/${row.id}/hts-matches`}
              className="inline-flex h-6 items-center rounded-lg px-1.5 text-[0.7rem] font-medium text-foreground hover:bg-muted"
            >
              Find HTS
            </Link>
            <Link
              to={`/shipments/${shipment.id}/products/${row.id}/hts-review`}
              className="inline-flex h-6 items-center rounded-lg px-1.5 text-[0.7rem] font-medium text-foreground hover:bg-muted"
            >
              Review
            </Link>
            <div className="flex items-center">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Edit ${row.sku}`}
                onClick={() => {
                  setFormMode("edit");
                  setSelectedProduct(row);
                  setFormOpen(true);
                }}
              >
                <Pencil className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${row.sku}`}
                onClick={() => setDeleteTarget(row)}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
        ),
      },
    ].filter(
      (column) =>
        showReturnedGoodsColumns ||
        (column.id !== "returnedGoods" && column.id !== "chapter98"),
    ),
    [shipment.id, validationsByProduct, warningsByProduct, autoApprovalsByProduct, autoApprovalDetailId, returnedGoodsDetailId, returnedGoodsRecord, shipmentDocuments, evidenceDraft, returnReasonDraft, loadProducts, showReturnedGoodsColumns],
  );

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-3">
        <SummaryCard
          title="Total Products"
          value={totals.productCount}
          description="Line items on this shipment"
          icon={Package}
        />
        <SummaryCard
          title="Total Quantity"
          value={totals.totalQuantity}
          description="Sum of product quantities"
        />
        <SummaryCard
          title="Declared Product Total"
          value={formatMinorAsCurrency(
            totals.totalDeclaredValue,
            totals.currency,
          )}
          description={`Sum of line totals in ${totals.currency}`}
        />
      </section>

      <DetailSection
        title="Products"
        description="Includes lines imported from commercial invoices and products added manually. Use Find HTS Matches to search the official USITC edition. An original HTS that uniquely matches the top recommendation can be auto-approved after mandatory checks."
      >
        <div className="mt-4 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <SearchInput
              placeholder="Search products"
              aria-label="Search products"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={bulkMatching || products.length === 0}
                onClick={() => void runBulkHtsMatch()}
              >
                {bulkMatching
                  ? "Matching..."
                  : "Find HTS Matches for All Products"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={bulkValidating || products.length === 0}
                onClick={() => void handleValidateAllHts()}
              >
                {bulkValidating ? "Validating..." : "Validate All HTS Codes"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void setShipmentReturnedGoods(
                    shipment.id,
                    !containsReturnedGoods,
                  ).then(() => {
                    setContainsReturnedGoods((current) => !current);
                    return loadProducts();
                  })
                }
              >
                {containsReturnedGoods
                  ? "Returned Goods: On"
                  : "Returned Goods: Off"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void downloadCommercialInvoice(shipment.id, "xlsx").then(
                    (result) => {
                      if (result.unresolvedReturnedGoods > 0) {
                        pushToast({
                          tone: "warning",
                          title: "Unresolved Chapter 98 classifications",
                          description:
                            "This export still has returned-goods lines that need review before customs submission.",
                        });
                      }
                    },
                  )
                }
              >
                Export Invoice Excel
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void downloadCommercialInvoice(shipment.id, "pdf").then(
                    (result) => {
                      if (result.unresolvedReturnedGoods > 0) {
                        pushToast({
                          tone: "warning",
                          title: "Unresolved Chapter 98 classifications",
                          description:
                            "This export still has returned-goods lines that need review before customs submission.",
                        });
                      }
                    },
                  )
                }
              >
                Export Invoice PDF
              </Button>
              <Button
                onClick={() => {
                  setFormMode("create");
                  setSelectedProduct(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="size-4" />
                Add product
              </Button>
            </div>
          </div>

          {bulkAutoApprovalSummary ? (
            <div className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs sm:grid-cols-4">
              <div>
                <p className="text-muted-foreground">Auto-Approved</p>
                <p className="font-medium">{bulkAutoApprovalSummary.autoApproved}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Needs Review</p>
                <p className="font-medium">{bulkAutoApprovalSummary.needsReview}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Missing Original HTS</p>
                <p className="font-medium">
                  {bulkAutoApprovalSummary.missingOriginalHts}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Validation Errors</p>
                <p className="font-medium">
                  {bulkAutoApprovalSummary.validationErrors}
                </p>
              </div>
            </div>
          ) : null}

          {bulkValidationSummary ? (
            <div className="grid gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs sm:grid-cols-4 lg:grid-cols-8">
              <div>
                <p className="text-muted-foreground">Total Products</p>
                <p className="font-medium">{bulkValidationSummary.totalProducts}</p>
              </div>
              <div>
                <p className="text-muted-foreground">With HTS Codes</p>
                <p className="font-medium">
                  {bulkValidationSummary.productsWithHtsCodes}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Appears Appropriate</p>
                <p className="font-medium">
                  {bulkValidationSummary.appearsAppropriate}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Plausible</p>
                <p className="font-medium">
                  {bulkValidationSummary.plausibleReviewRequired}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Mismatches</p>
                <p className="font-medium">
                  {bulkValidationSummary.potentialMismatches}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Invalid/Outdated</p>
                <p className="font-medium">
                  {bulkValidationSummary.invalidOrOutdated}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Needs Info</p>
                <p className="font-medium">
                  {bulkValidationSummary.needsMoreInformation}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Not Yet Validated</p>
                <p className="font-medium">
                  {bulkValidationSummary.notYetValidated}
                </p>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="text-muted-foreground" htmlFor="hts-val-filter">
              Filter by HTS Validation
            </label>
            <select
              id="hts-val-filter"
              className="h-8 rounded-lg border border-border bg-background px-2 text-sm"
              value={validationFilter}
              onChange={(event) => setValidationFilter(event.target.value)}
            >
              <option value="all">All</option>
              <option value="appears_appropriate">
                HTS Code Appears Appropriate
              </option>
              <option value="plausible_review_required">Plausible — Review</option>
              <option value="potential_mismatch">Potential HTS Mismatch</option>
              <option value="invalid_not_found">Invalid Code</option>
              <option value="outdated_code">Outdated Code</option>
              <option value="insufficient_information">
                Needs More Information
              </option>
              <option value="manual_review_required">Manual Review Required</option>
              <option value="not_yet_validated">Not Yet Validated</option>
            </select>
          </div>

          {loadState === "loading" ? (
            <div className="rounded-xl border border-border bg-muted/20 px-6 py-14">
              <LoadingIndicator label="Loading products" />
            </div>
          ) : null}

          {loadState === "ready" && htsStatusLoading ? (
            <p className="text-xs text-muted-foreground">
              Updating HTS statuses…
            </p>
          ) : null}

          {loadState === "error" ? (
            <EmptyState
              icon={Package}
              title="Unable to load products"
              description={error ?? "Something went wrong while loading products."}
              action={
                <Button type="button" onClick={() => void loadProducts()}>
                  Retry
                </Button>
              }
              className="border-0 bg-muted/30 py-12 shadow-none"
            />
          ) : null}

          {loadState === "ready" ? (
            <DataTable
              columns={columns}
              rows={filteredProducts}
              getRowId={(row) => row.id}
              emptyIcon={Package}
              emptyTitle={
                validationFilter === "all"
                  ? "No products yet"
                  : "No products match this validation filter"
              }
              emptyDescription={
                validationFilter === "all"
                  ? "Add the first product line to calculate declared product totals for this shipment."
                  : "Try another HTS validation status or clear the filter."
              }
              emptyAction={
                <Button
                  onClick={() => {
                    setFormMode("create");
                    setSelectedProduct(null);
                    setFormOpen(true);
                  }}
                >
                  <Plus className="size-4" />
                  Add product
                </Button>
              }
            />
          ) : null}

          {loadState === "ready" && returnedGoodsDetailId
            ? (() => {
                const row = products.find(
                  (item) => item.id === returnedGoodsDetailId,
                );
                if (!row) {
                  return null;
                }
                return (
                  <div className="space-y-3 rounded-lg border border-border bg-muted/20 p-4 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">Dual HTS — {row.sku}</p>
                        <p className="text-xs text-muted-foreground">
                          Regular classification and Chapter 98 treatment stay
                          independent.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline"
                        onClick={() => setReturnedGoodsDetailId(null)}
                      >
                        Close
                      </button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <p>
                        Regular HTS:{" "}
                        {row.htsCode || row.documentHtsCode || "—"}
                      </p>
                      <p>
                        Chapter 98 HTS: {row.chapter98HtsCode || "Pending"}
                      </p>
                      <p>
                        Document Chapter 98:{" "}
                        {row.documentChapter98HtsCode || "—"}
                      </p>
                      <p>
                        Code status:{" "}
                        {chapter98ValidationLabel(row.chapter98ValidationStatus)}
                      </p>
                      <p>Edition: {row.chapter98HtsEdition || "—"}</p>
                      <p>
                        Eligibility:{" "}
                        {chapter98EligibilityLabel(
                          row.chapter98EligibilityStatus,
                        )}
                      </p>
                    </div>
                    {returnedGoodsRecord?.productId === row.id ? (
                      <div className="space-y-1 text-xs">
                        <p>
                          Official description:{" "}
                          {returnedGoodsRecord.officialDescription || "—"}
                        </p>
                        <p>
                          Mapping: {returnedGoodsRecord.mappingEvidence || "—"}
                        </p>
                        {returnedGoodsRecord.unresolvedRequirements.length >
                        0 ? (
                          <ul className="list-disc pl-4">
                            {returnedGoodsRecord.unresolvedRequirements.map(
                              (item) => (
                                <li key={item}>{item}</li>
                              ),
                            )}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        className="rounded border border-border px-2 py-1 text-sm"
                        placeholder="Return reason"
                        value={returnReasonDraft}
                        onChange={(event) =>
                          setReturnReasonDraft(event.target.value)
                        }
                      />
                      <input
                        className="rounded border border-border px-2 py-1 text-sm"
                        placeholder="Evidence note or declaration"
                        value={evidenceDraft}
                        onChange={(event) =>
                          setEvidenceDraft(event.target.value)
                        }
                      />
                    </div>
                    {shipmentDocuments.length > 0 ? (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {shipmentDocuments.slice(0, 6).map((document) => (
                          <button
                            key={document.id}
                            type="button"
                            className="underline"
                            onClick={() =>
                              setEvidenceDraft(
                                `document:${document.id} ${document.originalFilename}`,
                              )
                            }
                          >
                            {document.originalFilename}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        No shipment documents linked yet.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void updateProductReturnedGoods(row.id, {
                            isReturnedGoods: true,
                            returnReason: returnReasonDraft || undefined,
                            evidence: evidenceDraft
                              ? [evidenceDraft]
                              : undefined,
                          }).then(() => loadProducts())
                        }
                      >
                        Save / Revalidate
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void revalidateProductReturnedGoods(row.id).then(() =>
                            loadProducts(),
                          )
                        }
                      >
                        Revalidate
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() =>
                          void approveProductReturnedGoods(row.id).then(() =>
                            loadProducts(),
                          )
                        }
                      >
                        Approve
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void rejectProductReturnedGoods(
                            row.id,
                            "Rejected from product review",
                          ).then(() => loadProducts())
                        }
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                );
              })()
            : null}
        </div>
      </DetailSection>

      <ProductFormDialog
        open={formOpen}
        mode={formMode}
        product={selectedProduct}
        currency={shipment.currency}
        submitting={submitting}
        onOpenChange={setFormOpen}
        onSubmit={handleSubmit}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        title="Delete product?"
        description={`Remove ${deleteTarget?.sku ?? "this product"} from the shipment. This cannot be undone.`}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          void handleDelete();
        }}
      />
    </div>
  );
}
