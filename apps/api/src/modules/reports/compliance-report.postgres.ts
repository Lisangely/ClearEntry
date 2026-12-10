import { createHash } from "node:crypto";
import {
  COMPLIANCE_REPORT_DISCLAIMER,
  fromMinorUnits,
  reportReadinessLabel,
  type ComplianceFinding,
  type ComplianceReportRecord,
  type ComplianceReportSnapshot,
  type ReportReadinessStatus,
} from "@clearentry/shared";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { getActiveOrLatestHtsEditionPostgres } from "../hts/hts.postgres";
import { getAutoApprovalForProduct } from "../hts/hts-auto-approval.store";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(requireEpochMs(value)).toISOString();
}

function toDateOnly(value: Date | number | string | null | undefined) {
  const iso = toIso(value);
  return iso ? iso.slice(0, 10) : null;
}

function checksumOf(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

type ComplianceReportRow = {
  id: string;
  shipment_id: string;
  report_version: number | string;
  readiness_status: string;
  content_checksum: string;
  snapshot_json: string;
  notes: string | null;
  generated_at: number | string;
  created_at: number | string;
};

export function mapComplianceReportRecord(
  row: ComplianceReportRow,
  options?: { isHistorical?: boolean },
): ComplianceReportRecord {
  const snapshot = JSON.parse(row.snapshot_json) as ComplianceReportSnapshot;
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    reportVersion: Number(row.report_version),
    readinessStatus: row.readiness_status as ReportReadinessStatus,
    generatedAt: toIso(row.generated_at) ?? new Date(0).toISOString(),
    contentChecksum: row.content_checksum,
    isHistorical: Boolean(options?.isHistorical),
    notes: row.notes,
    snapshot,
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
  };
}

export async function shipmentExistsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  return Boolean(result.rows[0]);
}

export async function getShipmentWithCompanyPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    shipment_id: string;
    reference: string;
    supplier: string | null;
    consignee: string | null;
    origin_country: string | null;
    destination_country: string | null;
    transportation_mode: string | null;
    estimated_departure: number | string | null;
    estimated_arrival: number | string | null;
    bill_of_lading_number: string | null;
    container_number: string | null;
    status: string;
    currency: string;
    updated_at: number | string;
    company_name: string;
    company_code: string;
  }>(
    `SELECT s.id AS shipment_id, s.reference, s.supplier, s.consignee,
            s.origin_country, s.destination_country, s.transportation_mode,
            s.estimated_departure, s.estimated_arrival, s.bill_of_lading_number,
            s.container_number, s.status, s.currency, s.updated_at,
            c.name AS company_name, c.code AS company_code
     FROM shipments s
     INNER JOIN companies c ON c.id = s.company_id
     WHERE s.id = $1
     LIMIT 1`,
    [shipmentId],
  );
  return result.rows[0] ?? null;
}

export type ComplianceProductRow = {
  id: string;
  sku: string;
  description: string;
  hts_code: string | null;
  country_of_origin: string;
  quantity: number | string;
  unit_price: number | string;
  updated_at: number | string;
};

export async function listComplianceProductsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ComplianceProductRow>(
    `SELECT id, sku, description, hts_code, country_of_origin, quantity, unit_price, updated_at
     FROM products WHERE shipment_id = $1 ORDER BY sku`,
    [shipmentId],
  );
  return result.rows;
}

export async function listComplianceDocumentsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    original_filename: string;
    document_type: string;
    uploaded_at: number | string;
  }>(
    `SELECT id, original_filename, document_type, uploaded_at
     FROM documents WHERE shipment_id = $1 ORDER BY uploaded_at DESC`,
    [shipmentId],
  );
  return result.rows;
}

