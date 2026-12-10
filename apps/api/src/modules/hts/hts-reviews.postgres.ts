import type { HtsClassificationReview } from "@clearentry/shared";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { updateProductHtsCodePostgres } from "./hts-recommendation.postgres";

export type HtsClassificationReviewRow = {
  id: string;
  product_id: string;
  shipment_id: string;
  original_hts_code: string | null;
  selected_hts_code: string | null;
  validation_status: string;
  review_status: string;
  review_notes: string | null;
  flagged_for_additional_review: number | string;
  reference_edition_id: string | null;
  reference_edition_label: string | null;
  confirmed_at: number | string | null;
  reviewer_identifier: string | null;
  created_at: number | string;
  updated_at: number | string;
};

type ProductRow = {
  id: string;
  shipment_id: string;
  sku: string;
  description: string;
  country_of_origin: string;
  hts_code: string | null;
  quantity: number | string;
  unit_of_measure: string;
  unit_price: number | string;
  source_document_id: string | null;
};

function toIso(value: number | string | null | undefined) {
  if (value == null) return null;
  const ms = requireEpochMs(value);
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function mapReviewPg(row: HtsClassificationReviewRow): HtsClassificationReview {
  return {
    id: row.id,
    productId: row.product_id,
    shipmentId: row.shipment_id,
    originalHtsCode: row.original_hts_code,
    selectedHtsCode: row.selected_hts_code,
    validationStatus:
      row.validation_status as HtsClassificationReview["validationStatus"],
    reviewStatus: row.review_status as HtsClassificationReview["reviewStatus"],
    reviewNotes: row.review_notes,
    flaggedForAdditionalReview: Number(row.flagged_for_additional_review) === 1,
    referenceEditionId: row.reference_edition_id,
    referenceEditionLabel: row.reference_edition_label,
    confirmedAt: toIso(row.confirmed_at),
    reviewerIdentifier: row.reviewer_identifier,
    createdAt: toIso(row.created_at) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
  };
}

export async function requireShipmentExistsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  if (!result.rows[0]) {
    throw new HttpError(404, "Shipment not found");
  }
}

export async function loadProductWithShipmentAndSourceDocPostgres(
  productId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<
    ProductRow & {
      shipment_currency: string;
      source_document_filename: string | null;
    }
  >(
    `SELECT p.id,
            p.shipment_id,
            p.sku,
            p.description,
            p.country_of_origin,
            p.hts_code,
            p.quantity,
            p.unit_of_measure,
            p.unit_price,
            p.source_document_id,
            s.currency AS shipment_currency,
            d.original_filename AS source_document_filename
     FROM products p
     INNER JOIN shipments s ON s.id = p.shipment_id
     LEFT JOIN documents d ON d.id = p.source_document_id
     WHERE p.id = $1
     LIMIT 1`,
    [productId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new HttpError(404, "Product not found");
  }
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    sku: row.sku,
    description: row.description,
    countryOfOrigin: row.country_of_origin,
    htsCode: row.hts_code,
    quantity: Number(row.quantity),
    unitOfMeasure: row.unit_of_measure,
    unitPrice: Number(row.unit_price),
    currency: row.shipment_currency,
    sourceDocumentId: row.source_document_id,
    sourceDocumentFilename: row.source_document_filename ?? null,
  };
}

export async function loadProductByIdPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ProductRow>(
    `SELECT id, shipment_id, sku, description, country_of_origin, hts_code,
            quantity, unit_of_measure, unit_price, source_document_id
     FROM products WHERE id = $1 LIMIT 1`,
    [productId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new HttpError(404, "Product not found");
  }
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    sku: row.sku,
    description: row.description,
    countryOfOrigin: row.country_of_origin,
    htsCode: row.hts_code,
    quantity: Number(row.quantity),
    unitOfMeasure: row.unit_of_measure,
    unitPrice: Number(row.unit_price),
    sourceDocumentId: row.source_document_id,
  };
}

