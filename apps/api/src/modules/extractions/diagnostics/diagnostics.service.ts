import { eq } from "drizzle-orm";
import type { Database } from "../../../database/client";
import { db as defaultDb } from "../../../database/client";
import { isPostgresProvider } from "../../../database/postgres/pool";
import { documentExtractions } from "../../../database/schema/document-extractions";
import { documentOcrPages } from "../../../database/schema/document-ocr-pages";
import { documents } from "../../../database/schema/documents";
import { HttpError } from "../../../lib/http-error";
import { env } from "../../../config";
import { evaluateExtractionQuality } from "../quality/extraction-quality";
import { recoverMissingFields } from "../parsers/missing-field-recovery";
import {
  buildExtractionDiagnosticsReport,
  type FieldDiagnostic,
  type OcrPageDiagnostic,
  type TableDiagnostic,
} from "./extraction-diagnostics";
import {
  listOcrPagesForExtractionPostgres,
  loadDiagnosticsExtractionPostgres,
} from "./diagnostics.postgres";

function parseJsonArray<T>(raw: string | null | undefined, fallback: T[]): T[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

type DiagnosticsExtraction = {
  id: string;
  documentId: string;
  provider: string;
  missingFieldsJson: string;
  warningsJson: string;
  errorsJson: string;
  originalInvoiceJson: string | null;
  textExtractionMethod: string | null;
  rawTextExcerpt: string | null;
};

type DiagnosticsDocument = {
  id: string;
  documentType: string;
  originalFilename: string;
};

type DiagnosticsOcrPage = {
  pageNumber: number;
  pageWidth: number | null;
  pageHeight: number | null;
  preprocessAppliedJson: string;
  meanConfidence: number | null;
  segmentsJson: string;
  extractedText: string | null;
  warningsJson: string;
  extractionMethod: string | null;
};

export function createDiagnosticsService(database: Database = defaultDb) {
  function assertDiagnosticsEnabled() {
    if (!env.extractionDiagnostics) {
      throw new HttpError(
        404,
        "Extraction diagnostics are disabled. Set EXTRACTION_DIAGNOSTICS=true for local development.",
      );
    }
  }

  async function loadExtractionBundle(extractionId: string): Promise<{
    extraction: DiagnosticsExtraction;
    document: DiagnosticsDocument;
    ocrPages: DiagnosticsOcrPage[];
  }> {
    if (isPostgresProvider()) {
      const row = await loadDiagnosticsExtractionPostgres(extractionId);
      if (!row) throw new HttpError(404, "Extraction not found");
      const ocrPages = await listOcrPagesForExtractionPostgres(extractionId);
      return {
        extraction: row.extraction,
        document: row.document,
        ocrPages,
      };
    }

    const rows = await database
      .select({
        extraction: documentExtractions,
        document: {
          id: documents.id,
          documentType: documents.documentType,
          originalFilename: documents.originalFilename,
        },
      })
      .from(documentExtractions)
      .innerJoin(documents, eq(documents.id, documentExtractions.documentId))
      .where(eq(documentExtractions.id, extractionId))
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new HttpError(404, "Extraction not found");
    }

    const ocrRows = await database
      .select()
      .from(documentOcrPages)
      .where(eq(documentOcrPages.extractionId, extractionId));

    return {
      extraction: row.extraction,
      document: row.document,
      ocrPages: ocrRows.map((page) => ({
        pageNumber: page.pageNumber,
        pageWidth: page.pageWidth ?? null,
        pageHeight: page.pageHeight ?? null,
        preprocessAppliedJson: page.preprocessAppliedJson ?? "[]",
        meanConfidence: page.meanConfidence ?? null,
        segmentsJson: page.segmentsJson ?? "[]",
        extractedText: page.extractedText,
        warningsJson: page.warningsJson ?? "[]",
        extractionMethod: page.extractionMethod ?? null,
      })),
    };
  }

  return {
    async getExtractionDiagnostics(extractionId: string) {
      assertDiagnosticsEnabled();

      const { extraction, document, ocrPages: ocrRows } =
        await loadExtractionBundle(extractionId);

      const missingFields = parseJsonArray<string>(
        extraction.missingFieldsJson,
        [],
      );
      const warnings = parseJsonArray<{ code: string; message: string }>(
        extraction.warningsJson,
        [],
      );
      const errors = parseJsonArray<{ code: string; message: string }>(
        extraction.errorsJson,
        [],
      );

      let invoice: {
        fieldStatuses?: Record<string, string>;
        lines?: unknown[];
      } | null = null;
      try {
        invoice = extraction.originalInvoiceJson
          ? (JSON.parse(extraction.originalInvoiceJson) as typeof invoice)
          : null;
      } catch {
        invoice = null;
      }

      const ocrPages: OcrPageDiagnostic[] = ocrRows.map((page) => ({
        pageNumber: page.pageNumber,
        width: page.pageWidth ?? undefined,
        height: page.pageHeight ?? undefined,
        preprocessVariant: parseJsonArray<string>(
          page.preprocessAppliedJson,
          [],
        ).join(","),
        meanConfidence: page.meanConfidence ?? undefined,
        wordCount: parseJsonArray(page.segmentsJson, []).length,
        usableTextChars: (page.extractedText ?? "").replace(/\s+/g, "").length,
        warnings: parseJsonArray<string>(page.warningsJson, []),
      }));

      const fields: FieldDiagnostic[] = missingFields.map((fieldPath) => ({
        fieldPath,
        value: null,
        confidence: 0,
        status: "missing" as const,
        candidates: [],
      }));

      // Surface recovered / status fields from invoice snapshot when present.
      for (const [key, status] of Object.entries(invoice?.fieldStatuses ?? {})) {
        if (fields.some((f) => f.fieldPath === key)) continue;
        fields.push({
          fieldPath: key,
          value: null,
          confidence: 0,
          status:
            status === "missing"
              ? "missing"
              : status === "needs_review"
                ? "recovered"
                : "found",
          candidates: [],
        });
      }

      const tables: TableDiagnostic[] = [
        {
          detected: (invoice?.lines?.length ?? 0) > 0,
          headerAliasesMatched: [],
          rowCount: invoice?.lines?.length ?? 0,
          rejectedRowSamples: [],
          warnings: warnings
            .filter((w) => /table|column|line_/i.test(w.code))
            .map((w) => w.message),
        },
      ];

      const meanConfidences = ocrPages
        .map((p) => p.meanConfidence)
        .filter((v): v is number => typeof v === "number");
      const quality = evaluateExtractionQuality({
        documentType: document.documentType,
        missingFields,
        warnings: warnings.map((w) => ({
          code: w.code,
          message: w.message,
        })),
        errors: errors.map((e) => ({ code: e.code, message: e.message })),
        fieldStatuses: invoice?.fieldStatuses,
        lineCount: invoice?.lines?.length ?? 0,
        ocrMeanConfidence:
          meanConfidences.length > 0
            ? meanConfidences.reduce((a, b) => a + b, 0) / meanConfidences.length
            : null,
        hasSourceLocations: ocrPages.some((p) => (p.wordCount ?? 0) > 0),
        textExtractionMethod: extraction.textExtractionMethod,
      });

      const report = buildExtractionDiagnosticsReport({
        extractionId,
        documentId: document.id,
        documentType: document.documentType,
        provider: extraction.provider,
        ocrPages,
        fields,
        tables,
        warnings: [
          ...warnings.map((w) => `${w.code}: ${w.message}`),
          `document:${document.originalFilename}`,
        ],
        quality: {
          score: quality.completenessScore,
          missingRequired: quality.missingFields,
          lowConfidenceFields: quality.ambiguousFields,
          needsReview: quality.status !== "reliable",
        },
      });

      // Include OCR text only when diagnostics are explicitly enabled (dev).
      return {
        data: {
          ...report,
          ocrTextByPage: ocrRows.map((page) => ({
            pageNumber: page.pageNumber,
            text: page.extractedText,
            // Truncate very large pages in the response envelope.
            truncated: (page.extractedText?.length ?? 0) > 12_000,
          })),
          qualityDetail: quality,
        },
      };
    },

    /**
     * Targeted single-field recovery for the review UI "Retry Field Extraction".
     * Uses stored OCR/page text; does not re-run Tesseract unless no text exists.
     */
    async recoverField(extractionId: string, fieldPath: string) {
      const { extraction, ocrPages: ocrRows } =
        await loadExtractionBundle(extractionId);

      const textFromPages = ocrRows
        .slice()
        .sort((a, b) => a.pageNumber - b.pageNumber)
        .map((page) => page.extractedText ?? "")
        .filter(Boolean)
        .join("\n\n");
      const text = textFromPages || extraction.rawTextExcerpt || "";

      if (!text.trim()) {
        return {
          data: {
            fieldPath,
            value: null,
            status: "missing" as const,
            candidates: [],
            message:
              "No OCR text is available for recovery. Re-scan the document first.",
          },
        };
      }

      const segments = ocrRows.flatMap((page) =>
        parseJsonArray<{
          text: string;
          pageNumber: number;
          bbox: {
            x: number;
            y: number;
            width: number;
            height: number;
          } | null;
          confidence: number | null;
          readingOrder: number;
          extractionMethod: string;
          level: string;
          bboxPixels: unknown;
        }>(page.segmentsJson, []).map((segment) => ({
          ...segment,
          pageNumber: page.pageNumber,
          extractionMethod: (segment.extractionMethod ??
            page.extractionMethod ??
            "local_ocr") as "local_ocr",
          level: (segment.level ?? "word") as "word",
          bboxPixels: null,
        })),
      );

      const recovery = recoverMissingFields({
        text,
        missingFields: [fieldPath],
        documentId: extraction.documentId,
        segments,
        extractionMethod: extraction.textExtractionMethod ?? "local_ocr",
      });
      const item = recovery.recovered[0]!;

      return {
        data: {
          fieldPath,
          value: item.value,
          status: item.status,
          source: item.source,
          candidates: item.candidates.map((candidate) => ({
            value: candidate.value,
            labelMatched: candidate.labelMatched,
            accepted: candidate.accepted,
            rejectReason: candidate.rejectReason,
            source: candidate.source,
          })),
          recoverySource: item.recoverySource,
          warnings: item.warnings,
          message: item.value
            ? "Candidate(s) found — confirm before saving."
            : "No candidate found. Enter the value manually.",
        },
      };
    },
  };
}

export const diagnosticsService = createDiagnosticsService();
