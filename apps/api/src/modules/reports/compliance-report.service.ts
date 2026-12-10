import { createHash } from "node:crypto";
import {
  COMPLIANCE_REPORT_DISCLAIMER,
  createComplianceReportSchema,
  fromMinorUnits,
  reportReadinessLabel,
  type ComplianceFinding,
  type ComplianceReportRecord,
  type ComplianceReportSnapshot,
  type CreateComplianceReportInput,
  type ReportReadinessStatus,
} from "@clearentry/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  companies,
  complianceReports,
  documentComparisonResults,
  documentComparisons,
  documentExtractions,
  documents,
  dutyEstimates,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
  productAdcvdReviews,
  productTariffReviews,
  products,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { recordAuditEvent } from "../audit/audit.service";
import { getAutoApprovalForProduct } from "../hts/hts-auto-approval.store";
import * as complianceReportPg from "./compliance-report.postgres";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function toDateOnly(value: Date | number | string | null | undefined) {
  const iso = toIso(value);
  return iso ? iso.slice(0, 10) : null;
}

function checksumOf(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function parseSnapshot(json: string): ComplianceReportSnapshot {
  return JSON.parse(json) as ComplianceReportSnapshot;
}

function mapRecord(
  row: typeof complianceReports.$inferSelect,
  options?: { isHistorical?: boolean },
): ComplianceReportRecord {
  const snapshot = parseSnapshot(row.snapshotJson);
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    reportVersion: row.reportVersion,
    readinessStatus: row.readinessStatus as ReportReadinessStatus,
    generatedAt: toIso(row.generatedAt) ?? new Date(0).toISOString(),
    contentChecksum: row.contentChecksum,
    isHistorical: Boolean(options?.isHistorical),
    notes: row.notes,
    snapshot,
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
  };
}

