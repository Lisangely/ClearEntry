import {
  productClassificationAttributesSchema,
  type ProductClassificationAttributes,
} from "@clearentry/shared";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";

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
  created_at: number | string;
  updated_at: number | string;
};

type ShipmentRow = {
  id: string;
  company_id: string;
  reference: string;
  currency: string;
};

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
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

function toShipmentShape(row: ShipmentRow) {
  return {
    id: row.id,
    companyId: row.company_id,
    reference: row.reference,
    currency: row.currency,
  };
}

function parseJsonObject<T extends Record<string, unknown>>(
  raw: string | null | undefined,
  fallback: T,
): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as T)
      : fallback;
  } catch {
    return fallback;
  }
}

export async function assertShipmentExistsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  if (!result.rows[0]) {
    throw new HttpError(404, "Shipment not found");
  }
}

export async function listProductsForShipmentPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ProductRow>(
    `SELECT * FROM products WHERE shipment_id = $1 ORDER BY sku ASC`,
    [shipmentId],
  );
  return result.rows.map(toProductShape);
}

export async function loadProductWithShipmentPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ProductRow & ShipmentRow>(
    `SELECT p.*,
            s.id AS shipment_id_join,
            s.company_id,
            s.reference,
            s.currency
     FROM products p
     INNER JOIN shipments s ON s.id = p.shipment_id
     WHERE p.id = $1
     LIMIT 1`,
    [productId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new HttpError(404, "Product not found");
  }
  return {
    product: toProductShape(row),
    shipment: toShipmentShape({
      id: row.shipment_id,
      company_id: row.company_id,
      reference: row.reference,
      currency: row.currency,
    }),
  };
}

export async function loadClassificationAttributesPostgres(
  productId: string,
): Promise<ProductClassificationAttributes> {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ attributes_json: string }>(
    `SELECT attributes_json
     FROM product_classification_attributes
     WHERE product_id = $1
     LIMIT 1`,
    [productId],
  );
  if (!result.rows[0]) return {};
  return productClassificationAttributesSchema.parse(
    parseJsonObject(result.rows[0].attributes_json, {}),
  );
}

export async function saveClassificationAttributesPostgres(
  productId: string,
  attributes: ProductClassificationAttributes,
): Promise<ProductClassificationAttributes> {
  const pool = getAppPostgresPool();
  const existing = await pool.query<{ attributes_json: string }>(
    `SELECT attributes_json
     FROM product_classification_attributes
     WHERE product_id = $1
     LIMIT 1`,
    [productId],
  );
  const merged = {
    ...(existing.rows[0]
      ? parseJsonObject(existing.rows[0].attributes_json, {})
      : {}),
    ...attributes,
  };
  const payload = JSON.stringify(merged);
  const now = Date.now();
  await pool.query(
    `INSERT INTO product_classification_attributes (product_id, attributes_json, updated_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (product_id) DO UPDATE
     SET attributes_json = EXCLUDED.attributes_json,
         updated_at = EXCLUDED.updated_at`,
    [productId, payload, now],
  );
  return productClassificationAttributesSchema.parse(merged);
}

export async function updateProductHtsCodePostgres(
  productId: string,
  htsCode: string,
  updatedAt: Date,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query(
    `UPDATE products
     SET hts_code = $2, updated_at = $3
     WHERE id = $1`,
    [productId, htsCode, updatedAt.getTime()],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "Product not found");
  }
}
