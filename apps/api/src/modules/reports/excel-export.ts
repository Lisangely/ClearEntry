import * as XLSX from "xlsx";
import type { ComplianceReportSnapshot } from "@clearentry/shared";

/** Prevent spreadsheet formula injection from user-controlled text. */
export function sanitizeSpreadsheetCell(value: unknown): string | number | boolean | null {
  if (value == null) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  const text = String(value);
  if (/^[=+\-@]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

function sheetFromRows(rows: Array<Record<string, unknown>>) {
  const safe = rows.map((row) => {
    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      next[key] = sanitizeSpreadsheetCell(value);
    }
    return next;
  });
  return XLSX.utils.json_to_sheet(safe.length > 0 ? safe : [{ Notice: "No data" }]);
}

export function buildComplianceReportExcel(
  snapshot: ComplianceReportSnapshot,
): Buffer {
  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows([
      {
        ReportId: snapshot.reportInformation.reportId,
        ShipmentReference: snapshot.reportInformation.shipmentReference,
        Company: snapshot.reportInformation.companyName,
        GeneratedAt: snapshot.reportInformation.generatedAt,
        Version: snapshot.reportInformation.reportVersion,
        Readiness: snapshot.reportInformation.overallReviewStatusLabel,
        Reference: snapshot.shipmentOverview.reference,
        Supplier: snapshot.shipmentOverview.supplier,
        Consignee: snapshot.shipmentOverview.consignee,
        Origin: snapshot.shipmentOverview.originCountry,
        Destination: snapshot.shipmentOverview.destinationCountry,
        Mode: snapshot.shipmentOverview.transportationMode,
        Status: snapshot.shipmentOverview.shipmentStatus,
        Currency: snapshot.shipmentOverview.currency,
        Disclaimer: snapshot.reportInformation.disclaimer,
      },
    ]),
    "Shipment Overview",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows(
      snapshot.productSummary.products.map((product) => ({
        SKU: product.sku,
        Description: product.description,
        HTSCode: product.htsCode,
        CountryOfOrigin: product.countryOfOrigin,
        Quantity: product.quantity,
        UnitPrice: product.unitPrice,
        DeclaredProductValue: product.declaredProductValue,
      })),
    ),
    "Products",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows(
      snapshot.documentSummary.documents.map((document) => ({
        Filename: document.filename,
        DocumentType: document.documentType,
        UploadedAt: document.uploadedAt,
        ExtractionStatus: document.extractionStatus,
        ReviewStatus: document.reviewStatus,
      })),
    ),
    "Documents",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows([
      {
        Available: snapshot.documentMatching.available,
        Status: snapshot.documentMatching.statusLabel,
        ComparedDocuments: snapshot.documentMatching.comparedDocuments,
        MatchedLines: snapshot.documentMatching.matchedLines,
        QuantityMismatches: snapshot.documentMatching.quantityMismatches,
        MissingProducts: snapshot.documentMatching.missingProducts,
        DescriptionMismatches: snapshot.documentMatching.descriptionMismatches,
        OutstandingDiscrepancies:
          snapshot.documentMatching.outstandingDiscrepancies,
        ResolvedFindings: snapshot.documentMatching.resolvedFindings,
      },
    ]),
    "Document Comparisons",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows(
      snapshot.htsClassificationReview.products.map((product) => ({
        SKU: product.sku,
        HTSCode: product.htsCode,
        OfficialDescription: product.officialDescription,
        Edition: product.editionLabel,
        ValidationStatus: product.validationStatus,
        ReviewStatus: product.reviewStatus,
        Notes: product.reviewNotes,
      })),
    ),
    "HTS Review",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows(
      snapshot.dutyEstimation.products.map((product) => ({
        SKU: product.sku,
        HTSCode: product.htsCode,
        CustomsValue: product.customsValue,
        BaseDutyRate: product.baseDutyRate,
        EstimatedBaseDuty: product.estimatedBaseDuty,
        VerifiedAdditionalDuties: product.verifiedAdditionalDuties,
        UnresolvedAdditionalMeasures: product.unresolvedAdditionalMeasures,
        CalculationStatus: product.calculationStatus,
        Edition: product.editionLabel,
        EntryDate: product.entryDate,
      })),
    ),
    "Duty Estimates",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows(
      snapshot.additionalTariffsAndAdcvd.products.map((product) => ({
        SKU: product.sku,
        AdditionalTariffStatus: product.additionalTariffStatus,
        Chapter99Count: product.potentialChapter99Count,
        UnresolvedFindings: product.unresolvedFindings,
        SourceReferences: product.sourceReferences.join(" | "),
      })),
    ),
    "Additional Tariffs",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows(
      snapshot.additionalTariffsAndAdcvd.products.map((product) => ({
        SKU: product.sku,
        AdcvdStatus: product.adcvdStatus,
        PotentialAdcvdCases: product.potentialAdcvdCases,
        SourceReferences: product.sourceReferences.join(" | "),
      })),
    ),
    "ADCVD Review",
  );

  XLSX.utils.book_append_sheet(
    workbook,
    sheetFromRows(
      snapshot.outstandingFindings.map((finding) => ({
        FindingType: finding.findingType,
        EntityType: finding.entityType,
        Entity: finding.entityLabel,
        Description: finding.description,
        Severity: finding.severity,
        Status: finding.status,
        SupportingReference: finding.supportingReference,
        ReviewNotes: finding.reviewNotes,
      })),
    ),
    "Compliance Findings",
  );

  return Buffer.from(
    XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as ArrayBuffer,
  );
}
