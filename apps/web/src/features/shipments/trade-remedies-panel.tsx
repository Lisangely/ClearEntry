import { useCallback, useEffect, useState } from "react";
import {
  applicabilityStatusLabel,
  adcvdScopeReviewStatusLabel,
  tariffMeasureTypeLabel,
  type TradeRemediesShipmentSummary,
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
  getProductAdditionalTariffs,
  getProductAdcvdReview,
  getShipmentTradeRemediesSummary,
  reviewProductAdditionalTariff,
  reviewProductAdcvd,
} from "@/services/trade-remedies";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";
import type { ShipmentDetails } from "@clearentry/shared";

function toneForApplicability(
  status: string,
): "success" | "warning" | "danger" | "info" | "neutral" {
  if (status.includes("verified") && status.includes("applicable")) {
    return status.startsWith("not") ? "neutral" : "success";
  }
  if (status.includes("potential")) return "info";
  if (status.includes("requires") || status.includes("missing")) return "warning";
  return "neutral";
}

export function TradeRemediesPanel({
  shipment,
}: {
  shipment: ShipmentDetails;
}) {
  const { pushToast } = useToast();
  const [summary, setSummary] = useState<TradeRemediesShipmentSummary | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [tariffDetail, setTariffDetail] = useState<Awaited<
    ReturnType<typeof getProductAdditionalTariffs>
  > | null>(null);
  const [adcvdDetail, setAdcvdDetail] = useState<Awaited<
    ReturnType<typeof getProductAdcvdReview>
  > | null>(null);
  const [evidence, setEvidence] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getShipmentTradeRemediesSummary(shipment.id);
      setSummary(data);
      if (!selectedProductId && data.products[0]) {
        setSelectedProductId(data.products[0].productId);
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to load trade remedies",
        description:
          err instanceof ApiError ? err.message : "Trade remedies summary failed",
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast, selectedProductId, shipment.id]);

  const loadProductDetail = useCallback(async (productId: string) => {
    if (!productId) return;
    const [tariffs, adcvd] = await Promise.all([
      getProductAdditionalTariffs(productId),
      getProductAdcvdReview(productId),
    ]);
    setTariffDetail(tariffs);
    setAdcvdDetail(adcvd);
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (selectedProductId) {
      void loadProductDetail(selectedProductId).catch((err) => {
        pushToast({
          tone: "error",
          title: "Unable to load product trade-remedy detail",
          description:
            err instanceof ApiError ? err.message : "Detail load failed",
        });
      });
    }
  }, [loadProductDetail, pushToast, selectedProductId]);

  async function saveTariffDecision(
    measureId: string,
    status:
      | "potentially_applicable"
      | "applicable_verified"
      | "not_applicable_verified"
      | "requires_manual_review"
      | "requires_additional_information",
  ) {
    if (!selectedProductId) return;
    setBusy(true);
    try {
      await reviewProductAdditionalTariff(selectedProductId, {
        tariffMeasureId: measureId,
        applicabilityStatus: status,
        evidenceReference: evidence || null,
        notes: notes || null,
        entryDate: tariffDetail?.entryDate ?? null,
      });
      pushToast({ tone: "success", title: "Tariff review saved" });
      await loadSummary();
      await loadProductDetail(selectedProductId);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to save tariff review",
        description:
          err instanceof ApiError ? err.message : "Review save failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function saveAdcvdDecision(
    caseId: string,
    status:
      | "potential_exposure"
      | "requires_manual_review"
      | "out_of_scope_confirmed"
      | "in_scope_confirmed"
      | "insufficient_information",
  ) {
    if (!selectedProductId) return;
    setBusy(true);
    try {
      await reviewProductAdcvd(selectedProductId, {
        adcvdCaseId: caseId,
        scopeReviewStatus: status,
        supportingEvidence: evidence || null,
        reviewNotes: notes || null,
      });
      pushToast({ tone: "success", title: "AD/CVD review saved" });
      await loadSummary();
      await loadProductDetail(selectedProductId);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to save AD/CVD review",
        description:
          err instanceof ApiError ? err.message : "Review save failed",
      });
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <LoadingIndicator label="Loading additional tariffs & AD/CVD" />;
  }

  return (
    <div className="space-y-6">
      <DetailSection
        title="Additional Tariffs & AD/CVD"
        description="Research Chapter 99, Section 301/232, and AD/CVD exposure using verified source records. HTS or country matches are not legal determinations."
      >
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <SummaryStat label="Total Products" value={summary?.totalProducts ?? 0} />
          <SummaryStat
            label="Products Requiring Additional Tariff Review"
            value={summary?.productsRequiringAdditionalTariffReview ?? 0}
          />
          <SummaryStat
            label="Verified Additional Measures"
            value={summary?.verifiedAdditionalMeasures ?? 0}
          />
          <SummaryStat
            label="Potential AD/CVD Cases"
            value={summary?.potentialAdcvdCases ?? 0}
          />
          <SummaryStat
            label="Unresolved Findings"
            value={summary?.unresolvedFindings ?? 0}
          />
          <SummaryStat
            label="Reviewed Products"
            value={summary?.reviewedProducts ?? 0}
          />
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {summary?.disclaimer}
        </p>
      </DetailSection>

      <DetailSection title="Product review table">
        {!summary || summary.products.length === 0 ? (
          <EmptyState
            title="No products"
            description="Add products to this shipment before reviewing additional tariffs."
          />
        ) : (
          <div className="mt-4">
            <DataTable
              getRowId={(row) => row.productId}
              rows={summary.products}
              columns={[
                { id: "sku", header: "Product", cell: (row) => row.sku },
                {
                  id: "hts",
                  header: "HTS Code",
                  cell: (row) => row.htsCode || "—",
                },
                {
                  id: "origin",
                  header: "Country of Origin",
                  cell: (row) => row.countryOfOrigin,
                },
                {
                  id: "base",
                  header: "Base Duty",
                  cell: (row) =>
                    row.baseDutyAmount == null
                      ? "—"
                      : `USD ${row.baseDutyAmount.toFixed(2)}`,
                },
                {
                  id: "additional",
                  header: "Additional Tariff Status",
                  cell: (row) => row.additionalTariffStatus,
                },
                {
                  id: "adcvd",
                  header: "AD/CVD Status",
                  cell: (row) => row.adcvdStatus,
                },
                {
                  id: "review",
                  header: "Review Status",
                  cell: (row) => row.reviewStatus,
                },
                {
                  id: "actions",
                  header: "Actions",
                  cell: (row) => (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setSelectedProductId(row.productId)}
                    >
                      Open Review
                    </Button>
                  ),
                },
              ]}
            />
          </div>
        )}
      </DetailSection>

      {selectedProductId && tariffDetail ? (
        <DetailSection
          title={`Product detail — ${tariffDetail.product.sku}`}
          description="Separate base duty, additional tariffs, and AD/CVD. Incomplete findings are never shown as final liability."
        >
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Evidence / source reference</span>
              <Input
                value={evidence}
                onChange={(event) => setEvidence(event.target.value)}
                placeholder="Official URL, notice, or document reference"
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Review notes</span>
              <Input
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Reasoning for the decision"
              />
            </label>
          </div>

          <div className="mt-6 space-y-3">
            <h3 className="text-sm font-semibold">Base Customs Duty</h3>
            <p className="text-sm text-muted-foreground">
              Use the Duty Estimation section for supported General-rate base
              calculations. This panel does not invent additional amounts.
            </p>
          </div>

          <div className="mt-6 space-y-3">
            <h3 className="text-sm font-semibold">Additional Tariffs</h3>
            {tariffDetail.findings.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No stored tariff-measure findings for this product. Import
                verified measure records or research official sources.
              </p>
            ) : (
              <div className="space-y-3">
                {tariffDetail.findings.map((finding) => (
                  <div
                    key={finding.measure.id}
                    className="rounded-lg border border-border px-3 py-3 text-sm"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">
                          {tariffMeasureTypeLabel(finding.measure.measureType)} ·{" "}
                          {finding.measure.officialIdentifier}
                        </p>
                        <p className="text-muted-foreground">
                          {finding.measure.description}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          Duty expression:{" "}
                          {finding.measure.rawRateExpression ||
                            "Not stated / unsupported"}{" "}
                          · Effective: {finding.measure.effectiveFrom || "—"} →{" "}
                          {finding.measure.effectiveTo || "open"}
                        </p>
                      </div>
                      <StatusBadge
                        tone={toneForApplicability(finding.applicabilityStatus)}
                        label={applicabilityStatusLabel(
                          finding.applicabilityStatus,
                        )}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <a
                        href={finding.measure.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-7 items-center rounded-lg border border-border px-2 text-xs font-medium hover:bg-muted"
                      >
                        Open Official Source
                      </a>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void saveTariffDecision(
                            finding.measure.id,
                            "potentially_applicable",
                          )
                        }
                      >
                        Mark Potential
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void saveTariffDecision(
                            finding.measure.id,
                            "applicable_verified",
                          )
                        }
                      >
                        Confirm Applicable
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void saveTariffDecision(
                            finding.measure.id,
                            "not_applicable_verified",
                          )
                        }
                      >
                        Confirm Not Applicable
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void saveTariffDecision(
                            finding.measure.id,
                            "requires_additional_information",
                          )
                        }
                      >
                        Request More Information
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {tariffDetail.chapter99Candidates.length > 0 ? (
              <div className="rounded-lg border border-dashed border-border px-3 py-3 text-sm">
                <p className="font-medium">Chapter 99 candidates in active edition</p>
                <ul className="mt-2 list-disc pl-5 text-muted-foreground">
                  {tariffDetail.chapter99Candidates.slice(0, 5).map((item) => (
                    <li key={item.htsCode}>
                      {item.htsCode} — {item.description} (
                      {item.generalRate || "no rate on row"})
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <div className="mt-6 space-y-3">
            <h3 className="text-sm font-semibold">AD/CVD</h3>
            {!adcvdDetail || adcvdDetail.potentialCases.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No stored potential AD/CVD cases matched this product. That is
                not proof that no order applies.
              </p>
            ) : (
              <div className="space-y-3">
                {adcvdDetail.potentialCases.map((item) => (
                  <div
                    key={item.adcvdCase.id}
                    className="rounded-lg border border-border px-3 py-3 text-sm"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">
                          {item.adcvdCase.caseNumber} · {item.adcvdCase.caseType}{" "}
                          · {item.adcvdCase.country}
                        </p>
                        <p className="text-muted-foreground">
                          {item.adcvdCase.productDescription}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {item.message}
                        </p>
                      </div>
                      <StatusBadge
                        tone="warning"
                        label={adcvdScopeReviewStatusLabel(
                          item.scopeReviewStatus,
                        )}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <a
                        href={item.adcvdCase.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-7 items-center rounded-lg border border-border px-2 text-xs font-medium hover:bg-muted"
                      >
                        Open Official Source
                      </a>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void saveAdcvdDecision(
                            item.adcvdCase.id,
                            "requires_manual_review",
                          )
                        }
                      >
                        Requires Manual Review
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void saveAdcvdDecision(
                            item.adcvdCase.id,
                            "out_of_scope_confirmed",
                          )
                        }
                      >
                        Confirm Not Applicable
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void saveAdcvdDecision(
                            item.adcvdCase.id,
                            "in_scope_confirmed",
                          )
                        }
                      >
                        Confirm Applicable
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 space-y-2">
            <h3 className="text-sm font-semibold">Warnings</h3>
            <ul className="list-disc pl-5 text-sm text-muted-foreground">
              {(tariffDetail.warnings ?? []).map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
              {(adcvdDetail?.warnings ?? []).map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
              {(adcvdDetail?.missingInformation ?? []).map((item) => (
                <li key={item}>Missing: {item}</li>
              ))}
            </ul>
          </div>
        </DetailSection>
      ) : null}
    </div>
  );
}

function SummaryStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border px-3 py-3">
      <p className="text-xs text-muted-foreground uppercase">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}
