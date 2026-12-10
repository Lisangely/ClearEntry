import type {
  ComparisonSummary,
  DocumentComparison,
  DocumentComparisonResult,
} from "@clearentry/shared";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import {
  mapExtractionPgToShape,
  withPostgresTransaction,
} from "../extractions/extractions.postgres";

type ComparisonRow = {
  id: string;
  shipment_id: string;
  invoice_document_id: string;
  packing_list_document_id: string;
  invoice_extraction_id: string;
  packing_list_extraction_id: string;
  status: string;
  summary_json: string;
  created_at: number | string;
  updated_at: number | string;
};

type ComparisonResultRow = {
  id: string;
  comparison_id: string;
  invoice_line_key: string | null;
  packing_list_line_key: string | null;
  sku: string | null;
  product_label: string;
  invoice_quantity: number | null;
  packing_list_quantity: number | null;
  quantity_difference: number | null;
  invoice_unit_of_measure: string | null;
  packing_list_unit_of_measure: string | null;
  invoice_description: string | null;
  packing_list_description: string | null;
  invoice_country_of_origin: string | null;
  packing_list_country_of_origin: string | null;
  match_status: string;
  discrepancy_codes_json: string;
  details: string;
  review_status: string;
  review_notes: string | null;
  reviewed_at: number | string | null;
  created_at: number | string;
  updated_at: number | string;
};

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function mapComparisonResultPg(
  row: ComparisonResultRow,
): DocumentComparisonResult {
  return {
    id: row.id,
    comparisonId: row.comparison_id,
    invoiceLineKey: row.invoice_line_key,
    packingListLineKey: row.packing_list_line_key,
    sku: row.sku,
    productLabel: row.product_label,
    invoiceQuantity: row.invoice_quantity,
    packingListQuantity: row.packing_list_quantity,
    quantityDifference: row.quantity_difference,
    invoiceUnitOfMeasure: row.invoice_unit_of_measure,
    packingListUnitOfMeasure: row.packing_list_unit_of_measure,
    invoiceDescription: row.invoice_description,
    packingListDescription: row.packing_list_description,
    invoiceCountryOfOrigin: row.invoice_country_of_origin,
    packingListCountryOfOrigin: row.packing_list_country_of_origin,
    matchStatus: row.match_status as DocumentComparisonResult["matchStatus"],
    discrepancyCodes: parseJson<string[]>(row.discrepancy_codes_json, []),
    details: row.details,
    reviewStatus: row.review_status as DocumentComparisonResult["reviewStatus"],
    reviewNotes: row.review_notes,
    reviewedAt: toIso(
      row.reviewed_at == null ? null : requireEpochMs(row.reviewed_at),
    ),
    createdAt:
      toIso(requireEpochMs(row.created_at)) ?? new Date(0).toISOString(),
    updatedAt:
      toIso(requireEpochMs(row.updated_at)) ?? new Date(0).toISOString(),
  };
}

export function mapComparisonPg(
  row: ComparisonRow,
  meta: {
    invoiceFilename: string;
    packingListFilename: string;
    invoiceApprovedAt: Date | null;
    packingListApprovedAt: Date | null;
  },
  results?: DocumentComparisonResult[],
): DocumentComparison {
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    invoiceDocumentId: row.invoice_document_id,
    packingListDocumentId: row.packing_list_document_id,
    invoiceExtractionId: row.invoice_extraction_id,
    packingListExtractionId: row.packing_list_extraction_id,
    status: row.status as DocumentComparison["status"],
    summary: parseJson<ComparisonSummary>(row.summary_json, {
      totalCompared: 0,
      matched: 0,
      discrepancies: 0,
      missing: 0,
      unexpected: 0,
      requiresReview: 0,
      notComparable: 0,
    }),
    invoiceFilename: meta.invoiceFilename,
    packingListFilename: meta.packingListFilename,
    invoiceApprovedAt: toIso(meta.invoiceApprovedAt),
    packingListApprovedAt: toIso(meta.packingListApprovedAt),
    createdAt:
      toIso(requireEpochMs(row.created_at)) ?? new Date(0).toISOString(),
    updatedAt:
      toIso(requireEpochMs(row.updated_at)) ?? new Date(0).toISOString(),
    results,
  };
}

export async function requireShipmentPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  if (!result.rows[0]) {
    throw new HttpError(404, "Shipment not found");
  }
}

