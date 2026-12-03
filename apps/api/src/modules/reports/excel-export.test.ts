import { describe, expect, it } from "vitest";
import type { ComplianceReportSnapshot } from "@clearentry/shared";
import { COMPLIANCE_REPORT_DISCLAIMER } from "@clearentry/shared";
import * as XLSX from "xlsx";
import {
  buildComplianceReportExcel,
  sanitizeSpreadsheetCell,
} from "./excel-export";

function sampleSnapshot(): ComplianceReportSnapshot {
  return {
    reportInformation: {
      reportId: "r1",
      shipmentReference: "SHP-1",
      companyName: "Acme",
      generatedAt: "2026-11-12T00:00:00.000Z",
      reportVersion: 1,
      overallReviewStatus: "pending_review",
      overallReviewStatusLabel: "Pending Review",
      disclaimer: COMPLIANCE_REPORT_DISCLAIMER,
    },
    shipmentOverview: {
      reference: "SHP-1",
      companyName: "Acme",
      companyCode: "ACME",
      supplier: "=CMD()",
      consignee: null,
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      estimatedDeparture: null,
      estimatedArrival: null,
      billOfLadingNumber: null,
      containerNumber: null,
      shipmentStatus: "draft",
      currency: "USD",
    },
    productSummary: {
      products: [
        {
          sku: "A1",
          description: "Widget",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 2,
          unitPrice: 10.5,
          declaredProductValue: 21,
        },
      ],
      totalQuantity: 2,
      totalDeclaredValue: 21,
      currency: "USD",
      note: "note",
    },
    documentSummary: { documents: [] },
    documentMatching: {
      available: false,
      comparedDocuments: null,
      matchedLines: 0,
      quantityMismatches: 0,
      missingProducts: 0,
      descriptionMismatches: 0,
      outstandingDiscrepancies: 0,
      resolvedFindings: 0,
      statusLabel: "Not Reviewed",
    },
    htsClassificationReview: { products: [], statusLabel: "Not Reviewed" },
    dutyEstimation: {
      products: [],
      estimateLabel: "Partial Estimate — Additional Review Required",
      estimatedBaseDutyTotal: null,
      currency: "USD",
    },
    additionalTariffsAndAdcvd: {
      products: [],
      statusLabel: "Not Reviewed",
    },
    outstandingFindings: [],
    finalReviewSummary: {
      completedReviews: [],
      pendingReviews: [],
      unresolvedFindingsCount: 0,
      incompleteCalculations: [],
      missingInformation: [],
      readinessStatus: "pending_review",
      readinessLabel: "Pending Review",
    },
    sourceVersions: {
      htsEditionId: null,
      htsEditionLabel: null,
      productCount: 1,
      documentCount: 0,
      contentChecksum: "abc",
    },
  };
}

describe("excel export helpers", () => {
  it("prevents formula injection", () => {
    expect(sanitizeSpreadsheetCell("=1+1")).toBe("'=1+1");
    expect(sanitizeSpreadsheetCell("+cmd")).toBe("'+cmd");
    expect(sanitizeSpreadsheetCell(21)).toBe(21);
  });

  it("writes numeric product values as numbers", () => {
    const buffer = buildComplianceReportExcel(sampleSnapshot());
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const sheet = workbook.Sheets["Products"];
    expect(sheet).toBeTruthy();
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet!);
    expect(rows[0]?.Quantity).toBe(2);
    expect(rows[0]?.UnitPrice).toBe(10.5);
    expect(rows[0]?.DeclaredProductValue).toBe(21);
  });
});
