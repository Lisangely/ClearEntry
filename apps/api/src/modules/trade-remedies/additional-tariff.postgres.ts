import { createHash } from "node:crypto";
import {
  TRADE_REMEDY_DISCLAIMER,
  importTariffMeasuresBatchSchema,
  reviewProductTariffSchema,
  type ImportTariffMeasuresBatchInput,
  type ProductAdditionalTariffsPayload,
  type ProductTariffReview,
  type ReviewProductTariffInput,
  type TariffMeasure,
  type TradeRemediesShipmentSummary,
} from "@clearentry/shared";
import { env } from "../../config";
import { createId } from "../../database/ids";
import { getAppPostgresPool, requireEpochMs } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { getActiveOrLatestHtsEditionPostgres } from "../hts/hts.postgres";
import { evaluateMeasureApplicability } from "./measure-evaluation";

type TariffMeasureRow = {
  id: string;
  measure_type: string;
  official_identifier: string;
  description: string;
  country_scope: string | null;
  hts_scope: string | null;
  legal_conditions: string | null;
  effective_from: string | null;
  effective_to: string | null;
  publication_date: string | null;
  raw_rate_expression: string | null;
  source_url: string;
  source_document: string | null;
  verified_at: number | string | null;
  data_status: string;
  exclusion_notes: string | null;
  cumulative_treatment: string;
  content_checksum: string | null;
  retrieved_at: number | string;
  created_at: number | string;
  updated_at: number | string;
};

type ProductTariffReviewRow = {
  id: string;
  shipment_id: string;
  product_id: string;
  tariff_measure_id: string;
  applicability_status: string;
  evidence_reference: string | null;
  notes: string | null;
  hts_code: string | null;
  hts_edition_id: string | null;
  origin_country: string | null;
  entry_date: string | null;
  review_version: number | string;
  reviewed_at: number | string | null;
  is_stale: number | string;
  superseded_by_id: string | null;
  created_at: number | string;
  updated_at: number | string;
};

type ProductRow = {
  id: string;
  shipment_id: string;
  sku: string;
  description: string;
  hts_code: string | null;
  country_of_origin: string;
};

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function measureChecksum(input: {
  officialIdentifier: string;
  measureType: string;
  description: string;
  countryScope: string | null;
  htsScope: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  rawRateExpression: string | null;
  sourceUrl: string;
}) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function mapMeasure(row: TariffMeasureRow): TariffMeasure {
  return {
    id: row.id,
    measureType: row.measure_type as TariffMeasure["measureType"],
    officialIdentifier: row.official_identifier,
    description: row.description,
    countryScope: row.country_scope,
    htsScope: row.hts_scope,
    legalConditions: row.legal_conditions,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    publicationDate: row.publication_date,
    rawRateExpression: row.raw_rate_expression,
    sourceUrl: row.source_url,
    sourceDocument: row.source_document,
    verifiedAt:
      row.verified_at == null ? null : toIso(requireEpochMs(row.verified_at)),
    dataStatus: row.data_status as TariffMeasure["dataStatus"],
    exclusionNotes: row.exclusion_notes,
    cumulativeTreatment:
      row.cumulative_treatment as TariffMeasure["cumulativeTreatment"],
    retrievedAt:
      toIso(requireEpochMs(row.retrieved_at)) ?? new Date(0).toISOString(),
    createdAt: toIso(requireEpochMs(row.created_at)) ?? new Date(0).toISOString(),
    updatedAt: toIso(requireEpochMs(row.updated_at)) ?? new Date(0).toISOString(),
  };
}

function mapReview(
  row: ProductTariffReviewRow,
  measure?: TariffMeasureRow,
): ProductTariffReview {
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    productId: row.product_id,
    tariffMeasureId: row.tariff_measure_id,
    applicabilityStatus:
      row.applicability_status as ProductTariffReview["applicabilityStatus"],
    evidenceReference: row.evidence_reference,
    notes: row.notes,
    htsCode: row.hts_code,
    htsEditionId: row.hts_edition_id,
    originCountry: row.origin_country,
    entryDate: row.entry_date,
    reviewVersion: Number(row.review_version),
    reviewedAt:
      row.reviewed_at == null ? null : toIso(requireEpochMs(row.reviewed_at)),
    isStale: Boolean(Number(row.is_stale)),
    createdAt: toIso(requireEpochMs(row.created_at)) ?? new Date(0).toISOString(),
    updatedAt: toIso(requireEpochMs(row.updated_at)) ?? new Date(0).toISOString(),
    measure: measure ? mapMeasure(measure) : undefined,
  };
}

