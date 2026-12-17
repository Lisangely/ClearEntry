import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";

export type ExtractionPgRow = {
  id: string;
  document_id: string;
  shipment_id: string;
  status: string;
  provider: string;
  format: string;
  extraction_kind: string;
  invoice_number: string | null;
  invoice_date: string | null;
  supplier: string | null;
  consignee: string | null;
  currency: string | null;
  country_of_origin: string | null;
  invoice_total_minor: number | string | null;
  packing_list_number: string | null;
  packing_list_date: string | null;
  shipment_reference: string | null;
  total_packages: number | string | null;
  total_gross_weight: number | string | null;
  total_net_weight: number | string | null;
  weight_unit: string | null;
  lines_json: string;
  original_invoice_json: string;
  original_packing_json: string | null;
  transport_json: string | null;
  original_transport_json: string | null;
  job_id: string | null;
  model_id: string | null;
  detected_document_type: string | null;
  confirmed_document_type: string | null;
  detection_method: string | null;
  detection_warnings_json: string;
  processing_duration_ms: number | string | null;
  text_extraction_method: string | null;
  warnings_json: string;
  errors_json: string;
  missing_fields_json: string;
  result_json: string;
  raw_text_excerpt: string | null;
  manual_mappings_json: string;
  warnings_acknowledged: number | string | boolean;
  rejected_reason: string | null;
  imported_product_ids_json: string;
  imported_at: number | string | null;
  rejected_at: number | string | null;
  created_at: number | string;
  updated_at: number | string;
  original_filename?: string;
  mime_type?: string;
  document_type?: string;
  shipment_currency?: string;
  company_id?: string;
  shipment_reference_ship?: string;
};

function toDate(value: number | string | Date | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value;
  return new Date(requireEpochMs(value));
}

