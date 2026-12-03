/**
 * Phase 2.8.4 Step 1 — static audit of where extraction failures originate.
 * Returned by diagnostics endpoints; not shown to production end users.
 */
export const EXTRACTION_PIPELINE_STAGES = [
  "upload",
  "pdf_parse",
  "page_render",
  "image_preprocess",
  "ocr",
  "text_normalization",
  "field_recognition",
  "table_recognition",
  "structured_extraction",
  "validation",
  "human_review",
] as const;

export type ExtractionPipelineStage =
  (typeof EXTRACTION_PIPELINE_STAGES)[number];

export interface PipelineFailureMode {
  id: string;
  stage: ExtractionPipelineStage;
  summary: string;
  evidence: string;
  mitigation: string;
}

/**
 * Root causes identified from representative scanned invoices, packing lists,
 * BOLs, and AWBs in local development (KiwiCo, McInnes, Shark, Gry Mattr).
 */
export const KNOWN_PIPELINE_FAILURE_MODES: PipelineFailureMode[] = [
  {
    id: "boilerplate_label_capture",
    stage: "field_recognition",
    summary:
      "Form labels and legal boilerplate are captured as field values (BOL/AWB).",
    evidence:
      "Shipper → 'or Producer' / \"'s Name and Address...\"; Consignee → contract prose.",
    mitigation:
      "Reject legal boilerplate, prefer colon-labeled hits, document-type heuristics.",
  },
  {
    id: "table_header_alias_gaps",
    stage: "table_recognition",
    summary:
      "OCR header aliases (EXTENTION, CRATE CODE, Total Units Shipped) were not mapped.",
    evidence:
      "Piedmont invoice and KiwiCo packing slip produced table_not_detected with empty lines.",
    mitigation:
      "Expand TABLE_HEADER_ALIASES; add loose packing/invoice extension row parsers.",
  },
  {
    id: "loose_row_format_mismatch",
    stage: "table_recognition",
    summary:
      "Loose product parsers required invoice $-price patterns; packing rows have no prices.",
    evidence:
      "KiwiCo packing rows like 'SLUP-F2586 Marble Roller Coaster 4 57 228 9.2 522'.",
    mitigation: "parseLoosePackingRow + invoice extension rows with qty inference.",
  },
  {
    id: "single_psm_ocr",
    stage: "ocr",
    summary:
      "Tesseract runs a single default page segmentation mode for every region.",
    evidence:
      "Dense AWB grids and sparse header labels share one recognize() call.",
    mitigation:
      "Allow PSM strategies per region with controlled fallback when quality is poor.",
  },
  {
    id: "preprocess_no_variants",
    stage: "image_preprocess",
    summary:
      "One preprocessing path (grayscale/contrast/upscale); no deskew or retry variants.",
    evidence:
      "Skewed scans and low-contrast fax covers under-extract without alternate passes.",
    mitigation:
      "Adaptive preprocess variants scored by usable text / structure, not confidence alone.",
  },
  {
    id: "no_second_pass_recovery",
    stage: "field_recognition",
    summary: "Missing required fields stay empty after the first pass.",
    evidence:
      "HAWB No and COMPANY: blocks present in OCR text but absent from structured result.",
    mitigation: "Targeted missing-field recovery with alternate labels and candidates.",
  },
  {
    id: "mixed_packet_single_type",
    stage: "structured_extraction",
    summary:
      "Multi-document PDFs (invoice+BOL) were parsed as one category until split.",
    evidence: "Shark marins customs docs.pdf pages 1–4 mixed cover/BOL/invoice.",
    mitigation: "Page-level type detection + PDF split before per-type extraction.",
  },
  {
    id: "ui_poll_false_failure",
    stage: "human_review",
    summary:
      "Short client poll treated long OCR jobs as failed AI_API_KEY configuration.",
    evidence: "McInnes 7-page BOL still ai_processing when toast fired.",
    mitigation: "Longer poll + still-processing toast; resume stuck jobs after restart.",
  },
];