async function fetchTariffMeasureRow(measureId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<TariffMeasureRow>(
    `SELECT * FROM tariff_measures WHERE id = $1 LIMIT 1`,
    [measureId],
  );
  return result.rows[0] ?? null;
}

async function latestReviewForMeasure(productId: string, measureId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ProductTariffReviewRow>(
    `SELECT * FROM product_tariff_reviews
     WHERE product_id = $1
       AND tariff_measure_id = $2
       AND superseded_by_id IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [productId, measureId],
  );
  const review = result.rows[0];
  if (!review) return null;
  const measure = await fetchTariffMeasureRow(measureId);
  if (!measure) return null;
  return { review, measure };
}

async function latestClassificationConfirmed(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ review_status: string }>(
    `SELECT review_status FROM hts_classification_reviews
     WHERE product_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [productId],
  );
  return result.rows[0]?.review_status === "confirmed";
}

async function latestDutyBase(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    entry_date: string | null;
    base_duty_amount: number | string | null;
  }>(
    `SELECT entry_date, base_duty_amount FROM duty_estimates
     WHERE product_id = $1 AND superseded_by_id IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function listTariffMeasuresPostgres(filters?: {
  measureType?: string;
  q?: string;
}) {
  const pool = getAppPostgresPool();
  const result = await pool.query<TariffMeasureRow>(
    `SELECT * FROM tariff_measures ORDER BY updated_at DESC`,
  );
  let filtered = result.rows;
  if (filters?.measureType) {
    filtered = filtered.filter(
      (row) => row.measure_type === filters.measureType,
    );
  }
  if (filters?.q?.trim()) {
    const q = filters.q.trim().toLowerCase();
    filtered = filtered.filter(
      (row) =>
        row.official_identifier.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        (row.hts_scope?.toLowerCase().includes(q) ?? false),
    );
  }
  return { data: filtered.map(mapMeasure) };
}

export async function getTariffMeasurePostgres(id: string) {
  const row = await fetchTariffMeasureRow(id);
  if (!row) throw new HttpError(404, "Tariff measure not found");
  return { data: mapMeasure(row) };
}

export async function importTariffMeasuresPostgres(
  input: ImportTariffMeasuresBatchInput,
) {
  const parsed = importTariffMeasuresBatchSchema.parse(input);
  if (parsed.importToken !== env.htsImportToken) {
    throw new HttpError(
      403,
      "Tariff measure import requires the local import token.",
    );
  }

  const pool = getAppPostgresPool();
  const now = Date.now();
  let imported = 0;
  let updated = 0;
  const ids: string[] = [];

  for (const item of parsed.measures) {
    const checksum = measureChecksum({
      officialIdentifier: item.officialIdentifier,
      measureType: item.measureType,
      description: item.description,
      countryScope: item.countryScope ?? null,
      htsScope: item.htsScope ?? null,
      effectiveFrom: item.effectiveFrom ?? null,
      effectiveTo: item.effectiveTo ?? null,
      rawRateExpression: item.rawRateExpression ?? null,
      sourceUrl: item.sourceUrl,
    });

    const existing = await pool.query<TariffMeasureRow>(
      `SELECT * FROM tariff_measures
       WHERE official_identifier = $1 AND measure_type = $2
       LIMIT 1`,
      [item.officialIdentifier, item.measureType],
    );

    if (existing.rows[0]) {
      if (existing.rows[0].content_checksum === checksum) {
        ids.push(existing.rows[0].id);
        continue;
      }
      const verifiedAt =
        item.dataStatus === "current" || item.dataStatus === "historical"
          ? now
          : existing.rows[0].verified_at == null
            ? null
            : requireEpochMs(existing.rows[0].verified_at);
      await pool.query(
        `UPDATE tariff_measures SET
           description = $2, country_scope = $3, hts_scope = $4, legal_conditions = $5,
           effective_from = $6, effective_to = $7, publication_date = $8,
           raw_rate_expression = $9, source_url = $10, source_document = $11,
           data_status = $12, exclusion_notes = $13, cumulative_treatment = $14,
           content_checksum = $15, retrieved_at = $16, updated_at = $16, verified_at = $17
         WHERE id = $1`,
        [
          existing.rows[0].id,
          item.description,
          item.countryScope ?? null,
          item.htsScope ?? null,
          item.legalConditions ?? null,
          item.effectiveFrom ?? null,
          item.effectiveTo ?? null,
          item.publicationDate ?? null,
          item.rawRateExpression ?? null,
          item.sourceUrl,
          item.sourceDocument ?? null,
          item.dataStatus,
          item.exclusionNotes ?? null,
          item.cumulativeTreatment,
          checksum,
          now,
          verifiedAt,
        ],
      );
      ids.push(existing.rows[0].id);
      updated += 1;
      continue;
    }

    const id = createId();
    const verifiedAt =
      item.dataStatus === "current" || item.dataStatus === "historical"
        ? now
        : null;
    await pool.query(
      `INSERT INTO tariff_measures (
         id, measure_type, official_identifier, description, country_scope, hts_scope,
         legal_conditions, effective_from, effective_to, publication_date,
         raw_rate_expression, source_url, source_document, verified_at, data_status,
         exclusion_notes, cumulative_treatment, content_checksum, retrieved_at,
         created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19,$19)`,
      [
        id,
        item.measureType,
        item.officialIdentifier,
        item.description,
        item.countryScope ?? null,
        item.htsScope ?? null,
        item.legalConditions ?? null,
        item.effectiveFrom ?? null,
        item.effectiveTo ?? null,
        item.publicationDate ?? null,
        item.rawRateExpression ?? null,
        item.sourceUrl,
        item.sourceDocument ?? null,
        verifiedAt,
        item.dataStatus,
        item.exclusionNotes ?? null,
        item.cumulativeTreatment,
        checksum,
        now,
      ],
    );
    ids.push(id);
    imported += 1;
  }

  return {
    data: {
      importedCount: imported,
      updatedCount: updated,
      total: ids.length,
      ids,
    },
  };
}

export async function evaluateProductAdditionalTariffsPostgres(
  productId: string,
  options?: { entryDate?: string | null },
): Promise<{ data: ProductAdditionalTariffsPayload }> {
  const pool = getAppPostgresPool();
  const productResult = await pool.query<ProductRow>(
    `SELECT p.id, p.shipment_id, p.sku, p.description, p.hts_code, p.country_of_origin
     FROM products p
     INNER JOIN shipments s ON s.id = p.shipment_id
     WHERE p.id = $1
     LIMIT 1`,
    [productId],
  );
  const product = productResult.rows[0];
  if (!product) throw new HttpError(404, "Product not found");

  const edition = await getActiveOrLatestHtsEditionPostgres();
  const classificationConfirmed = await latestClassificationConfirmed(productId);
  const duty = await latestDutyBase(productId);
  const entryDate = options?.entryDate ?? duty?.entry_date ?? null;

  const warnings: string[] = [];
  if (!product.hts_code?.trim()) {
    warnings.push("Missing HTS classification.");
  }
  if (!product.country_of_origin?.trim()) {
    warnings.push("Missing country of origin.");
  }
  if (!entryDate) {
    warnings.push("Missing applicable entry date.");
  }
  if (!classificationConfirmed) {
    warnings.push(
      "HTS classification is not confirmed. Additional tariff applicability remains provisional.",
    );
  }
  if (!edition) {
    warnings.push("HTS reference data unavailable.");
  }

  const measuresResult = await pool.query<TariffMeasureRow>(
    `SELECT * FROM tariff_measures`,
  );
  const findings = [];

  for (const measureRow of measuresResult.rows) {
    const measure = mapMeasure(measureRow);
    const evaluation = evaluateMeasureApplicability({
      measure,
      htsCode: product.hts_code,
      originCountry: product.country_of_origin,
      entryDate,
      classificationConfirmed,
    });

    if (
      evaluation.status === "not_applicable_verified" &&
      evaluation.reasons.some((reason) => reason.includes("outside the stored"))
    ) {
      continue;
    }

    const latest = await latestReviewForMeasure(productId, measure.id);
    const status = latest
      ? (latest.review
          .applicability_status as ProductTariffReview["applicabilityStatus"])
      : evaluation.status;

    findings.push({
      measure,
      applicabilityStatus: status,
      reasons: evaluation.reasons,
      missingInformation: evaluation.missingInformation,
      latestReview: latest ? mapReview(latest.review, latest.measure) : null,
    });
  }

  const chapter99Candidates = [];
  if (edition) {
    const chapterRows = await pool.query<{
      hts_code: string;
      description: string;
      general_rate: string | null;
      edition_label: string;
    }>(
      `SELECT c.hts_code, c.description, c.general_rate, e.edition_label
       FROM hts_codes c
       INNER JOIN hts_editions e ON e.id = c.edition_id
       WHERE c.edition_id = $1
         AND c.normalized_code LIKE '99%'
       ORDER BY c.normalized_code
       LIMIT 25`,
      [edition.id],
    );
    for (const item of chapterRows.rows) {
      chapter99Candidates.push({
        htsCode: item.hts_code,
        description: item.description,
        generalRate: item.general_rate,
        editionLabel: item.edition_label,
      });
    }
    if (chapterRows.rows.length > 0) {
      warnings.push(
        "Chapter 99 codes appear in the active USITC edition. Presence alone does not make them applicable to this product.",
      );
    }
  }

  if (findings.some((item) => item.measure.cumulativeTreatment === "unknown")) {
    warnings.push(
      "One or more measures have unknown cumulative treatment. Do not automatically combine duty amounts.",
    );
  }

  return {
    data: {
      product: {
        id: product.id,
        shipmentId: product.shipment_id,
        sku: product.sku,
        description: product.description,
        htsCode: product.hts_code,
        countryOfOrigin: product.country_of_origin,
      },
      entryDate,
      htsEditionLabel: edition?.editionLabel ?? null,
      classificationConfirmed,
      findings,
      chapter99Candidates,
      warnings,
      disclaimer: TRADE_REMEDY_DISCLAIMER,
    },
  };
}

export async function reviewProductTariffPostgres(
  productId: string,
  input: ReviewProductTariffInput,
) {
  const parsed = reviewProductTariffSchema.parse(input);
  const verifiedDecision =
    parsed.applicabilityStatus === "applicable_verified" ||
    parsed.applicabilityStatus === "not_applicable_verified";
  if (verifiedDecision && !parsed.evidenceReference?.trim()) {
    throw new HttpError(
      400,
      "Verified applicability decisions require an evidence/source reference",
    );
  }

  const pool = getAppPostgresPool();
  const productResult = await pool.query<{
    id: string;
    shipment_id: string;
    hts_code: string | null;
    country_of_origin: string;
  }>(`SELECT id, shipment_id, hts_code, country_of_origin FROM products WHERE id = $1 LIMIT 1`, [
    productId,
  ]);
  const product = productResult.rows[0];
  if (!product) throw new HttpError(404, "Product not found");

  const measure = await fetchTariffMeasureRow(parsed.tariffMeasureId);
  if (!measure) throw new HttpError(404, "Tariff measure not found");

  const edition = await getActiveOrLatestHtsEditionPostgres();
  const existing = await latestReviewForMeasure(productId, parsed.tariffMeasureId);
  const now = Date.now();
  const id = createId();
  const version = existing ? Number(existing.review.review_version) + 1 : 1;

  if (existing && !Boolean(Number(existing.review.is_stale))) {
    await pool.query(
      `UPDATE product_tariff_reviews
       SET is_stale = 1, superseded_by_id = $2, updated_at = $3
       WHERE id = $1`,
      [existing.review.id, id, now],
    );
  }

  await pool.query(
    `INSERT INTO product_tariff_reviews (
       id, shipment_id, product_id, tariff_measure_id, applicability_status,
       evidence_reference, notes, hts_code, hts_edition_id, origin_country, entry_date,
       review_version, reviewed_at, is_stale, superseded_by_id, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,NULL,$14,$14)`,
    [
      id,
      product.shipment_id,
      product.id,
      parsed.tariffMeasureId,
      parsed.applicabilityStatus,
      parsed.evidenceReference ?? null,
      parsed.notes ?? null,
      parsed.htsCode ?? product.hts_code,
      edition?.id ?? null,
      parsed.originCountry ?? product.country_of_origin,
      parsed.entryDate ?? null,
      version,
      now,
      now,
    ],
  );

  const created = await pool.query<ProductTariffReviewRow>(
    `SELECT * FROM product_tariff_reviews WHERE id = $1 LIMIT 1`,
    [id],
  );
  const review = created.rows[0];
  if (!review) {
    throw new HttpError(500, "Failed to load created tariff review");
  }
  return { data: mapReview(review, measure) };
}

export async function getShipmentTradeRemediesSummaryPostgres(
  shipmentId: string,
): Promise<{ data: TradeRemediesShipmentSummary }> {
  const pool = getAppPostgresPool();
  const shipmentResult = await pool.query<{ id: string }>(
    `SELECT id FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  if (!shipmentResult.rows[0]) throw new HttpError(404, "Shipment not found");

  const productResult = await pool.query<ProductRow>(
    `SELECT id, shipment_id, sku, description, hts_code, country_of_origin
     FROM products
     WHERE shipment_id = $1
     ORDER BY sku`,
    [shipmentId],
  );

  let productsRequiringAdditionalTariffReview = 0;
  let verifiedAdditionalMeasures = 0;
  let unresolvedFindings = 0;
  let reviewedProducts = 0;
  const summaryProducts = [];

  for (const product of productResult.rows) {
    const evaluation = await evaluateProductAdditionalTariffsPostgres(product.id);
    const duty = await latestDutyBase(product.id);
    const findings = evaluation.data.findings;
    const hasUnresolved = findings.some(
      (finding) =>
        finding.applicabilityStatus === "requires_manual_review" ||
        finding.applicabilityStatus === "requires_additional_information" ||
        finding.applicabilityStatus === "potentially_applicable" ||
        finding.applicabilityStatus === "reference_data_unavailable",
    );
    const verifiedCount = findings.filter(
      (finding) => finding.applicabilityStatus === "applicable_verified",
    ).length;
    const reviewed = findings.some((finding) => finding.latestReview);

    verifiedAdditionalMeasures += verifiedCount;
    if (hasUnresolved) {
      productsRequiringAdditionalTariffReview += 1;
      unresolvedFindings += findings.filter(
        (finding) =>
          finding.applicabilityStatus !== "applicable_verified" &&
          finding.applicabilityStatus !== "not_applicable_verified",
      ).length;
    }
    if (reviewed) reviewedProducts += 1;

    summaryProducts.push({
      productId: product.id,
      sku: product.sku,
      htsCode: product.hts_code,
      countryOfOrigin: product.country_of_origin,
      baseDutyAmount:
        duty?.base_duty_amount == null
          ? null
          : Number(duty.base_duty_amount) / 100,
      additionalTariffStatus: hasUnresolved
        ? "Requires Review"
        : verifiedCount > 0
          ? "Verified Measures"
          : findings.length === 0
            ? "No Stored Measures"
            : "Reviewed",
      adcvdStatus: "See AD/CVD panel",
      reviewStatus: reviewed ? "Reviewed" : "Not Reviewed",
    });
  }

  return {
    data: {
      totalProducts: productResult.rows.length,
      productsRequiringAdditionalTariffReview,
      verifiedAdditionalMeasures,
      potentialAdcvdCases: 0,
      unresolvedFindings,
      reviewedProducts,
      products: summaryProducts,
      disclaimer: TRADE_REMEDY_DISCLAIMER,
    },
  };
}