function numOrNull(value: number | string | null | undefined) {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function mapExtractionPgToShape(row: ExtractionPgRow) {
  return {
    id: row.id,
    documentId: row.document_id,
    shipmentId: row.shipment_id,
    status: row.status,
    provider: row.provider,
    format: row.format,
    extractionKind: row.extraction_kind,
    invoiceNumber: row.invoice_number,
    invoiceDate: row.invoice_date,
    supplier: row.supplier,
    consignee: row.consignee,
    currency: row.currency,
    countryOfOrigin: row.country_of_origin,
    invoiceTotalMinor: numOrNull(row.invoice_total_minor),
    packingListNumber: row.packing_list_number,
    packingListDate: row.packing_list_date,
    shipmentReference: row.shipment_reference,
    totalPackages: numOrNull(row.total_packages),
    totalGrossWeight: numOrNull(row.total_gross_weight),
    totalNetWeight: numOrNull(row.total_net_weight),
    weightUnit: row.weight_unit,
    linesJson: row.lines_json,
    originalInvoiceJson: row.original_invoice_json,
    originalPackingJson: row.original_packing_json,
    transportJson: row.transport_json,
    originalTransportJson: row.original_transport_json,
    jobId: row.job_id,
    modelId: row.model_id,
    detectedDocumentType: row.detected_document_type,
    confirmedDocumentType: row.confirmed_document_type,
    detectionMethod: row.detection_method,
    detectionWarningsJson: row.detection_warnings_json,
    processingDurationMs: numOrNull(row.processing_duration_ms),
    textExtractionMethod: row.text_extraction_method,
    warningsJson: row.warnings_json,
    errorsJson: row.errors_json,
    missingFieldsJson: row.missing_fields_json,
    resultJson: row.result_json,
    rawTextExcerpt: row.raw_text_excerpt,
    manualMappingsJson: row.manual_mappings_json,
    warningsAcknowledged: Boolean(Number(row.warnings_acknowledged)),
    rejectedReason: row.rejected_reason,
    importedProductIdsJson: row.imported_product_ids_json,
    importedAt: toDate(row.imported_at),
    rejectedAt: toDate(row.rejected_at),
    createdAt: toDate(row.created_at) ?? new Date(),
    updatedAt: toDate(row.updated_at) ?? new Date(),
  };
}

type DocumentMetaRow = {
  id: string;
  shipment_id: string;
  document_type: string;
  original_filename: string;
  storage_key: string;
  mime_type: string;
  file_size: number | string;
  notes: string | null;
  uploaded_at: number | string;
  shipment_currency: string;
  shipment_reference: string;
  company_id: string;
};

export async function findDocumentRowPostgres(documentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<DocumentMetaRow>(
    `SELECT d.*,
            s.currency AS shipment_currency,
            s.reference AS shipment_reference,
            s.company_id AS company_id
     FROM documents d
     INNER JOIN shipments s ON s.id = d.shipment_id
     WHERE d.id = $1
     LIMIT 1`,
    [documentId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    document: {
      id: row.id,
      shipmentId: row.shipment_id,
      documentType: row.document_type,
      originalFilename: row.original_filename,
      storageKey: row.storage_key,
      mimeType: row.mime_type,
      fileSize: Number(row.file_size) || 0,
      notes: row.notes,
      uploadedAt: toDate(row.uploaded_at) ?? new Date(),
    },
    shipmentCurrency: row.shipment_currency,
    shipmentReference: row.shipment_reference,
    companyId: row.company_id,
  };
}

const EXTRACTION_JOIN_SELECT = `
  SELECT e.*,
         d.original_filename,
         d.mime_type,
         d.document_type,
         s.currency AS shipment_currency
  FROM document_extractions e
  INNER JOIN documents d ON d.id = e.document_id
  INNER JOIN shipments s ON s.id = e.shipment_id
`;

export async function findExtractionRowPostgres(id: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ExtractionPgRow>(
    `${EXTRACTION_JOIN_SELECT}
     WHERE e.id = $1
     LIMIT 1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    extraction: mapExtractionPgToShape(row),
    document: {
      originalFilename: row.original_filename!,
      mimeType: row.mime_type!,
      documentType: row.document_type!,
    },
    shipmentCurrency: row.shipment_currency!,
  };
}

export async function findLatestExtractionForDocumentPostgres(
  documentId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ExtractionPgRow>(
    `${EXTRACTION_JOIN_SELECT}
     WHERE e.document_id = $1
     ORDER BY e.created_at DESC
     LIMIT 1`,
    [documentId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    extraction: mapExtractionPgToShape(row),
    document: {
      originalFilename: row.original_filename!,
      mimeType: row.mime_type!,
      documentType: row.document_type!,
    },
    shipmentCurrency: row.shipment_currency!,
  };
}

export async function listExtractionsForDocumentPostgres(documentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ExtractionPgRow>(
    `${EXTRACTION_JOIN_SELECT}
     WHERE e.document_id = $1
     ORDER BY e.created_at DESC`,
    [documentId],
  );
  return result.rows.map((row) => ({
    extraction: mapExtractionPgToShape(row),
    document: {
      originalFilename: row.original_filename!,
      mimeType: row.mime_type!,
      documentType: row.document_type!,
    },
    shipmentCurrency: row.shipment_currency!,
  }));
}

export type ExtractionInsert = {
  id: string;
  documentId: string;
  shipmentId: string;
  status: string;
  provider: string;
  format: string;
  extractionKind: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  supplier: string | null;
  consignee: string | null;
  currency: string | null;
  countryOfOrigin: string | null;
  invoiceTotalMinor: number | null;
  packingListNumber: string | null;
  packingListDate: string | null;
  shipmentReference: string | null;
  totalPackages: number | null;
  totalGrossWeight: number | null;
  totalNetWeight: number | null;
  weightUnit: string | null;
  linesJson: string;
  originalInvoiceJson: string;
  originalPackingJson: string | null;
  transportJson: string | null;
  originalTransportJson: string | null;
  jobId: string | null;
  modelId: string | null;
  detectedDocumentType: string | null;
  confirmedDocumentType: string | null;
  detectionMethod: string | null;
  detectionWarningsJson: string;
  processingDurationMs: number | null;
  textExtractionMethod: string | null;
  warningsJson: string;
  errorsJson: string;
  missingFieldsJson: string;
  resultJson: string;
  rawTextExcerpt: string | null;
  manualMappingsJson: string;
  warningsAcknowledged: boolean;
  rejectedReason: string | null;
  importedProductIdsJson: string;
  createdAt: Date;
  updatedAt: Date;
};

export async function insertExtractionPostgres(input: ExtractionInsert) {
  const pool = getAppPostgresPool();
  await pool.query(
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
      input.id,
      input.documentId,
      input.shipmentId,
      input.status,
      input.provider,
      input.format,
      input.extractionKind,
      input.invoiceNumber,
      input.invoiceDate,
      input.supplier,
      input.consignee,
      input.currency,
      input.countryOfOrigin,
      input.invoiceTotalMinor,
      input.packingListNumber,
      input.packingListDate,
      input.shipmentReference,
      input.totalPackages,
      input.totalGrossWeight,
      input.totalNetWeight,
      input.weightUnit,
      input.linesJson,
      input.originalInvoiceJson,
      input.originalPackingJson,
      input.transportJson,
      input.originalTransportJson,
      input.jobId,
      input.modelId,
      input.detectedDocumentType,
      input.confirmedDocumentType,
      input.detectionMethod,
      input.detectionWarningsJson,
      input.processingDurationMs,
      input.textExtractionMethod,
      input.warningsJson,
      input.errorsJson,
      input.missingFieldsJson,
      input.resultJson,
      input.rawTextExcerpt,
      input.manualMappingsJson,
      input.warningsAcknowledged ? 1 : 0,
      input.rejectedReason,
      input.importedProductIdsJson,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
}

export async function updateExtractionPostgres(
  id: string,
  patch: Record<string, unknown>,
) {
  const pool = getAppPostgresPool();
  const columnMap: Record<string, string> = {
    status: "status",
    provider: "provider",
    format: "format",
    extractionKind: "extraction_kind",
    invoiceNumber: "invoice_number",
    invoiceDate: "invoice_date",
    supplier: "supplier",
    consignee: "consignee",
    currency: "currency",
    countryOfOrigin: "country_of_origin",
    invoiceTotalMinor: "invoice_total_minor",
    packingListNumber: "packing_list_number",
    packingListDate: "packing_list_date",
    shipmentReference: "shipment_reference",
    totalPackages: "total_packages",
    totalGrossWeight: "total_gross_weight",
    totalNetWeight: "total_net_weight",
    weightUnit: "weight_unit",
    linesJson: "lines_json",
    originalInvoiceJson: "original_invoice_json",
    originalPackingJson: "original_packing_json",
    transportJson: "transport_json",
    originalTransportJson: "original_transport_json",
    jobId: "job_id",
    modelId: "model_id",
    detectedDocumentType: "detected_document_type",
    confirmedDocumentType: "confirmed_document_type",
    detectionMethod: "detection_method",
    detectionWarningsJson: "detection_warnings_json",
    processingDurationMs: "processing_duration_ms",
    textExtractionMethod: "text_extraction_method",
    warningsJson: "warnings_json",
    errorsJson: "errors_json",
    missingFieldsJson: "missing_fields_json",
    resultJson: "result_json",
    rawTextExcerpt: "raw_text_excerpt",
    manualMappingsJson: "manual_mappings_json",
    warningsAcknowledged: "warnings_acknowledged",
    rejectedReason: "rejected_reason",
    importedProductIdsJson: "imported_product_ids_json",
    importedAt: "imported_at",
    rejectedAt: "rejected_at",
    updatedAt: "updated_at",
  };

  const sets: string[] = [];
  const values: unknown[] = [id];
  let idx = 2;
  for (const [key, value] of Object.entries(patch)) {
    const column = columnMap[key];
    if (!column) continue;
    let stored: unknown = value;
    if (value instanceof Date) {
      stored = value.getTime();
    } else if (key === "warningsAcknowledged") {
      stored = value ? 1 : 0;
    }
    sets.push(`${column} = $${idx}`);
    values.push(stored);
    idx += 1;
  }
  if (sets.length === 0) return;
  await pool.query(
    `UPDATE document_extractions SET ${sets.join(", ")} WHERE id = $1`,
    values,
  );
}

export async function findShipmentCurrencyPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    currency: string;
    company_id: string;
  }>(
    `SELECT id, currency, company_id FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    currency: row.currency,
    companyId: row.company_id,
  };
}

export async function findProductIdsBySourceExtractionPostgres(
  extractionId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM products WHERE source_extraction_id = $1 LIMIT 1`,
    [extractionId],
  );
  return result.rows;
}

export async function listSkusForShipmentPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ sku: string }>(
    `SELECT sku FROM products WHERE shipment_id = $1`,
    [shipmentId],
  );
  return result.rows.map((row) => row.sku);
}

export type ProductInsertRow = {
  id: string;
  shipmentId: string;
  sku: string;
  productName: string | null;
  description: string;
  htsCode: string | null;
  countryOfOrigin: string;
  quantity: number;
  unitOfMeasure: string;
  unitPrice: number;
  grossWeight: number | null;
  netWeight: number | null;
  notes: string | null;
  sourceDocumentId: string | null;
  sourceExtractionId: string | null;
  sourceLineKey: string | null;
  sourceWorksheetName?: string | null;
  sourceWorksheetIndex?: number | null;
  sourceRowNumber?: number | null;
  sourceOriginalName?: string | null;
  sourceOriginalDescription?: string | null;
  sourceOriginalQuantity?: number | null;
  sourceExtendedValue?: number | null;
  sourceCountryOfOrigin?: string | null;
  sourceTariffCode?: string | null;
  documentHtsCode?: string | null;
  documentHtsLookup?: string | null;
  importOperationId?: string | null;
  unitPriceDerived?: number | null;
  skuGenerated?: number | null;
  importedSnapshotJson?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const PRODUCT_INSERT_COLUMNS = 34;
/** Keep Free approve/import under proxy/health timeouts (~5s). */
export const PRODUCT_INSERT_BATCH_SIZE = 25;

export async function insertProductPostgres(input: ProductInsertRow) {
  await insertProductsBatchPostgres([input]);
}

export async function insertProductsBatchPostgres(inputs: ProductInsertRow[]) {
  if (inputs.length === 0) return;
  const pool = getAppPostgresPool();
  const values: unknown[] = [];
  const placeholders = inputs.map((input, index) => {
    const offset = index * PRODUCT_INSERT_COLUMNS;
    values.push(
      input.id,
      input.shipmentId,
      input.sku,
      input.productName,
      input.description,
      input.htsCode,
      input.countryOfOrigin,
      input.quantity,
      input.unitOfMeasure,
      input.unitPrice,
      input.grossWeight,
      input.netWeight,
      input.notes,
      input.sourceDocumentId,
      input.sourceExtractionId,
      input.sourceLineKey,
      input.sourceWorksheetName ?? null,
      input.sourceWorksheetIndex ?? null,
      input.sourceRowNumber ?? null,
      input.sourceOriginalName ?? null,
      input.sourceOriginalDescription ?? null,
      input.sourceOriginalQuantity ?? null,
      input.sourceExtendedValue ?? null,
      input.sourceCountryOfOrigin ?? null,
      input.sourceTariffCode ?? null,
      input.documentHtsCode ?? null,
      input.documentHtsLookup ?? null,
      input.importOperationId ?? null,
      input.unitPriceDerived ?? null,
      input.skuGenerated ?? null,
      input.importedSnapshotJson ?? null,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    );
    const slots = Array.from(
      { length: PRODUCT_INSERT_COLUMNS },
      (_, col) => `$${offset + col + 1}`,
    );
    return `(${slots.join(",")})`;
  });

  await pool.query(
    `INSERT INTO products (
      id, shipment_id, sku, product_name, description, hts_code, country_of_origin,
      quantity, unit_of_measure, unit_price, gross_weight, net_weight, notes,
      source_document_id, source_extraction_id, source_line_key,
      source_worksheet_name, source_worksheet_index, source_row_number,
      source_original_name, source_original_description, source_original_quantity,
      source_extended_value, source_country_of_origin, source_tariff_code,
      document_hts_code, document_hts_lookup, import_operation_id, unit_price_derived, sku_generated,
      imported_snapshot_json, created_at, updated_at
    ) VALUES ${placeholders.join(",")}
    ON CONFLICT (shipment_id, source_document_id, source_worksheet_index, source_row_number)
    WHERE source_document_id IS NOT NULL
      AND source_row_number IS NOT NULL
      AND source_worksheet_index IS NOT NULL
    DO NOTHING`,
    values,
  );
}

export async function insertClassificationAttributesPostgres(
  productId: string,
  attributesJson: string,
  updatedAt: Date,
) {
  await insertClassificationAttributesBatchPostgres([
    { productId, attributesJson, updatedAt },
  ]);
}

export async function insertClassificationAttributesBatchPostgres(
  rows: Array<{
    productId: string;
    attributesJson: string;
    updatedAt: Date;
  }>,
) {
  if (rows.length === 0) return;
  const pool = getAppPostgresPool();
  const values: unknown[] = [];
  const placeholders = rows.map((row, index) => {
    const offset = index * 3;
    values.push(row.productId, row.attributesJson, row.updatedAt.getTime());
    return `($${offset + 1}, $${offset + 2}, $${offset + 3})`;
  });

  await pool.query(
    `INSERT INTO product_classification_attributes (product_id, attributes_json, updated_at)
     VALUES ${placeholders.join(",")}
     ON CONFLICT (product_id) DO UPDATE
     SET attributes_json = EXCLUDED.attributes_json,
         updated_at = EXCLUDED.updated_at`,
    values,
  );
}

export async function markComparisonsOutdatedPostgres(documentIds: string[]) {
  if (documentIds.length === 0) return;
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE document_comparisons
     SET status = 'outdated', updated_at = $2
     WHERE status = 'active'
       AND (invoice_document_id = ANY($1::text[])
         OR packing_list_document_id = ANY($1::text[]))`,
    [documentIds, Date.now()],
  );
}

export async function withPostgresTransaction<T>(
  fn: (client: {
    query: (
      text: string,
      values?: unknown[],
    ) => Promise<{ rows: unknown[] }>;
  }) => Promise<T>,
): Promise<T> {
  const pool = getAppPostgresPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export { createId };
