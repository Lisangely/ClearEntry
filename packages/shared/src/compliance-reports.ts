import { z } from "zod";

export const REPORT_READINESS_STATUSES = [
  "complete_internal_review",
  "pending_review",
  "missing_information",
  "unresolved_findings",
  "calculation_incomplete",
] as const;
export const reportReadinessStatusSchema = z.enum(REPORT_READINESS_STATUSES);
export type ReportReadinessStatus = z.infer<typeof reportReadinessStatusSchema>;

export const FINDING_SEVERITIES = ["low", "medium", "high"] as const;
export const findingSeveritySchema = z.enum(FINDING_SEVERITIES);
export type FindingSeverity = z.infer<typeof findingSeveritySchema>;

export const createComplianceReportSchema = z.object({
  notes: z.string().trim().max(2000).nullable().optional(),
  /** When true, force a new version even if snapshot content matches the latest. */
  forceNewVersion: z.boolean().optional().default(false),
});
export type CreateComplianceReportInput = z.infer<
  typeof createComplianceReportSchema
>;

export interface ComplianceFinding {
  findingType: string;
  entityType: string;
  entityLabel: string;
  description: string;
  severity: FindingSeverity;
  status: string;
  supportingReference: string | null;
  reviewNotes: string | null;
}

export interface ComplianceReportSnapshot {
  reportInformation: {
    reportId: string;
    shipmentReference: string;
    companyName: string;
    generatedAt: string;
    reportVersion: number;
    overallReviewStatus: ReportReadinessStatus;
    overallReviewStatusLabel: string;
    disclaimer: string;
  };
  shipmentOverview: {
    reference: string;
    companyName: string;
    companyCode: string;
    supplier: string | null;
    consignee: string | null;
    originCountry: string;
    destinationCountry: string;
    transportationMode: string;
    estimatedDeparture: string | null;
    estimatedArrival: string | null;
    billOfLadingNumber: string | null;
    containerNumber: string | null;
    shipmentStatus: string;
    currency: string;
  };
  productSummary: {
    products: Array<{
      sku: string;
      description: string;
      htsCode: string | null;
      countryOfOrigin: string;
      quantity: number;
      unitPrice: number;
      declaredProductValue: number;
    }>;
    totalQuantity: number;
    totalDeclaredValue: number;
    currency: string;
    note: string;
  };
  documentSummary: {
    documents: Array<{
      filename: string;
      documentType: string;
      uploadedAt: string;
      extractionStatus: string;
      reviewStatus: string;
    }>;
  };
  documentMatching: {
    available: boolean;
    comparedDocuments: string | null;
    matchedLines: number;
    quantityMismatches: number;
    missingProducts: number;
    descriptionMismatches: number;
    outstandingDiscrepancies: number;
    resolvedFindings: number;
    statusLabel: string;
  };
  htsClassificationReview: {
    products: Array<{
      sku: string;
      htsCode: string | null;
      officialDescription: string | null;
      editionLabel: string | null;
      validationStatus: string;
      reviewStatus: string;
      reviewNotes: string | null;
    }>;
    statusLabel: string;
  };
  dutyEstimation: {
    products: Array<{
      sku: string;
      htsCode: string;
      customsValue: number | null;
      baseDutyRate: string | null;
      estimatedBaseDuty: number | null;
      verifiedAdditionalDuties: number | null;
      unresolvedAdditionalMeasures: boolean;
      calculationStatus: string;
      editionLabel: string | null;
      entryDate: string | null;
    }>;
    estimateLabel: string;
    estimatedBaseDutyTotal: number | null;
    currency: string;
  };
  additionalTariffsAndAdcvd: {
    products: Array<{
      sku: string;
      additionalTariffStatus: string;
      adcvdStatus: string;
      potentialChapter99Count: number;
      potentialAdcvdCases: number;
      unresolvedFindings: number;
      sourceReferences: string[];
    }>;
    statusLabel: string;
  };
  outstandingFindings: ComplianceFinding[];
  finalReviewSummary: {
    completedReviews: string[];
    pendingReviews: string[];
    unresolvedFindingsCount: number;
    incompleteCalculations: string[];
    missingInformation: string[];
    readinessStatus: ReportReadinessStatus;
    readinessLabel: string;
  };
  sourceVersions: {
    htsEditionId: string | null;
    htsEditionLabel: string | null;
    productCount: number;
    documentCount: number;
    contentChecksum: string;
  };
}

export interface ComplianceReportRecord {
  id: string;
  shipmentId: string;
  reportVersion: number;
  readinessStatus: ReportReadinessStatus;
  generatedAt: string;
  contentChecksum: string;
  isHistorical: boolean;
  notes: string | null;
  snapshot: ComplianceReportSnapshot;
  createdAt: string;
}

export interface ComplianceReportListItem {
  id: string;
  shipmentId: string;
  reportVersion: number;
  readinessStatus: ReportReadinessStatus;
  generatedAt: string;
  contentChecksum: string;
  isHistorical: boolean;
  notes: string | null;
}

export interface ComplianceReportResponse {
  data: ComplianceReportRecord;
}

export interface ComplianceReportListResponse {
  data: ComplianceReportListItem[];
  meta: {
    latestReportId: string | null;
  };
}

export const COMPLIANCE_REPORT_DISCLAIMER =
  "This ClearEntry compliance report is an internal workflow summary based on data stored in the application. It is not an official customs ruling, entry filing, or legal certification of import compliance. Incomplete, pending, or unresolved items must be reviewed before customs decisions.";

export function reportReadinessLabel(status: ReportReadinessStatus) {
  switch (status) {
    case "complete_internal_review":
      return "Complete Internal Review";
    case "pending_review":
      return "Pending Review";
    case "missing_information":
      return "Missing Information";
    case "unresolved_findings":
      return "Unresolved Findings";
    case "calculation_incomplete":
      return "Calculation Incomplete";
    default:
      return status;
  }
}
