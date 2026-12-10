import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../../database/postgres/pool";
import { findExtractionRowPostgres } from "../extractions.postgres";

type OcrPagePgRow = {
  id: string;
  document_id: string;
  extraction_id: string | null;
  page_number: number | string;
  extraction_method: string | null;
  extracted_text: string | null;
  warnings_json: string | null;
  page_width: number | string | null;
  page_height: number | string | null;
  mean_confidence: number | string | null;
  segments_json: string | null;
  preprocess_applied_json: string | null;
};

function numOrNull(value: number | string | null | undefined) {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export async function loadDiagnosticsExtractionPostgres(extractionId: string) {
  const row = await findExtractionRowPostgres(extractionId);
  if (!row) return null;
  return {
    extraction: row.extraction,
    document: {
      id: row.extraction.documentId,
      documentType: row.document.documentType,
      originalFilename: row.document.originalFilename,
    },
  };
}

export async function listOcrPagesForExtractionPostgres(extractionId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<OcrPagePgRow>(
    `SELECT id, document_id, extraction_id, page_number, extraction_method,
            extracted_text, warnings_json, page_width, page_height,
            mean_confidence, segments_json, preprocess_applied_json
     FROM document_ocr_pages
     WHERE extraction_id = $1
     ORDER BY page_number ASC`,
    [extractionId],
  );

  return result.rows.map((page) => ({
    id: page.id,
    documentId: page.document_id,
    extractionId: page.extraction_id,
    pageNumber: Number(page.page_number),
    extractionMethod: page.extraction_method,
    extractedText: page.extracted_text,
    warningsJson: page.warnings_json ?? "[]",
    pageWidth: numOrNull(page.page_width),
    pageHeight: numOrNull(page.page_height),
    meanConfidence: numOrNull(page.mean_confidence),
    segmentsJson: page.segments_json ?? "[]",
    preprocessAppliedJson: page.preprocess_applied_json ?? "[]",
    // Unused by diagnostics but keeps shape close to drizzle rows.
    processedAt: new Date(requireEpochMs(Date.now())),
  }));
}
