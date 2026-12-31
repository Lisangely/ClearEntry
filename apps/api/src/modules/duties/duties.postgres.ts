import { fromMinorUnits, type DutyEstimate } from "@clearentry/shared";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { withPostgresTransaction } from "../extractions/extractions.postgres";
import { findShipmentCurrencyPostgres } from "../extractions/extractions.postgres";

type DutyEstimateRow = {
  id: string;
  shipment_id: string;
  product_id: string;
  hts_code: string;
  hts_edition_id: string | null;
  hts_edition_label: string | null;
  origin_country: string;
  customs_value: number | string;
  currency: string;
  entry_date: string | null;
  general_rate_raw: string | null;
  rate_type: string;
  base_duty_amount: number | string | null;
  additional_duty_amount: number | string | null;
  estimated_total_duty: number | string | null;
  calculation_status: string;
  calculation_notes_json: string;
  formula: string | null;
  additional_duty_status: string;
  review_notes: string | null;
  override_reason: string | null;
  is_stale: number | string | boolean;
  superseded_by_id: string | null;
  created_at: number | string;
  updated_at: number | string;
};

type ProductRow = {
  id: string;
  shipment_id: string;
  sku: string;
  hts_code: string | null;
  country_of_origin: string;
};

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function parseNotes(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item));
  } catch {
    return [];
  }
}

function numOrNull(value: number | string | null | undefined) {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function mapDutyEstimatePg(row: DutyEstimateRow): DutyEstimate {
  const baseDuty = numOrNull(row.base_duty_amount);
  const additionalDuty = numOrNull(row.additional_duty_amount);
  const totalDuty = numOrNull(row.estimated_total_duty);
  const customsValue = numOrNull(row.customs_value) ?? 0;

  return {
    id: row.id,
    shipmentId: row.shipment_id,
    productId: row.product_id,
    htsCode: row.hts_code,
    htsEditionId: row.hts_edition_id,
    htsEditionLabel: row.hts_edition_label,
    originCountry: row.origin_country,
    customsValue: fromMinorUnits(customsValue),
    currency: row.currency,
    entryDate: row.entry_date,
    generalRateRaw: row.general_rate_raw,
    rateType: row.rate_type as DutyEstimate["rateType"],
    baseDutyAmount: baseDuty == null ? null : fromMinorUnits(baseDuty),
    additionalDutyAmount:
      additionalDuty == null ? null : fromMinorUnits(additionalDuty),
    estimatedTotalDuty: totalDuty == null ? null : fromMinorUnits(totalDuty),
    calculationStatus: row.calculation_status as DutyEstimate["calculationStatus"],
    calculationNotes: parseNotes(row.calculation_notes_json),
    formula: row.formula,
    additionalDutyStatus: row.additional_duty_status,
    reviewNotes: row.review_notes,
    isStale: Boolean(Number(row.is_stale)),
    createdAt:
      toIso(requireEpochMs(row.created_at)) ?? new Date(0).toISOString(),
    updatedAt:
      toIso(requireEpochMs(row.updated_at)) ?? new Date(0).toISOString(),
  };
}

export async function getProductWithShipmentPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<
    ProductRow & { currency: string; shipment_id_ref: string }
  >(
    `SELECT p.id, p.shipment_id, p.sku, p.hts_code, p.country_of_origin,
            p.is_returned_goods, p.chapter98_hts_code, p.chapter98_eligibility_status,
            s.id AS shipment_id_ref, s.currency
     FROM products p
     INNER JOIN shipments s ON s.id = p.shipment_id
     WHERE p.id = $1
     LIMIT 1`,
    [productId],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    product: {
      id: row.id,
      shipmentId: row.shipment_id,
      sku: row.sku,
      htsCode: row.hts_code,
      countryOfOrigin: row.country_of_origin,
      isReturnedGoods: Boolean(
        (row as { is_returned_goods?: number | null }).is_returned_goods,
      ),
      chapter98HtsCode:
        (row as { chapter98_hts_code?: string | null }).chapter98_hts_code ??
        null,
      chapter98EligibilityStatus:
        (row as { chapter98_eligibility_status?: string | null })
          .chapter98_eligibility_status ?? null,
    },
    shipment: { id: row.shipment_id_ref, currency: row.currency },
  };
}

export async function getLatestDutyEstimateForProductPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<DutyEstimateRow>(
    `SELECT * FROM duty_estimates
     WHERE product_id = $1 AND superseded_by_id IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function getDutyEstimateByIdPostgres(estimateId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<DutyEstimateRow>(
    `SELECT * FROM duty_estimates WHERE id = $1 LIMIT 1`,
    [estimateId],
  );
  return result.rows[0] ?? null;
}

export async function requireShipmentPostgres(shipmentId: string) {
  const shipment = await findShipmentCurrencyPostgres(shipmentId);
  if (!shipment) {
    throw new HttpError(404, "Shipment not found");
  }
  return shipment;
}

export async function listProductsForShipmentPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ProductRow>(
    `SELECT id, shipment_id, sku, hts_code, country_of_origin
     FROM products
     WHERE shipment_id = $1
     ORDER BY sku ASC`,
    [shipmentId],
  );
  return result.rows;
}

export async function listTariffReviewsForProductPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ applicability_status: string }>(
    `SELECT applicability_status FROM product_tariff_reviews
     WHERE product_id = $1 AND superseded_by_id IS NULL`,
    [productId],
  );
  return result.rows;
}

export async function listAdcvdReviewsForProductPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ scope_review_status: string }>(
    `SELECT scope_review_status FROM product_adcvd_reviews
     WHERE product_id = $1 AND superseded_by_id IS NULL`,
    [productId],
  );
  return result.rows;
}

export type DutyEstimateInsert = {
  id: string;
  shipmentId: string;
  productId: string;
  htsCode: string;
  htsEditionId: string;
  htsEditionLabel: string;
  originCountry: string;
  customsValue: number;
  currency: string;
  entryDate: string | null;
  generalRateRaw: string | null;
  rateType: string;
  baseDutyAmount: number | null;
  additionalDutyAmount: number | null;
  estimatedTotalDuty: number | null;
  calculationStatus: string;
  calculationNotesJson: string;
  formula: string | null;
  additionalDutyStatus: string;
};

export async function insertDutyEstimateSupersedingPostgres(input: {
  estimate: DutyEstimateInsert;
  supersedeId: string | null;
  nowMs: number;
}) {
  await withPostgresTransaction(async (client) => {
    if (input.supersedeId) {
      await client.query(
        `UPDATE duty_estimates
         SET is_stale = 1,
             calculation_status = CASE
               WHEN calculation_status = 'approved_estimate' THEN 'stale'
               ELSE calculation_status
             END,
             superseded_by_id = $2,
             updated_at = $3
         WHERE id = $1`,
        [input.supersedeId, input.estimate.id, input.nowMs],
      );
    }

    const e = input.estimate;
    await client.query(
      `INSERT INTO duty_estimates (
         id, shipment_id, product_id, hts_code, hts_edition_id, hts_edition_label,
         origin_country, customs_value, currency, entry_date, general_rate_raw,
         rate_type, base_duty_amount, additional_duty_amount, estimated_total_duty,
         calculation_status, calculation_notes_json, formula, additional_duty_status,
         review_notes, override_reason, is_stale, superseded_by_id, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
         $16, $17, $18, $19, NULL, NULL, 0, NULL, $20, $20
       )`,
      [
        e.id,
        e.shipmentId,
        e.productId,
        e.htsCode,
        e.htsEditionId,
        e.htsEditionLabel,
        e.originCountry,
        e.customsValue,
        e.currency,
        e.entryDate,
        e.generalRateRaw,
        e.rateType,
        e.baseDutyAmount,
        e.additionalDutyAmount,
        e.estimatedTotalDuty,
        e.calculationStatus,
        e.calculationNotesJson,
        e.formula,
        e.additionalDutyStatus,
        input.nowMs,
      ],
    );
  });
}

/** Mark all active duty estimates for a product stale (e.g. after HTS change). */
export async function markDutyEstimatesStaleForProductPostgres(
  productId: string,
  nowMs: number,
) {
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE duty_estimates
     SET is_stale = 1,
         calculation_status = 'stale',
         updated_at = $2
     WHERE product_id = $1
       AND COALESCE(is_stale, 0) = 0`,
    [productId, nowMs],
  );
}

export async function updateDutyEstimatePostgres(
  estimateId: string,
  input: {
    calculationStatus: string;
    reviewNotes: string | null;
    overrideReason: string | null;
    baseDutyAmount: number | null;
    estimatedTotalDuty: number | null;
    nowMs: number;
  },
) {
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE duty_estimates
     SET calculation_status = $2,
         review_notes = $3,
         override_reason = $4,
         base_duty_amount = $5,
         estimated_total_duty = $6,
         updated_at = $7
     WHERE id = $1`,
    [
      estimateId,
      input.calculationStatus,
      input.reviewNotes,
      input.overrideReason,
      input.baseDutyAmount,
      input.estimatedTotalDuty,
      input.nowMs,
    ],
  );

  const row = await getDutyEstimateByIdPostgres(estimateId);
  if (!row) {
    throw new HttpError(404, "Duty estimate not found");
  }
  return mapDutyEstimatePg(row);
}