export async function listProductsForShipmentPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ProductRow>(
    `SELECT id, shipment_id, sku, description, country_of_origin, hts_code,
            quantity, unit_of_measure, unit_price, source_document_id
     FROM products
     WHERE shipment_id = $1
     ORDER BY sku ASC`,
    [shipmentId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    shipmentId: row.shipment_id,
    sku: row.sku,
    description: row.description,
    countryOfOrigin: row.country_of_origin,
    htsCode: row.hts_code,
    quantity: Number(row.quantity),
    unitOfMeasure: row.unit_of_measure,
    unitPrice: Number(row.unit_price),
    sourceDocumentId: row.source_document_id,
  }));
}

export async function listClassificationReviewsByProductIdPostgres(
  productId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<HtsClassificationReviewRow>(
    `SELECT * FROM hts_classification_reviews
     WHERE product_id = $1
     ORDER BY created_at DESC`,
    [productId],
  );
  return result.rows;
}

export async function getClassificationReviewByIdPostgres(reviewId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<HtsClassificationReviewRow>(
    `SELECT * FROM hts_classification_reviews WHERE id = $1 LIMIT 1`,
    [reviewId],
  );
  const row = result.rows[0];
  if (!row) {
    throw new HttpError(404, "HTS review not found");
  }
  return row;
}

export async function getLatestClassificationReviewByProductIdPostgres(
  productId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<HtsClassificationReviewRow>(
    `SELECT * FROM hts_classification_reviews
     WHERE product_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export type InsertHtsClassificationReviewInput = {
  id: string;
  productId: string;
  shipmentId: string;
  originalHtsCode: string | null;
  selectedHtsCode: string | null;
  validationStatus: string;
  reviewStatus: string;
  reviewNotes: string | null;
  flaggedForAdditionalReview: boolean;
  referenceEditionId: string | null;
  referenceEditionLabel: string | null;
  confirmedAt: Date | null;
  reviewerIdentifier: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export async function insertHtsClassificationReviewPostgres(
  input: InsertHtsClassificationReviewInput,
) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO hts_classification_reviews (
       id, product_id, shipment_id, original_hts_code, selected_hts_code,
       validation_status, review_status, review_notes, flagged_for_additional_review,
       reference_edition_id, reference_edition_label, confirmed_at,
       reviewer_identifier, created_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
     )`,
    [
      input.id,
      input.productId,
      input.shipmentId,
      input.originalHtsCode,
      input.selectedHtsCode,
      input.validationStatus,
      input.reviewStatus,
      input.reviewNotes,
      input.flaggedForAdditionalReview ? 1 : 0,
      input.referenceEditionId,
      input.referenceEditionLabel,
      input.confirmedAt ? input.confirmedAt.getTime() : null,
      input.reviewerIdentifier,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
}

export type UpdateHtsClassificationReviewInput = {
  reviewId: string;
  selectedHtsCode: string | null;
  validationStatus: string;
  reviewStatus: string;
  reviewNotes: string | null;
  flaggedForAdditionalReview: boolean;
  referenceEditionId: string | null;
  referenceEditionLabel: string | null;
  confirmedAt: Date | null;
  updatedAt: Date;
};

export async function updateHtsClassificationReviewPostgres(
  input: UpdateHtsClassificationReviewInput,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query(
    `UPDATE hts_classification_reviews SET
       selected_hts_code = $2,
       validation_status = $3,
       review_status = $4,
       review_notes = $5,
       flagged_for_additional_review = $6,
       reference_edition_id = $7,
       reference_edition_label = $8,
       confirmed_at = $9,
       updated_at = $10
     WHERE id = $1`,
    [
      input.reviewId,
      input.selectedHtsCode,
      input.validationStatus,
      input.reviewStatus,
      input.reviewNotes,
      input.flaggedForAdditionalReview ? 1 : 0,
      input.referenceEditionId,
      input.referenceEditionLabel,
      input.confirmedAt ? input.confirmedAt.getTime() : null,
      input.updatedAt.getTime(),
    ],
  );
  if (result.rowCount === 0) {
    throw new HttpError(404, "HTS review not found");
  }
}

export { updateProductHtsCodePostgres };