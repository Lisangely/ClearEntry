import type {
  CreateProductInput,
  ListProductsQuery,
  ProductTotals,
  UpdateProductInput,
} from "@clearentry/shared";
import { lineTotalMinor } from "@clearentry/shared";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isUniqueViolation,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { mapProduct } from "./products.mapper";

type ProductRow = {
  id: string;
  shipment_id: string;
  sku: string;
  product_name: string | null;
  description: string;
  hts_code: string | null;
  country_of_origin: string;
  quantity: number | string;
  unit_of_measure: string;
  unit_price: number | string;
  gross_weight: number | string | null;
  net_weight: number | string | null;
  notes: string | null;
  source_document_id: string | null;
  source_extraction_id: string | null;
  source_line_key: string | null;
  source_worksheet_name?: string | null;
  source_worksheet_index?: number | null;
  source_row_number?: number | null;
  source_extended_value?: number | string | null;
  document_hts_code?: string | null;
  document_hts_lookup?: string | null;
  source_tariff_code?: string | null;
  import_operation_id?: string | null;
  is_returned_goods?: number | null;
  document_chapter98_hts_code?: string | null;
  chapter98_hts_code?: string | null;
  chapter98_validation_status?: string | null;
  returned_goods_status?: string | null;
  return_reason?: string | null;
  original_export_date?: string | null;
  return_date?: string | null;
  country_of_export?: string | null;
  returned_goods_evidence_json?: string | null;
  chapter98_eligibility_status?: string | null;
  chapter98_review_notes?: string | null;
  chapter98_approval_method?: string | null;
  chapter98_hts_edition?: string | null;
  chapter98_mapping_json?: string | null;
  unit_price_derived?: number | null;
  sku_generated?: number | null;
  created_at: number | string;
  updated_at: number | string;
  currency?: string;
};

