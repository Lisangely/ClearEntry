import { useCallback, useEffect, useState } from "react";
import {
  formatMinorAsCurrency,
  reportReadinessLabel,
  type ComplianceReportRecord,
  type ComplianceReportListItem,
  type ShipmentDetails,
} from "@clearentry/shared";
import { EmptyState } from "@/components/empty-state";
import { LoadingIndicator } from "@/components/loading-indicator";
import { StatusBadge } from "@/components/status-badge";
import { useToast } from "@/components/toast-provider";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api";
import {
  complianceReportExcelUrl,
  complianceReportPdfUrl,
  generateComplianceReport,
  getShipmentComplianceReport,
  listShipmentComplianceReports,
} from "@/services/reports";
import { DetailSection } from "@/features/shipments/shipment-detail-sections";

export function ComplianceReportPanel({
  shipment,
}: {
  shipment: ShipmentDetails;
}) {
  const { pushToast } = useToast();
  const [report, setReport] = useState<ComplianceReportRecord | null>(null);
  const [versions, setVersions] = useState<ComplianceReportListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [current, list] = await Promise.all([
        getShipmentComplianceReport(shipment.id),
        listShipmentComplianceReports(shipment.id),
      ]);
      setReport(current);
      setVersions(list.data);
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Unable to load compliance report",
        description:
          err instanceof ApiError ? err.message : "Report load failed",
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast, shipment.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleGenerate() {
    setGenerating(true);
    try {
      const created = await generateComplianceReport(shipment.id, {
        forceNewVersion: false,
      });
      setReport(created);
      const list = await listShipmentComplianceReports(shipment.id);
      setVersions(list.data);
      pushToast({
        tone: "success",
        title: "Compliance report generated",
        description: `Version ${created.reportVersion} saved as a snapshot.`,
      });
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Generate failed",
        description:
          err instanceof ApiError ? err.message : "Unable to generate report",
      });
    } finally {
      setGenerating(false);
    }
  }

  if (loading) {
    return <LoadingIndicator label="Loading compliance report" />;
  }

  if (!report) {
    return (
      <EmptyState
        title="No compliance report"
        description="Generate a report snapshot from current shipment data."
      />
    );
  }

  const snapshot = report.snapshot;
  const persisted = report.reportVersion > 0;

  return (
    <div className="space-y-6">
      <DetailSection
        title="Compliance Report"
        description="Internal workflow summary from stored ClearEntry data. Not an official customs certification."
      >
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div>
            <p className="text-sm font-medium">{shipment.reference}</p>
            <p className="text-sm text-muted-foreground">
              {snapshot.reportInformation.companyName}
            </p>
          </div>
          <StatusBadge
            tone={
              snapshot.reportInformation.overallReviewStatus ===
              "complete_internal_review"
                ? "success"
                : "warning"
            }
            label={snapshot.reportInformation.overallReviewStatusLabel}
          />
          <p className="text-sm text-muted-foreground">
            Last generated:{" "}
            {persisted
              ? new Date(report.generatedAt).toLocaleString()
              : "Preview only — not saved"}
          </p>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={generating}
            >
              {generating ? "Generating..." : "Generate Report"}
            </Button>
            {persisted ? (
              <>
                <a
                  className="inline-flex h-8 items-center rounded-lg border border-border px-2.5 text-sm font-medium hover:bg-muted"
                  href={complianceReportPdfUrl(report.id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Export PDF
                </a>
                <a
                  className="inline-flex h-8 items-center rounded-lg border border-border px-2.5 text-sm font-medium hover:bg-muted"
                  href={complianceReportExcelUrl(report.id)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Export Excel
                </a>
              </>
            ) : null}
          </div>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          {snapshot.reportInformation.disclaimer}
        </p>
      </DetailSection>

      <DetailSection title="Report Overview">
        <dl className="mt-3 grid gap-3 sm:grid-cols-2 text-sm">
          <div>
            <dt className="text-muted-foreground">Readiness</dt>
            <dd className="font-medium">
              {reportReadinessLabel(report.readinessStatus)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Version</dt>
            <dd className="font-medium">
              {persisted ? `v${report.reportVersion}` : "Preview"}
              {report.isHistorical ? " (historical)" : ""}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Unresolved findings</dt>
            <dd className="font-medium">
              {snapshot.finalReviewSummary.unresolvedFindingsCount}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">HTS edition</dt>
            <dd className="font-medium">
              {snapshot.sourceVersions.htsEditionLabel || "—"}
            </dd>
          </div>
        </dl>
      </DetailSection>

      <DetailSection title="Shipment Summary">
        <p className="mt-3 text-sm">
          {snapshot.shipmentOverview.originCountry} →{" "}
          {snapshot.shipmentOverview.destinationCountry} ·{" "}
          {snapshot.shipmentOverview.transportationMode} · status{" "}
          {snapshot.shipmentOverview.shipmentStatus}
        </p>
      </DetailSection>

      <DetailSection title="Product Summary">
        {snapshot.productSummary.products.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Not Reviewed</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {snapshot.productSummary.products.map((product) => (
              <li key={product.sku}>
                {product.sku} · {product.htsCode || "No HTS"} · qty{" "}
                {product.quantity} ·{" "}
                {formatMinorAsCurrency(
                  Math.round(product.declaredProductValue * 100),
                  snapshot.productSummary.currency,
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          {snapshot.productSummary.note}
        </p>
      </DetailSection>

      <DetailSection title="Document Results">
        <p className="mt-3 text-sm font-medium">
          Matching: {snapshot.documentMatching.statusLabel}
        </p>
        {snapshot.documentSummary.documents.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Not Reviewed</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {snapshot.documentSummary.documents.map((document) => (
              <li key={`${document.filename}-${document.uploadedAt}`}>
                {document.filename} · {document.documentType} ·{" "}
                {document.reviewStatus}
              </li>
            ))}
          </ul>
        )}
      </DetailSection>

      <DetailSection title="HTS Review">
        <p className="mt-3 text-sm">
          {snapshot.htsClassificationReview.statusLabel}
        </p>
      </DetailSection>

      <DetailSection title="Duty Estimation">
        <p className="mt-3 text-sm font-medium">
          {snapshot.dutyEstimation.estimateLabel}
        </p>
        <p className="text-sm text-muted-foreground">
          Base duty total:{" "}
          {snapshot.dutyEstimation.estimatedBaseDutyTotal == null
            ? "—"
            : formatMinorAsCurrency(
                Math.round(snapshot.dutyEstimation.estimatedBaseDutyTotal * 100),
                snapshot.dutyEstimation.currency,
              )}
        </p>
      </DetailSection>

      <DetailSection title="Additional Tariffs">
        <p className="mt-3 text-sm">
          {snapshot.additionalTariffsAndAdcvd.statusLabel}
        </p>
      </DetailSection>

      <DetailSection title="Outstanding Findings">
        {snapshot.outstandingFindings.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No outstanding findings in this snapshot.
          </p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {snapshot.outstandingFindings.map((finding) => (
              <li key={`${finding.findingType}-${finding.entityLabel}`}>
                <StatusBadge
                  tone={finding.severity === "high" ? "danger" : "warning"}
                  label={finding.severity}
                />{" "}
                {finding.description} · {finding.entityLabel}
              </li>
            ))}
          </ul>
        )}
      </DetailSection>

      {versions.length > 0 ? (
        <DetailSection title="Report versions">
          <ul className="mt-3 space-y-2 text-sm">
            {versions.map((version) => (
              <li key={version.id}>
                v{version.reportVersion} ·{" "}
                {reportReadinessLabel(version.readinessStatus)} ·{" "}
                {new Date(version.generatedAt).toLocaleString()}
                {version.isHistorical ? " · historical" : " · latest"}
              </li>
            ))}
          </ul>
        </DetailSection>
      ) : null}
    </div>
  );
}