export function createComplianceReportService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  async function activeOrLatestEdition() {
    const active = await database
      .select()
      .from(htsEditions)
      .where(eq(htsEditions.isActive, true))
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    if (active[0]) return active[0];
    const rows = await database
      .select()
      .from(htsEditions)
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function buildSnapshot(input: {
    shipmentId: string;
    reportId: string;
    reportVersion: number;
    notes?: string | null;
  }): Promise<{
    snapshot: ComplianceReportSnapshot;
    readinessStatus: ReportReadinessStatus;
    contentChecksum: string;
  }> {
    if (isPostgresProvider()) {
      return complianceReportPg.buildComplianceSnapshotPostgres(input);
    }

    const shipmentRows = await database
      .select({
        shipment: shipments,
        company: companies,
      })
      .from(shipments)
      .innerJoin(companies, eq(companies.id, shipments.companyId))
      .where(eq(shipments.id, input.shipmentId))
      .limit(1);
    const row = shipmentRows[0];
    if (!row) throw new HttpError(404, "Shipment not found");

    const edition = await activeOrLatestEdition();
    const productRows = await database
      .select()
      .from(products)
      .where(eq(products.shipmentId, input.shipmentId))
      .orderBy(products.sku);

    const documentRows = await database
      .select()
      .from(documents)
      .where(eq(documents.shipmentId, input.shipmentId))
      .orderBy(desc(documents.uploadedAt));

    const findings: ComplianceFinding[] = [];
    const pendingReviews: string[] = [];
    const completedReviews: string[] = [];
    const incompleteCalculations: string[] = [];
    const missingInformation: string[] = [];

    // Products
    const productSummaryRows = productRows.map((product) => {
      const unitPrice = fromMinorUnits(product.unitPrice);
      const declaredProductValue = Number(product.quantity) * unitPrice;
      return {
        sku: product.sku,
        description: product.description,
        htsCode: product.htsCode,
        countryOfOrigin: product.countryOfOrigin,
        quantity: Number(product.quantity),
        unitPrice,
        declaredProductValue,
      };
    });
    if (productRows.length === 0) {
      missingInformation.push("No products on shipment");
      findings.push({
        findingType: "missing_products",
        entityType: "shipment",
        entityLabel: row.shipment.reference,
        description: "Shipment has no product lines.",
        severity: "high",
        status: "open",
        supportingReference: null,
        reviewNotes: null,
      });
    }

    // Documents + extractions
    const documentSummary = [];
    for (const document of documentRows) {
      const extractionRows = await database
        .select()
        .from(documentExtractions)
        .where(eq(documentExtractions.documentId, document.id))
        .orderBy(desc(documentExtractions.createdAt))
        .limit(1);
      const extraction = extractionRows[0];
      const extractionStatus = extraction?.status ?? "Not Reviewed";
      const reviewStatus = extraction
        ? extraction.status === "approved"
          ? "Approved"
          : extraction.status === "rejected"
            ? "Rejected"
            : extraction.status
        : "Not Reviewed";
      documentSummary.push({
        filename: document.originalFilename,
        documentType: document.documentType,
        uploadedAt: toIso(document.uploadedAt) ?? "",
        extractionStatus,
        reviewStatus,
      });
      if (!extraction) {
        pendingReviews.push(`Document extraction pending: ${document.originalFilename}`);
      } else if (extraction.status !== "approved") {
        pendingReviews.push(
          `Document extraction not approved: ${document.originalFilename}`,
        );
      } else {
        completedReviews.push(
          `Document approved: ${document.originalFilename}`,
        );
      }
    }
    if (documentRows.length === 0) {
      missingInformation.push("No documents uploaded");
    }

    // Comparisons
    const comparisonRows = await database
      .select()
      .from(documentComparisons)
      .where(eq(documentComparisons.shipmentId, input.shipmentId))
      .orderBy(desc(documentComparisons.createdAt))
      .limit(1);
    const comparison = comparisonRows[0];
    let matchedLines = 0;
    let quantityMismatches = 0;
    let missingProducts = 0;
    let descriptionMismatches = 0;
    let outstandingDiscrepancies = 0;
    let resolvedFindings = 0;
    let comparedDocuments: string | null = null;

    if (comparison) {
      const resultRows = await database
        .select()
        .from(documentComparisonResults)
        .where(eq(documentComparisonResults.comparisonId, comparison.id));
      for (const result of resultRows) {
        if (result.matchStatus === "matched") matchedLines += 1;
        if (result.matchStatus === "mismatch") quantityMismatches += 1;
        if (result.matchStatus === "missing") missingProducts += 1;
        if (
          result.discrepancyCodesJson?.toLowerCase().includes("description") ||
          result.matchStatus === "requires_review"
        ) {
          descriptionMismatches += 1;
        }
        if (result.reviewStatus === "resolved") resolvedFindings += 1;
        else if (result.matchStatus !== "matched") outstandingDiscrepancies += 1;
      }
      comparedDocuments = `Comparison ${comparison.id.slice(0, 8)}`;
      if (outstandingDiscrepancies > 0) {
        findings.push({
          findingType: "unresolved_document_discrepancy",
          entityType: "comparison",
          entityLabel: comparedDocuments,
          description: `Unresolved Document Discrepancy (${outstandingDiscrepancies})`,
          severity: "high",
          status: "open",
          supportingReference: null,
          reviewNotes: null,
        });
        pendingReviews.push("Unresolved document discrepancies");
      } else {
        completedReviews.push("Document comparison reviewed");
      }
    } else {
      pendingReviews.push("Document comparison not reviewed");
    }

    // HTS
    const htsProducts = [];
    let htsPending = 0;
    for (const product of productRows) {
      const reviewRows = await database
        .select()
        .from(htsClassificationReviews)
        .where(eq(htsClassificationReviews.productId, product.id))
        .orderBy(desc(htsClassificationReviews.createdAt))
        .limit(1);
      const review = reviewRows[0];
      let officialDescription: string | null = null;
      if (edition && product.htsCode) {
        const digits = product.htsCode.replace(/[^\d]/g, "");
        if (digits) {
          const codeRows = await database
            .select()
            .from(htsCodes)
            .where(
              and(
                eq(htsCodes.editionId, edition.id),
                eq(htsCodes.normalizedCode, digits),
              ),
            )
            .limit(1);
          officialDescription = codeRows[0]?.description ?? null;
        }
      }
      const validationStatus = review?.validationStatus ??
        (product.htsCode ? "Not Reviewed" : "missing_hts_code");
      const reviewStatus = review?.reviewStatus ?? "Not Reviewed";
      const autoApproval = await getAutoApprovalForProduct(product.id, database);
      const autoApproved = autoApproval?.validationStatus === "auto_approved";
      if (!autoApproved && (!review || review.reviewStatus !== "confirmed")) {
        htsPending += 1;
        findings.push({
          findingType: "hts_classification_pending",
          entityType: "product",
          entityLabel: product.sku,
          description: "HTS Classification Review Pending",
          severity: "medium",
          status: "open",
          supportingReference: product.htsCode,
          reviewNotes: review?.reviewNotes ?? null,
        });
      }
      htsProducts.push({
        sku: product.sku,
        htsCode: product.htsCode,
        officialDescription,
        editionLabel: edition?.editionLabel ?? null,
        validationStatus,
        reviewStatus,
        reviewNotes: review?.reviewNotes ?? null,
      });
    }
    if (htsPending === 0 && productRows.length > 0) {
      completedReviews.push("HTS classifications confirmed");
    } else if (productRows.length > 0) {
      pendingReviews.push("HTS Classification Review Pending");
    }

    // Duties
    const dutyProducts = [];
    let dutyBaseTotal = 0;
    let hasDutyBase = false;
    let dutyIncomplete = 0;
    for (const product of productRows) {
      const dutyRows = await database
        .select()
        .from(dutyEstimates)
        .where(
          and(
            eq(dutyEstimates.productId, product.id),
            isNull(dutyEstimates.supersededById),
          ),
        )
        .orderBy(desc(dutyEstimates.createdAt))
        .limit(1);
      const duty = dutyRows[0];
      if (!duty) {
        dutyIncomplete += 1;
        findings.push({
          findingType: "missing_duty_estimate",
          entityType: "product",
          entityLabel: product.sku,
          description: "Missing duty estimate",
          severity: "medium",
          status: "open",
          supportingReference: null,
          reviewNotes: null,
        });
        dutyProducts.push({
          sku: product.sku,
          htsCode: product.htsCode ?? "—",
          customsValue: null,
          baseDutyRate: null,
          estimatedBaseDuty: null,
          verifiedAdditionalDuties: null,
          unresolvedAdditionalMeasures: true,
          calculationStatus: "Not Reviewed",
          editionLabel: null,
          entryDate: null,
        });
        continue;
      }
      const base = duty.baseDutyAmount == null
        ? null
        : fromMinorUnits(duty.baseDutyAmount);
      if (base != null) {
        dutyBaseTotal += base;
        hasDutyBase = true;
      }
      const unresolvedAdditional =
        duty.additionalDutyStatus !== "complete" ||
        duty.estimatedTotalDuty == null;
      if (
        duty.calculationStatus !== "approved_estimate" &&
        duty.calculationStatus !== "reviewed"
      ) {
        dutyIncomplete += 1;
        incompleteCalculations.push(`Duty estimate incomplete: ${product.sku}`);
      }
      if (unresolvedAdditional) {
        findings.push({
          findingType: "additional_duty_review_required",
          entityType: "product",
          entityLabel: product.sku,
          description: "Additional Duty Review Required",
          severity: "high",
          status: "open",
          supportingReference: duty.htsCode,
          reviewNotes: null,
        });
      }
      dutyProducts.push({
        sku: product.sku,
        htsCode: duty.htsCode,
        customsValue: fromMinorUnits(duty.customsValue),
        baseDutyRate: duty.generalRateRaw,
        estimatedBaseDuty: base,
        verifiedAdditionalDuties: null,
        unresolvedAdditionalMeasures: unresolvedAdditional,
        calculationStatus: duty.calculationStatus,
        editionLabel: duty.htsEditionLabel,
        entryDate: duty.entryDate,
      });
    }

    // Trade remedies summary per product
    const additionalRows = [];
    let unresolvedTrade = 0;
    for (const product of productRows) {
      const tariffReviews = await database
        .select()
        .from(productTariffReviews)
        .where(
          and(
            eq(productTariffReviews.productId, product.id),
            isNull(productTariffReviews.supersededById),
          ),
        );
      const adcvdReviews = await database
        .select()
        .from(productAdcvdReviews)
        .where(
          and(
            eq(productAdcvdReviews.productId, product.id),
            isNull(productAdcvdReviews.supersededById),
          ),
        );
      const unresolvedFindings = tariffReviews.filter(
        (item) =>
          item.applicabilityStatus !== "applicable_verified" &&
          item.applicabilityStatus !== "not_applicable_verified",
      ).length +
        adcvdReviews.filter(
          (item) =>
            item.scopeReviewStatus !== "out_of_scope_confirmed" &&
            item.scopeReviewStatus !== "in_scope_confirmed",
        ).length;
      if (unresolvedFindings > 0 || (tariffReviews.length === 0 && adcvdReviews.length === 0)) {
        unresolvedTrade += 1;
        if (tariffReviews.length === 0 && adcvdReviews.length === 0) {
          findings.push({
            findingType: "incomplete_additional_tariff_analysis",
            entityType: "product",
            entityLabel: product.sku,
            description: "Incomplete additional tariff / AD/CVD analysis",
            severity: "medium",
            status: "open",
            supportingReference: null,
            reviewNotes: null,
          });
        }
      }
      const sourceReferences = [
        ...tariffReviews
          .map((item) => item.evidenceReference)
          .filter((value): value is string => Boolean(value)),
        ...adcvdReviews
          .map((item) => item.supportingEvidence)
          .filter((value): value is string => Boolean(value)),
      ];
      additionalRows.push({
        sku: product.sku,
        additionalTariffStatus:
          tariffReviews.length === 0
            ? "Not Reviewed"
            : unresolvedFindings > 0
              ? "Requires Review"
              : "Reviewed",
        adcvdStatus:
          adcvdReviews.length === 0
            ? "Not Reviewed"
            : adcvdReviews.some(
                  (item) => item.scopeReviewStatus === "potential_exposure",
                )
              ? "Potential AD/CVD Exposure"
              : "Reviewed",
        potentialChapter99Count: tariffReviews.filter((item) =>
          item.notes?.toLowerCase().includes("chapter 99"),
        ).length,
        potentialAdcvdCases: adcvdReviews.length,
        unresolvedFindings,
        sourceReferences,
      });
    }
    if (unresolvedTrade > 0) {
      pendingReviews.push("Additional tariff / AD/CVD review incomplete");
    } else if (productRows.length > 0) {
      completedReviews.push("Additional tariff / AD/CVD reviews recorded");
    }

    let readinessStatus: ReportReadinessStatus = "complete_internal_review";
    if (findings.some((item) => item.severity === "high")) {
      readinessStatus = "unresolved_findings";
    } else if (missingInformation.length > 0) {
      readinessStatus = "missing_information";
    } else if (dutyIncomplete > 0 || incompleteCalculations.length > 0) {
      readinessStatus = "calculation_incomplete";
    } else if (pendingReviews.length > 0) {
      readinessStatus = "pending_review";
    }

    const generatedAt = new Date().toISOString();
    const contentBody = {
      shipmentId: input.shipmentId,
      shipmentUpdatedAt: toIso(row.shipment.updatedAt),
      productIds: productRows.map((item) => `${item.id}:${toIso(item.updatedAt)}`),
      documentIds: documentRows.map((item) => item.id),
      comparisonId: comparison?.id ?? null,
      htsEditionId: edition?.id ?? null,
      dutyIds: dutyProducts.map((item) => `${item.sku}:${item.calculationStatus}:${item.estimatedBaseDuty}`),
      findings: findings.map((item) => `${item.findingType}:${item.entityLabel}`),
      readinessStatus,
      notes: input.notes ?? null,
    };
    const contentChecksum = checksumOf(contentBody);

    const snapshot: ComplianceReportSnapshot = {
      reportInformation: {
        reportId: input.reportId,
        shipmentReference: row.shipment.reference,
        companyName: row.company.name,
        generatedAt,
        reportVersion: input.reportVersion,
        overallReviewStatus: readinessStatus,
        overallReviewStatusLabel: reportReadinessLabel(readinessStatus),
        disclaimer: COMPLIANCE_REPORT_DISCLAIMER,
      },
      shipmentOverview: {
        reference: row.shipment.reference,
        companyName: row.company.name,
        companyCode: row.company.code,
        supplier: row.shipment.supplier,
        consignee: row.shipment.consignee,
        originCountry: row.shipment.originCountry,
        destinationCountry: row.shipment.destinationCountry,
        transportationMode: row.shipment.transportationMode,
        estimatedDeparture: toDateOnly(row.shipment.estimatedDeparture),
        estimatedArrival: toDateOnly(row.shipment.estimatedArrival),
        billOfLadingNumber: row.shipment.billOfLadingNumber,
        containerNumber: row.shipment.containerNumber,
        shipmentStatus: row.shipment.status,
        currency: row.shipment.currency,
      },
      productSummary: {
        products: productSummaryRows,
        totalQuantity: productSummaryRows.reduce(
          (sum, item) => sum + item.quantity,
          0,
        ),
        totalDeclaredValue: productSummaryRows.reduce(
          (sum, item) => sum + item.declaredProductValue,
          0,
        ),
        currency: row.shipment.currency,
        note: "Declared product value is quantity × unit price and is not automatically treated as verified customs value.",
      },
      documentSummary: {
        documents: documentSummary,
      },
      documentMatching: {
        available: Boolean(comparison),
        comparedDocuments,
        matchedLines,
        quantityMismatches,
        missingProducts,
        descriptionMismatches,
        outstandingDiscrepancies,
        resolvedFindings,
        statusLabel: comparison
          ? outstandingDiscrepancies > 0
            ? "Unresolved Document Discrepancy"
            : "Comparison Available"
          : "Not Reviewed",
      },
      htsClassificationReview: {
        products: htsProducts,
        statusLabel:
          htsPending > 0
            ? "HTS Classification Review Pending"
            : productRows.length === 0
              ? "Not Reviewed"
              : "Classifications Confirmed",
      },
      dutyEstimation: {
        products: dutyProducts,
        estimateLabel:
          dutyIncomplete > 0 || !hasDutyBase
            ? "Partial Estimate — Additional Review Required"
            : "Base Duty Estimates Available",
        estimatedBaseDutyTotal: hasDutyBase ? dutyBaseTotal : null,
        currency: row.shipment.currency,
      },
      additionalTariffsAndAdcvd: {
        products: additionalRows,
        statusLabel:
          unresolvedTrade > 0
            ? "Additional Duty Review Required"
            : productRows.length === 0
              ? "Not Reviewed"
              : "Reviews Recorded",
      },
      outstandingFindings: findings,
      finalReviewSummary: {
        completedReviews,
        pendingReviews,
        unresolvedFindingsCount: findings.length,
        incompleteCalculations,
        missingInformation,
        readinessStatus,
        readinessLabel: reportReadinessLabel(readinessStatus),
      },
      sourceVersions: {
        htsEditionId: edition?.id ?? null,
        htsEditionLabel: edition?.editionLabel ?? null,
        productCount: productRows.length,
        documentCount: documentRows.length,
        contentChecksum,
      },
    };

    return { snapshot, readinessStatus, contentChecksum };
  }

  async function listReports(shipmentId: string) {
    if (isPostgresProvider()) {
      if (!(await complianceReportPg.shipmentExistsPostgres(shipmentId))) {
        throw new HttpError(404, "Shipment not found");
      }
      const rows = await complianceReportPg.listComplianceReportsPostgres(
        shipmentId,
      );
      const latestId = rows[0]?.id ?? null;
      return {
        data: rows.map((row) => ({
          id: row.id,
          shipmentId: row.shipment_id,
          reportVersion: Number(row.report_version),
          readinessStatus: row.readiness_status as ReportReadinessStatus,
          generatedAt: toIso(row.generated_at) ?? new Date(0).toISOString(),
          contentChecksum: row.content_checksum,
          isHistorical: row.id !== latestId,
          notes: row.notes,
        })),
        meta: { latestReportId: latestId },
      };
    }

    const shipmentExists = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);
    if (!shipmentExists[0]) throw new HttpError(404, "Shipment not found");

    const rows = await database
      .select()
      .from(complianceReports)
      .where(eq(complianceReports.shipmentId, shipmentId))
      .orderBy(desc(complianceReports.reportVersion));

    const latestId = rows[0]?.id ?? null;
    return {
      data: rows.map((row) => ({
        id: row.id,
        shipmentId: row.shipmentId,
        reportVersion: row.reportVersion,
        readinessStatus: row.readinessStatus as ReportReadinessStatus,
        generatedAt: toIso(row.generatedAt) ?? new Date(0).toISOString(),
        contentChecksum: row.contentChecksum,
        isHistorical: row.id !== latestId,
        notes: row.notes,
      })),
      meta: { latestReportId: latestId },
    };
  }

  async function getReport(reportId: string) {
    if (isPostgresProvider()) {
      const row = await complianceReportPg.getComplianceReportPostgres(reportId);
      if (!row) throw new HttpError(404, "Compliance report not found");
      const latestRows = await complianceReportPg.listComplianceReportsPostgres(
        row.shipment_id,
      );
      return {
        data: complianceReportPg.mapComplianceReportRecord(row, {
          isHistorical: latestRows[0]?.id !== row.id,
        }),
      };
    }

    const rows = await database
      .select()
      .from(complianceReports)
      .where(eq(complianceReports.id, reportId))
      .limit(1);
    const row = rows[0];
    if (!row) throw new HttpError(404, "Compliance report not found");

    const latest = await database
      .select()
      .from(complianceReports)
      .where(eq(complianceReports.shipmentId, row.shipmentId))
      .orderBy(desc(complianceReports.reportVersion))
      .limit(1);

    return {
      data: mapRecord(row, {
        isHistorical: latest[0]?.id !== row.id,
      }),
    };
  }

  return {
    listReports,
    getReport,

    async getLatestOrPreview(shipmentId: string) {
      const list = await listReports(shipmentId);
      if (list.meta.latestReportId) {
        return getReport(list.meta.latestReportId);
      }
      const previewId = "preview";
      const built = await buildSnapshot({
        shipmentId,
        reportId: previewId,
        reportVersion: 0,
      });
      return {
        data: {
          id: previewId,
          shipmentId,
          reportVersion: 0,
          readinessStatus: built.readinessStatus,
          generatedAt: built.snapshot.reportInformation.generatedAt,
          contentChecksum: built.contentChecksum,
          isHistorical: false,
          notes: null,
          snapshot: built.snapshot,
          createdAt: built.snapshot.reportInformation.generatedAt,
        } satisfies ComplianceReportRecord,
      };
    },

    async generateReport(
      shipmentId: string,
      input?: CreateComplianceReportInput,
    ) {
      const parsed = createComplianceReportSchema.parse(input ?? {});
      if (isPostgresProvider()) {
        if (!(await complianceReportPg.shipmentExistsPostgres(shipmentId))) {
          throw new HttpError(404, "Shipment not found");
        }
        const existingRows =
          await complianceReportPg.listComplianceReportsPostgres(shipmentId);
        const existing = existingRows[0] ?? null;
        const nextVersion = (existing ? Number(existing.report_version) : 0) + 1;
        const reportId = createId();
        const built = await buildSnapshot({
          shipmentId,
          reportId,
          reportVersion: nextVersion,
          notes: parsed.notes,
        });

        if (
          !parsed.forceNewVersion &&
          existing &&
          existing.content_checksum === built.contentChecksum
        ) {
          return {
            data: complianceReportPg.mapComplianceReportRecord(existing, {
              isHistorical: false,
            }),
            meta: { deduplicated: true },
          };
        }

        const now = new Date();
        built.snapshot.reportInformation.reportId = reportId;
        built.snapshot.reportInformation.reportVersion = nextVersion;
        built.snapshot.reportInformation.generatedAt = now.toISOString();

        await complianceReportPg.insertComplianceReportPostgres({
          id: reportId,
          shipmentId,
          reportVersion: nextVersion,
          readinessStatus: built.readinessStatus,
          contentChecksum: built.contentChecksum,
          snapshotJson: JSON.stringify(built.snapshot),
          notes: parsed.notes ?? null,
          generatedAt: now,
          createdAt: now,
        });

        await recordAuditEvent({
          entityType: "compliance_report",
          entityId: reportId,
          shipmentId,
          action: "generated",
          summary: `Compliance report v${nextVersion} generated`,
          newValues: {
            reportVersion: nextVersion,
            readinessStatus: built.readinessStatus,
            contentChecksum: built.contentChecksum,
          },
          metadata: {
            findingsCount: built.snapshot.outstandingFindings.length,
          },
        });

        const created =
          await complianceReportPg.getComplianceReportPostgres(reportId);
        return {
          data: complianceReportPg.mapComplianceReportRecord(created!, {
            isHistorical: false,
          }),
          meta: { deduplicated: false },
        };
      }

      const shipmentExists = await database
        .select({ id: shipments.id })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .limit(1);
      if (!shipmentExists[0]) throw new HttpError(404, "Shipment not found");

      const existing = await database
        .select()
        .from(complianceReports)
        .where(eq(complianceReports.shipmentId, shipmentId))
        .orderBy(desc(complianceReports.reportVersion))
        .limit(1);

      const nextVersion = (existing[0]?.reportVersion ?? 0) + 1;
      const reportId = createId();
      const built = await buildSnapshot({
        shipmentId,
        reportId,
        reportVersion: nextVersion,
        notes: parsed.notes,
      });

      if (
        !parsed.forceNewVersion &&
        existing[0] &&
        existing[0].contentChecksum === built.contentChecksum
      ) {
        return {
          data: mapRecord(existing[0], { isHistorical: false }),
          meta: { deduplicated: true },
        };
      }

      const now = new Date();
      // Keep snapshot reportId/version consistent with stored row.
      built.snapshot.reportInformation.reportId = reportId;
      built.snapshot.reportInformation.reportVersion = nextVersion;
      built.snapshot.reportInformation.generatedAt = now.toISOString();

      await database.insert(complianceReports).values({
        id: reportId,
        shipmentId,
        reportVersion: nextVersion,
        readinessStatus: built.readinessStatus,
        contentChecksum: built.contentChecksum,
        snapshotJson: JSON.stringify(built.snapshot),
        notes: parsed.notes ?? null,
        generatedAt: now,
        createdAt: now,
      });

      await recordAuditEvent({
        entityType: "compliance_report",
        entityId: reportId,
        shipmentId,
        action: "generated",
        summary: `Compliance report v${nextVersion} generated`,
        newValues: {
          reportVersion: nextVersion,
          readinessStatus: built.readinessStatus,
          contentChecksum: built.contentChecksum,
        },
        metadata: {
          findingsCount: built.snapshot.outstandingFindings.length,
        },
      }, database);

      const created = await database
        .select()
        .from(complianceReports)
        .where(eq(complianceReports.id, reportId))
        .limit(1);

      return {
        data: mapRecord(created[0]!, { isHistorical: false }),
        meta: { deduplicated: false },
      };
    },
  };
}

export const complianceReportService = createComplianceReportService();