export async function loadApprovedExtractionPostgres(
  documentId: string,
  shipmentId: string,
) {
  const pool = getAppPostgresPool();
  const documentResult = await pool.query<{
    id: string;
    shipment_id: string;
    document_type: string;
    original_filename: string;
  }>(
    `SELECT id, shipment_id, document_type, original_filename
     FROM documents
     WHERE id = $1 AND shipment_id = $2
     LIMIT 1`,
    [documentId, shipmentId],
  );
  const document = documentResult.rows[0];
  if (!document) {
    throw new HttpError(404, "Document not found on this shipment");
  }

  const extractionResult = await pool.query(
    `SELECT *
     FROM document_extractions
     WHERE document_id = $1 AND status = 'approved'
     ORDER BY imported_at DESC NULLS LAST, updated_at DESC
     LIMIT 1`,
    [documentId],
  );
  const extractionRow = extractionResult.rows[0];
  if (!extractionRow) {
    throw new HttpError(
      400,
      "Selected document does not have an approved extraction review",
    );
  }

  const extraction = mapExtractionPgToShape(
    extractionRow as Parameters<typeof mapExtractionPgToShape>[0],
  );

  return {
    document: {
      id: document.id,
      shipmentId: document.shipment_id,
      documentType: document.document_type,
      originalFilename: document.original_filename,
    },
    extraction,
  };
}

async function fetchExtractionsImportedAt(ids: string[]) {
  if (ids.length === 0) return new Map<string, Date | null>();
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    imported_at: number | string | null;
  }>(
    `SELECT id, imported_at FROM document_extractions WHERE id = ANY($1::text[])`,
    [ids],
  );
  return new Map(
    result.rows.map((row) => [
      row.id,
      row.imported_at == null
        ? null
        : new Date(requireEpochMs(row.imported_at)),
    ]),
  );
}

export async function listComparisonsForShipmentPostgres(shipmentId: string) {
  await requireShipmentPostgres(shipmentId);
  const pool = getAppPostgresPool();
  const rows = await pool.query<
    ComparisonRow & { invoice_filename: string }
  >(
    `SELECT c.*, d.original_filename AS invoice_filename
     FROM document_comparisons c
     INNER JOIN documents d ON d.id = c.invoice_document_id
     WHERE c.shipment_id = $1
     ORDER BY c.created_at DESC`,
    [shipmentId],
  );

  const packingDocs = await pool.query<{
    id: string;
    original_filename: string;
  }>(
    `SELECT id, original_filename FROM documents WHERE shipment_id = $1`,
    [shipmentId],
  );
  const packingNameById = Object.fromEntries(
    packingDocs.rows.map((doc) => [doc.id, doc.original_filename]),
  );

  const extractionIds = rows.rows.flatMap((row) => [
    row.invoice_extraction_id,
    row.packing_list_extraction_id,
  ]);
  const importedAtById = await fetchExtractionsImportedAt(extractionIds);

  return rows.rows.map((row) =>
    mapComparisonPg(row, {
      invoiceFilename: row.invoice_filename,
      packingListFilename:
        packingNameById[row.packing_list_document_id] ?? "Packing list",
      invoiceApprovedAt: importedAtById.get(row.invoice_extraction_id) ?? null,
      packingListApprovedAt:
        importedAtById.get(row.packing_list_extraction_id) ?? null,
    }),
  );
}

export async function getComparisonByIdPostgres(id: string) {
  const pool = getAppPostgresPool();
  const rowResult = await pool.query<
    ComparisonRow & { invoice_filename: string }
  >(
    `SELECT c.*, d.original_filename AS invoice_filename
     FROM document_comparisons c
     INNER JOIN documents d ON d.id = c.invoice_document_id
     WHERE c.id = $1
     LIMIT 1`,
    [id],
  );
  const row = rowResult.rows[0];
  if (!row) {
    throw new HttpError(404, "Comparison not found");
  }

  const packingDoc = await pool.query<{ original_filename: string }>(
    `SELECT original_filename FROM documents WHERE id = $1 LIMIT 1`,
    [row.packing_list_document_id],
  );

  const importedAtById = await fetchExtractionsImportedAt([
    row.invoice_extraction_id,
    row.packing_list_extraction_id,
  ]);

  const results = await pool.query<ComparisonResultRow>(
    `SELECT * FROM document_comparison_results WHERE comparison_id = $1`,
    [id],
  );

  return mapComparisonPg(
    row,
    {
      invoiceFilename: row.invoice_filename,
      packingListFilename:
        packingDoc.rows[0]?.original_filename ?? "Packing list",
      invoiceApprovedAt: importedAtById.get(row.invoice_extraction_id) ?? null,
      packingListApprovedAt:
        importedAtById.get(row.packing_list_extraction_id) ?? null,
    },
    results.rows.map(mapComparisonResultPg),
  );
}

export async function listComparisonResultsPostgres(comparisonId: string) {
  await getComparisonByIdPostgres(comparisonId);
  const pool = getAppPostgresPool();
  const results = await pool.query<ComparisonResultRow>(
    `SELECT * FROM document_comparison_results WHERE comparison_id = $1`,
    [comparisonId],
  );
  return results.rows.map(mapComparisonResultPg);
}

