import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import {
  dutyCalculationStatusLabel,
  formatMinorAsCurrency,
  type DutyEstimate,
  type DutyShipmentSummary,
  type Product,
  type ShipmentDetails,
} from "@clearentry/shared";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/services/api";
import {
  createProductDutyEstimate,
  getShipmentDutySummary,
  reviewDutyEstimate,
} from "@/services/duties";
import { listProducts } from "@/services/products";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";

function statusTone(
  status: DutyEstimate["calculationStatus"],
): "success" | "warning" | "danger" | "info" | "neutral" {
  switch (status) {
    case "approved_estimate":
    case "reviewed":
      return "success";
    case "ready_for_review":
    case "partial_estimate":
      return "info";
    case "requires_additional_duty_review":
    case "requires_additional_information":
    case "stale":
      return "warning";
    default:
      return "neutral";
  }
}

export function DutyEstimationPanel({
  shipment,
}: {
  shipment: ShipmentDetails;
}) {
  const { pushToast } = useToast();
  const [summary, setSummary] = useState<DutyShipmentSummary | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedProductId, setSelectedProductId] = useState<string>("");
  const [customsValue, setCustomsValue] = useState("10000");
  const [originCountry, setOriginCountry] = useState("");
  const [entryDate, setEntryDate] = useState("");
  const [reviewNotes, setReviewNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dutySummary, productResponse] = await Promise.all([
        getShipmentDutySummary(shipment.id),
        listProducts(shipment.id),
      ]);
      setSummary(dutySummary);
      setProducts(productResponse.data);
      const first = productResponse.data[0];
      if (first) {
        setSelectedProductId((current) => current || first.id);
        setOriginCountry((current) => current || first.countryOfOrigin);
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to load duty summary",
        description:
          err instanceof ApiError ? err.message : "Duty summary failed",
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast, shipment.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const product = products.find((item) => item.id === selectedProductId);
    if (product) {
      setOriginCountry(product.countryOfOrigin);
    }
  }, [products, selectedProductId]);

  async function handleCalculate() {
    if (!selectedProductId) return;
    setBusy(true);
    try {
      await createProductDutyEstimate(selectedProductId, {
        originCountry,
        customsValueMajor: Number(customsValue),
        currency: shipment.currency,
        entryDate: entryDate || null,
      });
      pushToast({
        tone: "success",
        title: "Duty estimate calculated",
        description:
          "Base duty may be partial. Additional measures still require review.",
      });
      await load();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Calculation failed",
        description:
          err instanceof ApiError ? err.message : "Unable to calculate duty",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(
    estimate: DutyEstimate,
    status: "reviewed" | "approved_estimate",
  ) {
    setBusy(true);
    try {
      await reviewDutyEstimate(estimate.id, {
        calculationStatus: status,
        reviewNotes: reviewNotes || null,
      });
      pushToast({
        tone: "success",
        title: status === "approved_estimate" ? "Estimate approved" : "Review saved",
      });
      await load();
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Review failed",
        description:
          err instanceof ApiError ? err.message : "Unable to save review",
      });
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <LoadingIndicator label="Loading duty estimation" />;
  }

  return (
    <div className="space-y-6">
      <DetailSection
        title="Duty Estimation"
        description="Calculate supported General-rate base duties from the active USITC edition. Additional tariffs are flagged for review and never invented."
      >
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-border px-3 py-3">
            <p className="text-xs text-muted-foreground uppercase">
              Total Customs Value
            </p>
            <p className="mt-1 text-lg font-semibold">
              {summary
                ? formatMinorAsCurrency(
                    Math.round(summary.totalCustomsValue * 100),
                    summary.currency,
                  )
                : "—"}
            </p>
          </div>
          <div className="rounded-lg border border-border px-3 py-3">
            <p className="text-xs text-muted-foreground uppercase">
              Estimated Base Duty
            </p>
            <p className="mt-1 text-lg font-semibold">
              {summary?.estimatedBaseDuty != null
                ? formatMinorAsCurrency(
                    Math.round(summary.estimatedBaseDuty * 100),
                    summary.currency,
                  )
                : "—"}
            </p>
          </div>
          <div className="rounded-lg border border-border px-3 py-3">
            <p className="text-xs text-muted-foreground uppercase">
              Verified Additional Duties
            </p>
            <p className="mt-1 text-lg font-semibold">
              {summary?.verifiedAdditionalDuties == null
                ? "None verified"
                : formatMinorAsCurrency(
                    Math.round(summary.verifiedAdditionalDuties * 100),
                    summary.currency,
                  )}
            </p>
          </div>
          <div className="rounded-lg border border-border px-3 py-3">
            <p className="text-xs text-muted-foreground uppercase">
              Items Requiring Review
            </p>
            <p className="mt-1 text-lg font-semibold">
              {summary?.itemsRequiringDutyReview ?? 0}
            </p>
          </div>
        </div>
        <p className="mt-3 text-sm font-medium text-foreground">
          {summary?.estimateLabel ?? "Partial Estimate"}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Completeness: {summary?.calculationCompleteness ?? "unavailable"} ·
          Unresolved additional measures:{" "}
          {summary?.unresolvedAdditionalMeasures ?? 0} · Potential AD/CVD
          exposure products: {summary?.potentialAdcvdExposure ?? 0}.{" "}
          {summary?.disclaimer}
        </p>
      </DetailSection>

      <DetailSection
        title="Calculate product duty"
        description="Confirm customs value independently. Do not assume the commercial invoice total is always correct."
      >
        <div className="mt-4 grid gap-3 lg:grid-cols-4">
          <label className="space-y-1 text-sm lg:col-span-2">
            <span className="font-medium">Product</span>
            <select
              className="flex h-8 w-full rounded-lg border border-border bg-background px-2.5 text-sm"
              value={selectedProductId}
              onChange={(event) => setSelectedProductId(event.target.value)}
            >
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.sku} · {product.htsCode || "No HTS"} ·{" "}
                  {product.countryOfOrigin}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Customs value ({shipment.currency})</span>
            <Input
              value={customsValue}
              onChange={(event) => setCustomsValue(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Country of origin</span>
            <Input
              value={originCountry}
              onChange={(event) => setOriginCountry(event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="font-medium">Entry date</span>
            <Input
              type="date"
              value={entryDate}
              onChange={(event) => setEntryDate(event.target.value)}
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" onClick={() => void handleCalculate()} disabled={busy}>
            {busy ? "Working..." : "Calculate Base Duty"}
          </Button>
          {selectedProductId ? (
            <Link
              to={`/shipments/${shipment.id}/products/${selectedProductId}/hts-review`}
              className="inline-flex h-8 items-center rounded-lg border border-border px-2.5 text-sm font-medium hover:bg-muted"
            >
              Review HTS Classification
            </Link>
          ) : null}
        </div>
      </DetailSection>

      <DetailSection title="Product duty table">
        {!summary || summary.estimates.length === 0 ? (
          <EmptyState
            title="No duty estimates yet"
            description="Select a product with a confirmed HTS code and calculate a base-duty estimate."
          />
        ) : (
          <div className="mt-4 space-y-4">
            <DataTable
              getRowId={(row) => row.id}
              rows={summary.estimates}
              columns={[
                {
                  id: "product",
                  header: "Product",
                  cell: (row) => {
                    const product = products.find(
                      (item) => item.id === row.productId,
                    );
                    return product?.sku ?? row.productId;
                  },
                },
                {
                  id: "hts",
                  header: "HTS Code",
                  cell: (row) => row.htsCode,
                },
                {
                  id: "origin",
                  header: "Country of Origin",
                  cell: (row) => row.originCountry,
                },
                {
                  id: "value",
                  header: "Customs Value",
                  cell: (row) =>
                    formatMinorAsCurrency(
                      Math.round(row.customsValue * 100),
                      row.currency,
                    ),
                },
                {
                  id: "rate",
                  header: "General Rate",
                  cell: (row) => row.generalRateRaw || "—",
                },
                {
                  id: "base",
                  header: "Estimated Base Duty",
                  cell: (row) =>
                    row.baseDutyAmount == null
                      ? "Manual Duty Review Required"
                      : formatMinorAsCurrency(
                          Math.round(row.baseDutyAmount * 100),
                          row.currency,
                        ),
                },
                {
                  id: "additional",
                  header: "Additional Duty Status",
                  cell: (row) => row.additionalDutyStatus,
                },
                {
                  id: "status",
                  header: "Review Status",
                  cell: (row) => (
                    <StatusBadge
                      tone={statusTone(row.calculationStatus)}
                      label={dutyCalculationStatusLabel(row.calculationStatus)}
                    />
                  ),
                },
                {
                  id: "actions",
                  header: "Actions",
                  cell: (row) => (
                    <div className="flex flex-wrap gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy || row.isStale}
                        onClick={() => void handleReview(row, "reviewed")}
                      >
                        Save Review
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy || row.isStale}
                        onClick={() =>
                          void handleReview(row, "approved_estimate")
                        }
                      >
                        Approve
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
            <label className="block space-y-1 text-sm">
              <span className="font-medium">Review notes</span>
              <Input
                value={reviewNotes}
                onChange={(event) => setReviewNotes(event.target.value)}
                placeholder="Optional notes for review/approval"
              />
            </label>
            {summary.estimates[0] ? (
              <div className="rounded-lg border border-border bg-muted/40 px-3 py-3 text-sm">
                <p className="font-medium">Latest estimate detail</p>
                <p className="mt-1 text-muted-foreground">
                  Edition: {summary.estimates[0].htsEditionLabel || "—"} · Rate
                  type: {summary.estimates[0].rateType} · Formula:{" "}
                  {summary.estimates[0].formula || "n/a"}
                </p>
                <ul className="mt-2 list-disc pl-5 text-muted-foreground">
                  {summary.estimates[0].calculationNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        )}
      </DetailSection>
    </div>
  );
}
