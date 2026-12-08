import type {
  DocumentType,
  ExtractionJob,
  ExtractionJobStatus,
} from "@clearentry/shared";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  requireEpochMs,
  toEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { isProductLineExtractionKind } from "@clearentry/shared";
import {
  emptyPackingList,
  emptyTransportDocument,
  toMinorUnits,
  withPackingLinesSafe,
} from "./extraction-jobs.helpers";
import type { ExtractionProvider } from "./providers/types";

export type ExtractionJobRow = {
  id: string;
  document_id: string;
  shipment_id: string;
  status: string;
  provider: string | null;
  model: string | null;
  document_type: string;
  detection_method: string;
  detection_warnings_json: string;
  progress_label: string;
  attempt_count: number | string;
  max_attempts: number | string;
  error_message: string | null;
  extraction_id: string | null;
  preprocessing_json: string | null;
  usage_json: string | null;
  force: number | string | boolean;
  started_at: number | string | null;
  finished_at: number | string | null;
  created_at: number | string;
  updated_at: number | string;
};

export type DocumentRow = {
  id: string;
  shipment_id: string;
  document_type: string;
  original_filename: string;
  storage_key: string;
  mime_type: string;
  file_size: number | string;
  notes: string | null;
  uploaded_at: number | string;
};

function boolToInt(value: boolean | number | string | null | undefined) {
  if (value === true || value === 1 || value === "1") return 1;
  return 0;
}

function toDate(value: number | string | Date | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value;
  return new Date(requireEpochMs(value));
}

export function mapJobRowToShape(row: ExtractionJobRow) {
  return {
    id: row.id,
    documentId: row.document_id,
    shipmentId: row.shipment_id,
    status: row.status,
    provider: row.provider,
    model: row.model,
    documentType: row.document_type,
    detectionMethod: row.detection_method,
    detectionWarningsJson: row.detection_warnings_json,
    progressLabel: row.progress_label,
    attemptCount: Number(row.attempt_count) || 0,
    maxAttempts: Number(row.max_attempts) || 2,
    errorMessage: row.error_message,
    extractionId: row.extraction_id,
    preprocessingJson: row.preprocessing_json,
    usageJson: row.usage_json,
    force: Boolean(Number(row.force)),
    startedAt: toDate(row.started_at),
    finishedAt: toDate(row.finished_at),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

export function mapDocumentRowToShape(row: DocumentRow) {
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    documentType: row.document_type as DocumentType,
    originalFilename: row.original_filename,
    storageKey: row.storage_key,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size) || 0,
    notes: row.notes,
    uploadedAt: toDate(row.uploaded_at) ?? new Date(),
  };
}

export async function findJobPostgres(jobId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ExtractionJobRow>(
    `SELECT * FROM extraction_jobs WHERE id = $1 LIMIT 1`,
    [jobId],
  );
  const row = result.rows[0];
  return row ? mapJobRowToShape(row) : null;
}