export async function getLatestDocumentExtractionPostgres(documentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ status: string }>(
    `SELECT status FROM document_extractions
     WHERE document_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [documentId],
  );
  return result.rows[0] ?? null;
}

export async function getLatestDocumentComparisonPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM document_comparisons
     WHERE shipment_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [shipmentId],
  );
  return result.rows[0] ?? null;
}

export async function listComparisonResultsPostgres(comparisonId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    match_status: string;
    discrepancy_codes_json: string | null;
    review_status: string;
  }>(
    `SELECT match_status, discrepancy_codes_json, review_status
     FROM document_comparison_results WHERE comparison_id = $1`,
    [comparisonId],
  );
  return result.rows;
}

export async function getLatestHtsReviewPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    validation_status: string;
    review_status: string;
    review_notes: string | null;
  }>(
    `SELECT validation_status, review_status, review_notes
     FROM hts_classification_reviews
     WHERE product_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function getHtsCodeDescriptionPostgres(
  editionId: string,
  normalizedCode: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ description: string }>(
    `SELECT description FROM hts_codes
     WHERE edition_id = $1 AND normalized_code = $2 LIMIT 1`,
    [editionId, normalizedCode],
  );
  return result.rows[0]?.description ?? null;
}

export async function getLatestDutyEstimatePostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    hts_code: string;
    customs_value: number | string;
    general_rate_raw: string | null;
    base_duty_amount: number | string | null;
    calculation_status: string;
    hts_edition_label: string | null;
    entry_date: string | null;
    additional_duty_status: string;
    estimated_total_duty: number | string | null;
  }>(
    `SELECT hts_code, customs_value, general_rate_raw, base_duty_amount,
            calculation_status, hts_edition_label, entry_date,
            additional_duty_status, estimated_total_duty
     FROM duty_estimates
     WHERE product_id = $1 AND superseded_by_id IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function listProductTariffReviewsPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    applicability_status: string;
    evidence_reference: string | null;
    notes: string | null;
  }>(
    `SELECT applicability_status, evidence_reference, notes
     FROM product_tariff_reviews
     WHERE product_id = $1 AND superseded_by_id IS NULL`,
    [productId],
  );
  return result.rows;
}

export async function listProductAdcvdReviewsPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    scope_review_status: string;
    supporting_evidence: string | null;
  }>(
    `SELECT scope_review_status, supporting_evidence
     FROM product_adcvd_reviews
     WHERE product_id = $1 AND superseded_by_id IS NULL`,
    [productId],
  );
  return result.rows;
}

export async function listComplianceReportsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ComplianceReportRow>(
    `SELECT * FROM compliance_reports
     WHERE shipment_id = $1 ORDER BY report_version DESC`,
    [shipmentId],
  );
  return result.rows;
}

export async function getComplianceReportPostgres(reportId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ComplianceReportRow>(
    `SELECT * FROM compliance_reports WHERE id = $1 LIMIT 1`,
    [reportId],
  );
  return result.rows[0] ?? null;
}

export async function insertComplianceReportPostgres(input: {
  id: string;
  shipmentId: string;
  reportVersion: number;
  readinessStatus: ReportReadinessStatus;
  contentChecksum: string;
  snapshotJson: string;
  notes: string | null;
  generatedAt: Date;
  createdAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO compliance_reports (
      id, shipment_id, report_version, readiness_status, content_checksum,
      snapshot_json, notes, generated_at, created_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      input.id,
      input.shipmentId,
      input.reportVersion,
      input.readinessStatus,
      input.contentChecksum,
      input.snapshotJson,
      input.notes,
      input.generatedAt.getTime(),
      input.createdAt.getTime(),
    ],
  );
}

export async function buildComplianceSnapshotPostgres(input: {
  shipmentId: string;
  reportId: string;
  reportVersion: number;
  notes?: string | null;
}): Promise<{
  snapshot: ComplianceReportSnapshot;
  readinessStatus: ReportReadinessStatus;
  contentChecksum: string;
}> {
  const row = await getShipmentWithCompanyPostgres(input.shipmentId);
  if (!row) throw new HttpError(404, "Shipment not found");

  const edition = await getActiveOrLatestHtsEditionPostgres();
  const productRows = await listComplianceProductsPostgres(input.shipmentId);
  const documentRows = await listComplianceDocumentsPostgres(input.shipmentId);

  const findings: ComplianceFinding[] = [];
  const pendingReviews: string[] = [];
  const completedReviews: string[] = [];
  const incompleteCalculations: string[] = [];
  const missingInformation: string[] = [];

  const productSummaryRows = productRows.map((product) => {
    const unitPrice = fromMinorUnits(Number(product.unit_price));
    const declaredProductValue = Number(product.quantity) * unitPrice;
    return {
      sku: product.sku,
      description: product.description,
      htsCode: product.hts_code,
      countryOfOrigin: product.country_of_origin,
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
      entityLabel: row.reference,
      description: "Shipment has no product lines.",
      severity: "high",
      status: "open",
      supportingReference: null,
      reviewNotes: null,
    });
  }

  const documentSummary = [];
  for (const document of documentRows) {
    const extraction = await getLatestDocumentExtractionPostgres(document.id);
    const extractionStatus = extraction?.status ?? "Not Reviewed";
    const reviewStatus = extraction
      ? extraction.status === "approved"
        ? "Approved"
        : extraction.status === "rejected"
          ? "Rejected"
          : extraction.status
      : "Not Reviewed";
    documentSummary.push({
      filename: document.original_filename,
      documentType: document.document_type,
      uploadedAt: toIso(document.uploaded_at) ?? "",
      extractionStatus,
      reviewStatus,
    });
    if (!extraction) {
      pendingReviews.push(
        `Document extraction pending: ${document.original_filename}`,
      );
    } else if (extraction.status !== "approved") {
      pendingReviews.push(
        `Document extraction not approved: ${document.original_filename}`,
      );
    } else {
      completedReviews.push(
        `Document approved: ${document.original_filename}`,
      );
    }
  }
  if (documentRows.length === 0) {
    missingInformation.push("No documents uploaded");
  }

  const comparison = await getLatestDocumentComparisonPostgres(input.shipmentId);
  let matchedLines = 0;
  let quantityMismatches = 0;
  let missingProducts = 0;
  let descriptionMismatches = 0;
  let outstandingDiscrepancies = 0;
  let resolvedFindings = 0;
  let comparedDocuments: string | null = null;

  if (comparison) {
    const resultRows = await listComparisonResultsPostgres(comparison.id);
    for (const result of resultRows) {
      if (result.match_status === "matched") matchedLines += 1;
      if (result.match_status === "mismatch") quantityMismatches += 1;
      if (result.match_status === "missing") missingProducts += 1;
      if (
        result.discrepancy_codes_json?.toLowerCase().includes("description") ||
        result.match_status === "requires_review"
      ) {
        descriptionMismatches += 1;
      }
      if (result.review_status === "resolved") resolvedFindings += 1;
      else if (result.match_status !== "matched") outstandingDiscrepancies += 1;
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

  const htsProducts = [];
  let htsPending = 0;
  for (const product of productRows) {
    const review = await getLatestHtsReviewPostgres(product.id);
    let officialDescription: string | null = null;
    if (edition && product.hts_code) {
      const digits = product.hts_code.replace(/[^\d]/g, "");
      if (digits) {
        officialDescription = await getHtsCodeDescriptionPostgres(
          edition.id,
          digits,
        );
      }
    }
    const validationStatus =
      review?.validation_status ??
      (product.hts_code ? "Not Reviewed" : "missing_hts_code");
    const reviewStatus = review?.review_status ?? "Not Reviewed";
    const autoApproval = await getAutoApprovalForProduct(product.id);
    const autoApproved = autoApproval?.validationStatus === "auto_approved";
    if (!autoApproved && (!review || review.review_status !== "confirmed")) {
      htsPending += 1;
      findings.push({
        findingType: "hts_classification_pending",
        entityType: "product",
        entityLabel: product.sku,
        description: "HTS Classification Review Pending",
        severity: "medium",
        status: "open",
        supportingReference: product.hts_code,
        reviewNotes: review?.review_notes ?? null,
      });
    }
    htsProducts.push({
      sku: product.sku,
      htsCode: product.hts_code,
      officialDescription,
      editionLabel: edition?.editionLabel ?? null,
      validationStatus,
      reviewStatus,
      reviewNotes: review?.review_notes ?? null,
    });
  }
  if (htsPending === 0 && productRows.length > 0) {
    completedReviews.push("HTS classifications confirmed");
  } else if (productRows.length > 0) {
    pendingReviews.push("HTS Classification Review Pending");
  }

  const dutyProducts = [];
  let dutyBaseTotal = 0;
  let hasDutyBase = false;
  let dutyIncomplete = 0;
  for (const product of productRows) {
    const duty = await getLatestDutyEstimatePostgres(product.id);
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
        htsCode: product.hts_code ?? "—",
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
    const base =
      duty.base_duty_amount == null
        ? null
        : fromMinorUnits(Number(duty.base_duty_amount));
    if (base != null) {
      dutyBaseTotal += base;
      hasDutyBase = true;
    }
    const unresolvedAdditional =
      duty.additional_duty_status !== "complete" ||
      duty.estimated_total_duty == null;
    if (
      duty.calculation_status !== "approved_estimate" &&
      duty.calculation_status !== "reviewed"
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
        supportingReference: duty.hts_code,
        reviewNotes: null,
      });
    }
    dutyProducts.push({
      sku: product.sku,
      htsCode: duty.hts_code,
      customsValue: fromMinorUnits(Number(duty.customs_value)),
      baseDutyRate: duty.general_rate_raw,
      estimatedBaseDuty: base,
      verifiedAdditionalDuties: null,
      unresolvedAdditionalMeasures: unresolvedAdditional,
      calculationStatus: duty.calculation_status,
      editionLabel: duty.hts_edition_label,
      entryDate: duty.entry_date,
    });
  }

  const additionalRows = [];
  let unresolvedTrade = 0;
  for (const product of productRows) {
    const tariffReviews = await listProductTariffReviewsPostgres(product.id);
    const adcvdReviews = await listProductAdcvdReviewsPostgres(product.id);
    const unresolvedFindings =
      tariffReviews.filter(
        (item) =>
          item.applicability_status !== "applicable_verified" &&
          item.applicability_status !== "not_applicable_verified",
      ).length +
      adcvdReviews.filter(
        (item) =>
          item.scope_review_status !== "out_of_scope_confirmed" &&
          item.scope_review_status !== "in_scope_confirmed",
      ).length;
    if (
      unresolvedFindings > 0 ||
      (tariffReviews.length === 0 && adcvdReviews.length === 0)
    ) {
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
        .map((item) => item.evidence_reference)
        .filter((value): value is string => Boolean(value)),
      ...adcvdReviews
        .map((item) => item.supporting_evidence)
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
                (item) => item.scope_review_status === "potential_exposure",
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
    shipmentUpdatedAt: toIso(row.updated_at),
    productIds: productRows.map(
      (item) => `${item.id}:${toIso(item.updated_at)}`,
    ),
    documentIds: documentRows.map((item) => item.id),
    comparisonId: comparison?.id ?? null,
    htsEditionId: edition?.id ?? null,
    dutyIds: dutyProducts.map(
      (item) =>
        `${item.sku}:${item.calculationStatus}:${item.estimatedBaseDuty}`,
    ),
    findings: findings.map((item) => `${item.findingType}:${item.entityLabel}`),
    readinessStatus,
    notes: input.notes ?? null,
  };
  const contentChecksum = checksumOf(contentBody);

  const snapshot: ComplianceReportSnapshot = {
    reportInformation: {
      reportId: input.reportId,
      shipmentReference: row.reference,
      companyName: row.company_name,
      generatedAt,
      reportVersion: input.reportVersion,
      overallReviewStatus: readinessStatus,
      overallReviewStatusLabel: reportReadinessLabel(readinessStatus),
      disclaimer: COMPLIANCE_REPORT_DISCLAIMER,
    },
    shipmentOverview: {
      reference: row.reference,
      companyName: row.company_name,
      companyCode: row.company_code,
      supplier: row.supplier,
      consignee: row.consignee,
      originCountry: row.origin_country ?? "",
      destinationCountry: row.destination_country ?? "",
      transportationMode: row.transportation_mode ?? "",
      estimatedDeparture: toDateOnly(row.estimated_departure),
      estimatedArrival: toDateOnly(row.estimated_arrival),
      billOfLadingNumber: row.bill_of_lading_number,
      containerNumber: row.container_number,
      shipmentStatus: row.status,
      currency: row.currency,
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
      currency: row.currency,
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
      currency: row.currency,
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
