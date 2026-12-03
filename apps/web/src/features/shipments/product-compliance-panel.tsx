import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  ProductComplianceWarning,
  ProductComplianceWarningType,
  ShipmentComplianceSummary,
  ShipmentDetails,
} from "@clearentry/shared";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";
import { SummaryCard } from "@/components/summary-card";
import { ApiError } from "@/services/api";
import {
  getShipmentComplianceSummary,
  screenShipmentCompliance,
  updateComplianceWarning,
} from "@/services/product-compliance";

type FilterId = "all" | "metal" | "fda" | "usmca" | "pending" | "resolved";

function toneForStatus(
  status: ProductComplianceWarning["status"],
): "success" | "info" | "warning" | "danger" | "neutral" {
  switch (status) {
    case "resolved":
    case "not_applicable":
      return "success";
    case "under_review":
      return "info";
    case "requires_information":
      return "warning";
    case "potential":
      return "danger";
    default:
      return "neutral";
  }
}

function matchesFilter(warning: ProductComplianceWarning, filter: FilterId) {
  if (filter === "all") return true;
  if (filter === "metal") return warning.warningType === "metal_worksheet";
  if (filter === "fda") return warning.warningType === "fda_review";
  if (filter === "usmca") return warning.warningType === "usmca_origin";
  if (filter === "pending") {
    return (
      warning.status !== "resolved" && warning.status !== "not_applicable"
    );
  }
  return warning.status === "resolved" || warning.status === "not_applicable";
}

export function ProductCompliancePanel({
  shipment,
}: {
  shipment: ShipmentDetails;
}) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [screening, setScreening] = useState(false);
  const [summary, setSummary] = useState<ShipmentComplianceSummary | null>(
    null,
  );
  const [filter, setFilter] = useState<FilterId>("all");
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getShipmentComplianceSummary(shipment.id);
      setSummary(data);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load compliance warnings",
      );
    } finally {
      setLoading(false);
    }
  }, [shipment.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(
    () => (summary?.warnings ?? []).filter((warning) => matchesFilter(warning, filter)),
    [filter, summary],
  );

  async function runScreen() {
    setScreening(true);
    try {
      await screenShipmentCompliance(shipment.id);
      await load();
      pushToast({
        tone: "success",
        title: "Compliance screening complete",
        description:
          "Advisory warnings were refreshed. Nothing was auto-approved.",
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Screening failed",
        description:
          err instanceof ApiError ? err.message : "Unable to screen shipment",
      });
    } finally {
      setScreening(false);
    }
  }

  async function resolveWarning(
    warning: ProductComplianceWarning,
    status: "resolved" | "not_applicable",
  ) {
    const notes = (notesById[warning.id] ?? warning.reviewNotes ?? "").trim();
    try {
      await updateComplianceWarning(warning.id, {
        status,
        reviewNotes: notes || null,
      });
      await load();
      pushToast({
        tone: "success",
        title: "Warning updated",
        description: `${warning.title} marked ${status.replace("_", " ")}.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Update failed",
        description:
          err instanceof ApiError
            ? err.message
            : "Add supporting notes before resolving.",
      });
    }
  }

  if (loading && !summary) {
    return <LoadingIndicator label="Loading product compliance warnings..." />;
  }

  return (
    <DetailSection
      title="Product Compliance Warnings"
      description="Advisory local screening for metal-content documentation, FDA jurisdiction, and USMCA certification. Not legal determinations."
    >
      <div className="mt-4 space-y-4">
        {error ? (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <SummaryCard
            title="Products Screened"
            value={summary?.productsScreened ?? 0}
          />
          <SummaryCard
            title="Metal Worksheet"
            value={summary?.metalWorksheetWarnings ?? 0}
          />
          <SummaryCard title="FDA Warnings" value={summary?.fdaWarnings ?? 0} />
          <SummaryCard
            title="USMCA Reviews"
            value={summary?.usmcaReviews ?? 0}
          />
          <SummaryCard
            title="Unresolved"
            value={summary?.unresolvedWarnings ?? 0}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => void runScreen()} disabled={screening}>
            {screening ? "Screening..." : "Run Compliance Screen"}
          </Button>
          {(
            [
              ["all", "All"],
              ["metal", "Metal"],
              ["fda", "FDA"],
              ["usmca", "USMCA"],
              ["pending", "Pending Review"],
              ["resolved", "Resolved"],
            ] as Array<[FilterId, string]>
          ).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant={filter === id ? "default" : "outline"}
              onClick={() => setFilter(id)}
            >
              {label}
            </Button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            title="No compliance warnings in this filter"
            description="Run screening after adding products, or switch filters."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2">HTS</th>
                  <th className="px-3 py-2">Warning</th>
                  <th className="px-3 py-2">Reason</th>
                  <th className="px-3 py-2">Evidence</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((warning) => (
                  <tr
                    key={warning.id}
                    className="border-b border-border align-top last:border-0"
                  >
                    <td className="px-3 py-2">
                      <div className="font-medium">
                        {warning.productSku ?? warning.productId.slice(0, 8)}
                      </div>
                      <div className="max-w-[220px] text-xs text-muted-foreground line-clamp-2">
                        {warning.productDescription}
                      </div>
                    </td>
                    <td className="px-3 py-2">{warning.htsCode ?? "—"}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium">{warning.title}</div>
                      <div className="text-xs text-muted-foreground">
                        {labelForType(warning.warningType)}
                      </div>
                    </td>
                    <td className="px-3 py-2 max-w-[280px] text-xs text-muted-foreground">
                      {warning.explanation}
                      {warning.missingInformation.length > 0 ? (
                        <ul className="mt-1 list-disc pl-4">
                          {warning.missingInformation.slice(0, 3).map((item) => (
                            <li key={item}>{item}</li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-xs">{warning.evidenceType}</td>
                    <td className="px-3 py-2">
                      <StatusBadge tone={toneForStatus(warning.status)}>
                        {warning.status.replaceAll("_", " ")}
                      </StatusBadge>
                    </td>
                    <td className="px-3 py-2">
                      <div className="space-y-2 min-w-[160px]">
                        <Input
                          placeholder="Review notes (required to resolve)"
                          value={
                            notesById[warning.id] ?? warning.reviewNotes ?? ""
                          }
                          onChange={(event) =>
                            setNotesById((current) => ({
                              ...current,
                              [warning.id]: event.target.value,
                            }))
                          }
                        />
                        <div className="flex flex-wrap gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void resolveWarning(warning, "not_applicable")
                            }
                          >
                            Not applicable
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() =>
                              void resolveWarning(warning, "resolved")
                            }
                          >
                            Resolve
                          </Button>
                        </div>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DetailSection>
  );
}

function labelForType(type: ProductComplianceWarningType) {
  switch (type) {
    case "metal_worksheet":
      return "Metal";
    case "fda_review":
      return "FDA";
    case "usmca_origin":
      return "USMCA";
    default:
      return type;
  }
}
