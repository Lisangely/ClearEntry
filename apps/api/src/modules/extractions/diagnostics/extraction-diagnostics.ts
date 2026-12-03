import type { SourceLocation } from "../parsers/source-location.js";
import {
  KNOWN_PIPELINE_FAILURE_MODES,
  EXTRACTION_PIPELINE_STAGES,
  type PipelineFailureMode,
} from "./pipeline-audit.js";

export interface OcrPageDiagnostic {
  pageNumber: number;
  width?: number;
  height?: number;
  preprocessVariant?: string;
  psm?: string | number;
  meanConfidence?: number;
  wordCount?: number;
  usableTextChars?: number;
  warnings?: string[];
}

export interface FieldCandidateDiagnostic {
  value: string;
  confidence: number;
  accepted: boolean;
  rejectReason?: string;
  location?: SourceLocation;
  labelMatched?: string;
}

export interface FieldDiagnostic {
  fieldPath: string;
  value: string | null;
  confidence: number;
  status: "found" | "missing" | "low_confidence" | "recovered";
  candidates: FieldCandidateDiagnostic[];
  recoveryAttempted?: boolean;
  recoverySource?: string;
}

export interface TableDiagnostic {
  pageNumber?: number;
  detected: boolean;
  headerAliasesMatched: string[];
  rowCount: number;
  rejectedRowSamples: string[];
  warnings: string[];
}

export interface ExtractionDiagnosticsReport {
  generatedAt: string;
  extractionId: string;
  documentId: string;
  documentType: string | null;
  provider: string | null;
  stages: typeof EXTRACTION_PIPELINE_STAGES;
  knownFailureModes: PipelineFailureMode[];
  ocrPages: OcrPageDiagnostic[];
  fields: FieldDiagnostic[];
  tables: TableDiagnostic[];
  warnings: string[];
  quality?: {
    score: number;
    missingRequired: string[];
    lowConfidenceFields: string[];
    needsReview: boolean;
  };
}

export function buildExtractionDiagnosticsReport(input: {
  extractionId: string;
  documentId: string;
  documentType: string | null;
  provider: string | null;
  ocrPages?: OcrPageDiagnostic[];
  fields?: FieldDiagnostic[];
  tables?: TableDiagnostic[];
  warnings?: string[];
  quality?: ExtractionDiagnosticsReport["quality"];
}): ExtractionDiagnosticsReport {
  return {
    generatedAt: new Date().toISOString(),
    extractionId: input.extractionId,
    documentId: input.documentId,
    documentType: input.documentType,
    provider: input.provider,
    stages: EXTRACTION_PIPELINE_STAGES,
    knownFailureModes: KNOWN_PIPELINE_FAILURE_MODES,
    ocrPages: input.ocrPages ?? [],
    fields: input.fields ?? [],
    tables: input.tables ?? [],
    warnings: input.warnings ?? [],
    quality: input.quality,
  };
}

/** Persist-friendly subset stored on extraction.warnings when diagnostics enabled. */
export function summarizeDiagnosticsForWarnings(
  report: ExtractionDiagnosticsReport,
): string[] {
  const lines: string[] = [
    `diagnostics:v1 fields=${report.fields.length} tables=${report.tables.length} ocrPages=${report.ocrPages.length}`,
  ];
  for (const f of report.fields.filter((x) => x.status === "missing").slice(0, 12)) {
    lines.push(`missing_field:${f.fieldPath}`);
  }
  for (const t of report.tables.filter((x) => !x.detected || x.rowCount === 0).slice(0, 4)) {
    lines.push(
      `table_weak:rows=${t.rowCount}:headers=${t.headerAliasesMatched.join("|") || "none"}`,
    );
  }
  return lines;
}