export async function findLatestJobForDocumentPostgres(documentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ExtractionJobRow>(
    `SELECT * FROM extraction_jobs
     WHERE document_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [documentId],
  );
  const row = result.rows[0];
  return row ? mapJobRowToShape(row) : null;
}

export async function findActiveJobForDocumentPostgres(
  documentId: string,
  statuses: ExtractionJobStatus[],
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ExtractionJobRow>(
    `SELECT * FROM extraction_jobs
     WHERE document_id = $1
       AND status = ANY($2::text[])
     LIMIT 1`,
    [documentId, statuses],
  );
  const row = result.rows[0];
  return row ? mapJobRowToShape(row) : null;
}

export async function listJobsByStatusesPostgres(
  statuses: ExtractionJobStatus[],
  limit = 50,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ExtractionJobRow>(
    `SELECT * FROM extraction_jobs
     WHERE status = ANY($1::text[])
     ORDER BY updated_at ASC
     LIMIT $2`,
    [statuses, limit],
  );
  return result.rows.map(mapJobRowToShape);
}

export async function findDocumentWithShipmentPostgres(documentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<
    DocumentRow & { shipment_reference: string }
  >(
    `SELECT d.*, s.reference AS shipment_reference
     FROM documents d
     INNER JOIN shipments s ON s.id = d.shipment_id
     WHERE d.id = $1
     LIMIT 1`,
    [documentId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    document: mapDocumentRowToShape(row),
    shipmentReference: row.shipment_reference,
  };
}

export async function findDocumentByIdPostgres(documentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<DocumentRow>(
    `SELECT * FROM documents WHERE id = $1 LIMIT 1`,
    [documentId],
  );
  const row = result.rows[0];
  return row ? mapDocumentRowToShape(row) : null;
}

type JobPatch = {
  status?: string;
  progressLabel?: string;
  attemptCount?: number;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  errorMessage?: string | null;
  preprocessingJson?: string | null;
  provider?: string | null;
  model?: string | null;
  extractionId?: string | null;
  usageJson?: string | null;
};

export async function updateJobPostgres(jobId: string, patch: JobPatch) {
  const pool = getAppPostgresPool();
  const sets: string[] = [`updated_at = $2`];
  const values: unknown[] = [jobId, Date.now()];
  let idx = 3;

  const add = (column: string, value: unknown) => {
    sets.push(`${column} = $${idx}`);
    values.push(value);
    idx += 1;
  };

  if (patch.status !== undefined) add("status", patch.status);
  if (patch.progressLabel !== undefined) add("progress_label", patch.progressLabel);
  if (patch.attemptCount !== undefined) add("attempt_count", patch.attemptCount);
  if (patch.startedAt !== undefined) {
    add("started_at", patch.startedAt == null ? null : patch.startedAt.getTime());
  }
  if (patch.finishedAt !== undefined) {
    add(
      "finished_at",
      patch.finishedAt == null ? null : patch.finishedAt.getTime(),
    );
  }
  if (patch.errorMessage !== undefined) add("error_message", patch.errorMessage);
  if (patch.preprocessingJson !== undefined) {
    add("preprocessing_json", patch.preprocessingJson);
  }
  if (patch.provider !== undefined) add("provider", patch.provider);
  if (patch.model !== undefined) add("model", patch.model);
  if (patch.extractionId !== undefined) add("extraction_id", patch.extractionId);
  if (patch.usageJson !== undefined) add("usage_json", patch.usageJson);

  await pool.query(
    `UPDATE extraction_jobs SET ${sets.join(", ")} WHERE id = $1`,
    values,
  );
}

export async function insertJobPostgres(input: {
  id: string;
  documentId: string;
  shipmentId: string;
  status: string;
  provider: string | null;
  model: string | null;
  documentType: string;
  detectionMethod: string;
  detectionWarningsJson: string;
  progressLabel: string;
  attemptCount: number;
  maxAttempts: number;
  errorMessage: string | null;
  extractionId: string | null;
  preprocessingJson: string | null;
  usageJson: string | null;
  force: boolean;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO extraction_jobs (
      id, document_id, shipment_id, status, provider, model, document_type,
      detection_method, detection_warnings_json, progress_label, attempt_count,
      max_attempts, error_message, extraction_id, preprocessing_json, usage_json,
      force, started_at, finished_at, created_at, updated_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
    )`,
    [
      input.id,
      input.documentId,
      input.shipmentId,
      input.status,
      input.provider,
      input.model,
      input.documentType,
      input.detectionMethod,
      input.detectionWarningsJson,
      input.progressLabel,
      input.attemptCount,
      input.maxAttempts,
      input.errorMessage,
      input.extractionId,
      input.preprocessingJson,
      input.usageJson,
      boolToInt(input.force),
      input.startedAt ? input.startedAt.getTime() : null,
      input.finishedAt ? input.finishedAt.getTime() : null,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
}

export async function insertDocumentPostgres(input: {
  id: string;
  shipmentId: string;
  documentType: string;
  originalFilename: string;
  storageKey: string;
  mimeType: string;
  fileSize: number;
  notes: string | null;
  uploadedAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO documents (
      id, shipment_id, document_type, original_filename, storage_key,
      mime_type, file_size, notes, uploaded_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      input.id,
      input.shipmentId,
      input.documentType,
      input.originalFilename,
      input.storageKey,
      input.mimeType,
      input.fileSize,
      input.notes,
      input.uploadedAt.getTime(),
    ],
  );
}

export async function updateDocumentNotesPostgres(
  documentId: string,
  patch: { documentType?: string; notes?: string },
) {
  const pool = getAppPostgresPool();
  const sets: string[] = [];
  const values: unknown[] = [documentId];
  let idx = 2;
  if (patch.documentType !== undefined) {
    sets.push(`document_type = $${idx}`);
    values.push(patch.documentType);
    idx += 1;
  }
  if (patch.notes !== undefined) {
    sets.push(`notes = $${idx}`);
    values.push(patch.notes);
    idx += 1;
  }
  if (sets.length === 0) return;
  await pool.query(
    `UPDATE documents SET ${sets.join(", ")} WHERE id = $1`,
    values,
  );
}

export async function persistExtractionFromResultPostgres(input: {
  documentId: string;
  shipmentId: string;
  documentType: string;
  jobId: string;
  detectionMethod: string;
  detectionWarnings: string[];
  result: Awaited<ReturnType<ExtractionProvider["extract"]>>;
  durationMs: number;
}) {
  const pool = getAppPostgresPool();
  const id = createId();
  const now = Date.now();
  const result = input.result;
  const kind = result.extractionKind;
  const packingList = isProductLineExtractionKind(kind)
    ? {
        ...(result.packingList ?? emptyPackingList()),
        lines: withPackingLinesSafe(result.packingList?.lines ?? []),
      }
    : null;
  const transport =
    kind === "bill_of_lading" ||
    kind === "air_waybill" ||
    kind === "transport_document"
      ? (result.transport ?? emptyTransportDocument())
      : null;
  const invoice = {
    ...result.invoice,
    countryOfOrigin: result.invoice.countryOfOrigin ?? null,
    lines: result.invoice.lines,
  };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO document_extractions (
        id, document_id, shipment_id, status, provider, format, extraction_kind,
        invoice_number, invoice_date, supplier, consignee, currency, country_of_origin,
        invoice_total_minor, packing_list_number, packing_list_date, shipment_reference,
        total_packages, total_gross_weight, total_net_weight, weight_unit,
        lines_json, original_invoice_json, original_packing_json, transport_json,
        original_transport_json, job_id, model_id, detected_document_type,
        confirmed_document_type, detection_method, detection_warnings_json,
        processing_duration_ms, text_extraction_method, warnings_json, errors_json,
        missing_fields_json, result_json, raw_text_excerpt, manual_mappings_json,
        warnings_acknowledged, rejected_reason, imported_product_ids_json,
        created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
        $22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,$39,$40,
        $41,$42,$43,$44,$45
      )`,
      [
        id,
        input.documentId,
        input.shipmentId,
        result.status === "ready_for_review" ? "ready_for_review" : result.status,
        result.provider,
        result.format,
        kind,
        kind === "commercial_invoice" ? invoice.invoiceNumber : null,
        kind === "commercial_invoice" ? invoice.invoiceDate : null,
        isProductLineExtractionKind(kind)
          ? packingList!.supplier
          : kind === "bill_of_lading" || kind === "air_waybill"
            ? transport!.shipper
            : invoice.supplier,
        isProductLineExtractionKind(kind)
          ? packingList!.consignee
          : kind === "bill_of_lading" || kind === "air_waybill"
            ? transport!.consignee
            : invoice.consignee,
        kind === "commercial_invoice" ? invoice.currency : null,
        isProductLineExtractionKind(kind)
          ? packingList!.countryOfOrigin
          : (invoice.countryOfOrigin ?? null),
        kind === "commercial_invoice" && invoice.invoiceTotal != null
          ? toMinorUnits(invoice.invoiceTotal)
          : null,
        packingList?.packingListNumber ?? null,
        packingList?.packingListDate ?? null,
        packingList?.shipmentReference ?? null,
        packingList?.totalPackages ?? transport?.totalPackages ?? null,
        packingList?.totalGrossWeight ?? transport?.grossWeight ?? null,
        packingList?.totalNetWeight ?? null,
        packingList?.weightUnit ?? transport?.weightUnit ?? null,
        JSON.stringify(
          isProductLineExtractionKind(kind) ? packingList!.lines : invoice.lines,
        ),
        JSON.stringify(
          kind === "commercial_invoice"
            ? invoice
            : {
                invoiceNumber: null,
                invoiceDate: null,
                supplier: null,
                consignee: null,
                currency: null,
                countryOfOrigin: null,
                invoiceTotal: null,
                lines: [],
              },
        ),
        isProductLineExtractionKind(kind) ? JSON.stringify(packingList) : null,
        transport ? JSON.stringify(transport) : null,
        transport ? JSON.stringify(transport) : null,
        input.jobId,
        result.modelId ?? null,
        input.documentType,
        input.documentType,
        input.detectionMethod,
        JSON.stringify(input.detectionWarnings),
        input.durationMs,
        result.textExtractionMethod ?? null,
        JSON.stringify(result.warnings),
        JSON.stringify(result.errors),
        JSON.stringify(result.missingFields),
        JSON.stringify(result),
        result.rawTextExcerpt,
        "[]",
        0,
        null,
        "[]",
        now,
        now,
      ],
    );

    if (result.ocrPages && result.ocrPages.length > 0) {
      for (const page of result.ocrPages) {
        await client.query(
          `INSERT INTO document_ocr_pages (
            id, document_id, extraction_id, job_id, page_number, extraction_method,
            extracted_text, processing_status, warnings_json, page_width, page_height,
            mean_confidence, has_spatial_data, segments_json, preprocess_applied_json,
            processed_at, created_at
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
          )`,
          [
            createId(),
            input.documentId,
            id,
            input.jobId,
            page.pageNumber,
            page.method,
            page.text || null,
            page.status,
            JSON.stringify(page.warnings),
            page.pageWidth ?? null,
            page.pageHeight ?? null,
            page.meanConfidence ?? null,
            boolToInt(Boolean(page.hasSpatialData)),
            JSON.stringify(page.segments ?? []),
            JSON.stringify(page.preprocessApplied ?? []),
            toEpochMs(page.processedAt) ?? now,
            now,
          ],
        );
      }
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return id;
}

/** Type-only helper so callers can reuse ExtractionJob mapping. */
export type MappedExtractionJob = ReturnType<typeof mapJobRowToShape>;
export type MappedDocument = ReturnType<typeof mapDocumentRowToShape>;

export function assertJobFound(
  job: MappedExtractionJob | null,
): asserts job is MappedExtractionJob {
  if (!job) {
    throw new HttpError(404, "Extraction job not found");
  }
}

export type PublicExtractionJob = ExtractionJob;