function normalizeOptional(value: string | null | undefined) {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function toProductShape(row: ProductRow) {
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    sku: row.sku,
    productName: row.product_name,
    description: row.description,
    htsCode: row.hts_code,
    countryOfOrigin: row.country_of_origin,
    quantity: Number(row.quantity),
    unitOfMeasure: row.unit_of_measure,
    unitPrice: Number(row.unit_price),
    grossWeight: row.gross_weight == null ? null : Number(row.gross_weight),
    netWeight: row.net_weight == null ? null : Number(row.net_weight),
    notes: row.notes,
    sourceDocumentId: row.source_document_id,
    sourceExtractionId: row.source_extraction_id,
    sourceLineKey: row.source_line_key,
    sourceWorksheetName: row.source_worksheet_name ?? null,
    sourceWorksheetIndex:
      row.source_worksheet_index == null ? null : Number(row.source_worksheet_index),
    sourceRowNumber: row.source_row_number == null ? null : Number(row.source_row_number),
    sourceExtendedValue:
      row.source_extended_value == null ? null : Number(row.source_extended_value),
    documentHtsCode: row.document_hts_code ?? null,
    documentHtsLookup: row.document_hts_lookup ?? null,
    sourceTariffCode: row.source_tariff_code ?? null,
    importOperationId: row.import_operation_id ?? null,
    isReturnedGoods:
      row.is_returned_goods == null ? null : Boolean(row.is_returned_goods),
    documentChapter98HtsCode: row.document_chapter98_hts_code ?? null,
    chapter98HtsCode: row.chapter98_hts_code ?? null,
    chapter98ValidationStatus: row.chapter98_validation_status ?? null,
    returnedGoodsStatus: row.returned_goods_status ?? null,
    returnReason: row.return_reason ?? null,
    originalExportDate: row.original_export_date ?? null,
    returnDate: row.return_date ?? null,
    countryOfExport: row.country_of_export ?? null,
    returnedGoodsEvidenceJson: row.returned_goods_evidence_json ?? null,
    chapter98EligibilityStatus: row.chapter98_eligibility_status ?? null,
    chapter98ReviewNotes: row.chapter98_review_notes ?? null,
    chapter98ApprovalMethod: row.chapter98_approval_method ?? null,
    chapter98HtsEdition: row.chapter98_hts_edition ?? null,
    chapter98MappingJson: row.chapter98_mapping_json ?? null,
    unitPriceDerived: Boolean(row.unit_price_derived),
    skuGenerated: Boolean(row.sku_generated),
    sourceOriginalName: null,
    sourceOriginalDescription: null,
    sourceOriginalQuantity: null,
    sourceCountryOfOrigin: null,
    importedSnapshotJson: null,
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

async function getShipmentCurrency(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string; currency: string }>(
    `SELECT id, currency FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  const shipment = result.rows[0];
  if (!shipment) {
    throw new HttpError(404, "Shipment not found");
  }
  return shipment;
}

export async function getShipmentProductTotalsPostgres(
  shipmentId: string,
  currency?: string,
): Promise<ProductTotals> {
  const pool = getAppPostgresPool();
  let resolvedCurrency = currency;
  if (!resolvedCurrency) {
    const shipment = await getShipmentCurrency(shipmentId);
    resolvedCurrency = shipment.currency;
  }

  const result = await pool.query<{
    quantity: number | string;
    unit_price: number | string;
  }>(
    `SELECT quantity, unit_price FROM products WHERE shipment_id = $1`,
    [shipmentId],
  );

  let totalQuantity = 0;
  let totalDeclaredValue = 0;
  for (const row of result.rows) {
    const quantity = Number(row.quantity);
    const unitPrice = Number(row.unit_price);
    totalQuantity += quantity;
    totalDeclaredValue += lineTotalMinor(quantity, unitPrice);
  }

  return {
    productCount: result.rows.length,
    totalQuantity,
    totalDeclaredValue,
    currency: resolvedCurrency,
  };
}

async function ensureSkuAvailable(
  shipmentId: string,
  sku: string,
  excludeId?: string,
) {
  const pool = getAppPostgresPool();
  const result = excludeId
    ? await pool.query<{ id: string }>(
        `SELECT id FROM products
         WHERE shipment_id = $1 AND sku = $2 AND id <> $3
         LIMIT 1`,
        [shipmentId, sku, excludeId],
      )
    : await pool.query<{ id: string }>(
        `SELECT id FROM products
         WHERE shipment_id = $1 AND sku = $2
         LIMIT 1`,
        [shipmentId, sku],
      );
  if (result.rows[0]) {
    throw new HttpError(409, "SKU already exists on this shipment", {
      field: "sku",
    });
  }
}

async function findProduct(id: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ProductRow>(
    `SELECT p.*, s.currency
     FROM products p
     INNER JOIN shipments s ON s.id = p.shipment_id
     WHERE p.id = $1
     LIMIT 1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    product: toProductShape(row),
    currency: row.currency ?? "USD",
  };
}

export async function listProductsPostgres(
  shipmentId: string,
  query: ListProductsQuery = {},
) {
  const shipment = await getShipmentCurrency(shipmentId);
  const pool = getAppPostgresPool();
  const values: unknown[] = [shipmentId];
  let where = `p.shipment_id = $1`;
  if (query.search) {
    values.push(`%${query.search}%`);
    where += ` AND (
      p.sku ILIKE $2 OR p.product_name ILIKE $2 OR p.description ILIKE $2
      OR p.hts_code ILIKE $2 OR p.country_of_origin ILIKE $2
    )`;
  }
  const result = await pool.query<ProductRow>(
    `SELECT p.* FROM products p
     WHERE ${where}
     ORDER BY p.sku ASC`,
    values,
  );
  const data = result.rows.map((row) =>
    mapProduct(toProductShape(row), shipment.currency),
  );
  const meta = await getShipmentProductTotalsPostgres(
    shipmentId,
    shipment.currency,
  );
  return { data, meta };
}

export async function createProductPostgres(
  shipmentId: string,
  input: CreateProductInput,
) {
  const shipment = await getShipmentCurrency(shipmentId);
  await ensureSkuAvailable(shipmentId, input.sku);
  const id = createId();
  const now = Date.now();
  const pool = getAppPostgresPool();
  try {
    await pool.query(
      `INSERT INTO products (
        id, shipment_id, sku, product_name, description, hts_code, country_of_origin,
        quantity, unit_of_measure, unit_price, gross_weight, net_weight, notes,
        created_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
      )`,
      [
        id,
        shipmentId,
        input.sku,
        normalizeOptional(input.productName),
        input.description,
        normalizeOptional(input.htsCode),
        input.countryOfOrigin,
        input.quantity,
        input.unitOfMeasure,
        input.unitPrice,
        input.grossWeight ?? null,
        input.netWeight ?? null,
        normalizeOptional(input.notes),
        now,
        now,
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "SKU already exists on this shipment", {
        field: "sku",
      });
    }
    throw error;
  }

  const created = await findProduct(id);
  if (!created) {
    throw new HttpError(500, "Product was not created");
  }
  const meta = await getShipmentProductTotalsPostgres(
    shipmentId,
    shipment.currency,
  );
  return {
    data: mapProduct(created.product, created.currency),
    meta,
    productId: id,
    htsCode: created.product.htsCode,
  };
}

export async function updateProductPostgres(
  id: string,
  input: UpdateProductInput,
) {
  const existing = await findProduct(id);
  if (!existing) {
    throw new HttpError(404, "Product not found");
  }
  if (input.sku && input.sku !== existing.product.sku) {
    await ensureSkuAvailable(existing.product.shipmentId, input.sku, id);
  }

  const sets: string[] = [`updated_at = $2`];
  const values: unknown[] = [id, Date.now()];
  let idx = 3;
  const add = (column: string, value: unknown) => {
    sets.push(`${column} = $${idx}`);
    values.push(value);
    idx += 1;
  };

  if (input.sku !== undefined) add("sku", input.sku);
  if (input.productName !== undefined) {
    add("product_name", normalizeOptional(input.productName));
  }
  if (input.description !== undefined) add("description", input.description);
  if (input.htsCode !== undefined) {
    add("hts_code", normalizeOptional(input.htsCode));
  }
  if (input.countryOfOrigin !== undefined) {
    add("country_of_origin", input.countryOfOrigin);
  }
  if (input.quantity !== undefined) add("quantity", input.quantity);
  if (input.unitOfMeasure !== undefined) {
    add("unit_of_measure", input.unitOfMeasure);
  }
  if (input.unitPrice !== undefined) add("unit_price", input.unitPrice);
  if (input.grossWeight !== undefined) add("gross_weight", input.grossWeight);
  if (input.netWeight !== undefined) add("net_weight", input.netWeight);
  if (input.notes !== undefined) add("notes", normalizeOptional(input.notes));

  const pool = getAppPostgresPool();
  try {
    await pool.query(
      `UPDATE products SET ${sets.join(", ")} WHERE id = $1`,
      values,
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "SKU already exists on this shipment", {
        field: "sku",
      });
    }
    throw error;
  }

  const updated = await findProduct(id);
  if (!updated) {
    throw new HttpError(404, "Product not found");
  }
  const meta = await getShipmentProductTotalsPostgres(
    updated.product.shipmentId,
    updated.currency,
  );
  return {
    data: mapProduct(updated.product, updated.currency),
    meta,
    product: updated.product,
    previous: existing.product,
    shouldScreen:
      input.productName !== undefined ||
      input.description !== undefined ||
      input.htsCode !== undefined ||
      input.countryOfOrigin !== undefined ||
      input.notes !== undefined,
    shouldResearch:
      input.productName !== undefined || input.description !== undefined,
    shouldValidateHts: Boolean(
      updated.product.htsCode?.trim() &&
        (input.htsCode !== undefined ||
          input.productName !== undefined ||
          input.description !== undefined ||
          input.notes !== undefined),
    ),
  };
}

export async function removeProductPostgres(id: string) {
  const existing = await findProduct(id);
  if (!existing) {
    throw new HttpError(404, "Product not found");
  }
  const pool = getAppPostgresPool();
  await pool.query(`DELETE FROM products WHERE id = $1`, [id]);
  const meta = await getShipmentProductTotalsPostgres(
    existing.product.shipmentId,
    existing.currency,
  );
  return { meta };
}