export async function findActiveComparisonPostgres(input: {
  shipmentId: string;
  invoiceDocumentId: string;
  packingListDocumentId: string;
  invoiceExtractionId: string;
  packingListExtractionId: string;
}) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM document_comparisons
     WHERE shipment_id = $1
       AND invoice_document_id = $2
       AND packing_list_document_id = $3
       AND invoice_extraction_id = $4
       AND packing_list_extraction_id = $5
       AND status = 'active'
     LIMIT 1`,
    [
      input.shipmentId,
      input.invoiceDocumentId,
      input.packingListDocumentId,
      input.invoiceExtractionId,
      input.packingListExtractionId,
    ],
  );
  return result.rows[0]?.id ?? null;
}

export async function markPairComparisonsOutdatedPostgres(input: {
  shipmentId: string;
  invoiceDocumentId: string;
  packingListDocumentId: string;
  nowMs: number;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE document_comparisons
     SET status = 'outdated', updated_at = $4
     WHERE shipment_id = $1
       AND invoice_document_id = $2
       AND packing_list_document_id = $3
       AND status = 'active'`,
    [
      input.shipmentId,
      input.invoiceDocumentId,
      input.packingListDocumentId,
      input.nowMs,
    ],
  );
}

export type ComparisonResultInsert = {
  invoiceLineKey: string | null;
  packingListLineKey: string | null;
  sku: string | null;
  productLabel: string;
  invoiceQuantity: number | null;
  packingListQuantity: number | null;
  quantityDifference: number | null;
  invoiceUnitOfMeasure: string | null;
  packingListUnitOfMeasure: string | null;
  invoiceDescription: string | null;
  packingListDescription: string | null;
  invoiceCountryOfOrigin: string | null;
  packingListCountryOfOrigin: string | null;
  matchStatus: string;
  discrepancyCodes: string[];
  details: string;
};

export async function insertComparisonWithResultsPostgres(input: {
  comparisonId: string;
  shipmentId: string;
  invoiceDocumentId: string;
  packingListDocumentId: string;
  invoiceExtractionId: string;
  packingListExtractionId: string;
  summaryJson: string;
  nowMs: number;
  results: ComparisonResultInsert[];
}) {
  await withPostgresTransaction(async (client) => {
    await client.query(
      `INSERT INTO document_comparisons (
         id, shipment_id, invoice_document_id, packing_list_document_id,
         invoice_extraction_id, packing_list_extraction_id, status,
         summary_json, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8, $8)`,
      [
        input.comparisonId,
        input.shipmentId,
        input.invoiceDocumentId,
        input.packingListDocumentId,
        input.invoiceExtractionId,
        input.packingListExtractionId,
        input.summaryJson,
        input.nowMs,
      ],
    );

    for (const result of input.results) {
      await client.query(
        `INSERT INTO document_comparison_results (
           id, comparison_id, invoice_line_key, packing_list_line_key, sku,
           product_label, invoice_quantity, packing_list_quantity,
           quantity_difference, invoice_unit_of_measure, packing_list_unit_of_measure,
           invoice_description, packing_list_description,
           invoice_country_of_origin, packing_list_country_of_origin,
           match_status, discrepancy_codes_json, details, review_status,
           review_notes, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
           $16, $17, $18, 'open', NULL, $19, $19
         )`,
        [
          createId(),
          input.comparisonId,
          result.invoiceLineKey,
          result.packingListLineKey,
          result.sku,
          result.productLabel,
          result.invoiceQuantity,
          result.packingListQuantity,
          result.quantityDifference,
          result.invoiceUnitOfMeasure,
          result.packingListUnitOfMeasure,
          result.invoiceDescription,
          result.packingListDescription,
          result.invoiceCountryOfOrigin,
          result.packingListCountryOfOrigin,
          result.matchStatus,
          JSON.stringify(result.discrepancyCodes),
          result.details,
          input.nowMs,
        ],
      );
    }
  });
}

export async function getComparisonResultByIdPostgres(resultId: string) {
  const pool = getAppPostgresPool();
  const existing = await pool.query<ComparisonResultRow>(
    `SELECT * FROM document_comparison_results WHERE id = $1 LIMIT 1`,
    [resultId],
  );
  const row = existing.rows[0];
  if (!row) {
    throw new HttpError(404, "Comparison result not found");
  }
  return row;
}

export async function updateComparisonResultPostgres(
  resultId: string,
  input: {
    reviewStatus: string;
    reviewNotes: string | null;
    reviewedAt: number | null;
    nowMs: number;
  },
) {
  await getComparisonResultByIdPostgres(resultId);
  const pool = getAppPostgresPool();

  await pool.query(
    `UPDATE document_comparison_results
     SET review_status = $2,
         review_notes = $3,
         reviewed_at = $4,
         updated_at = $5
     WHERE id = $1`,
    [
      resultId,
      input.reviewStatus,
      input.reviewNotes,
      input.reviewedAt,
      input.nowMs,
    ],
  );

  const updated = await pool.query<ComparisonResultRow>(
    `SELECT * FROM document_comparison_results WHERE id = $1 LIMIT 1`,
    [resultId],
  );
  return mapComparisonResultPg(updated.rows[0]!);
}