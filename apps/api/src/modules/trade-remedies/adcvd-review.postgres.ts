import { createHash } from "node:crypto";
import {
  ADCVD_DISCLAIMER,
  importAdcvdCasesBatchSchema,
  reviewProductAdcvdSchema,
  type ImportAdcvdCasesBatchInput,
  type ProductAdcvdPayload,
  type ProductAdcvdReview,
  type ReviewProductAdcvdInput,
  type AdcvdCase,
} from "@clearentry/shared";
import { env } from "../../config";
import { createId } from "../../database/ids";
import { getAppPostgresPool, requireEpochMs } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import {
  countryMatchesScope,
  descriptionsOverlap,
  htsMatchesScope,
} from "./measure-evaluation";

type AdcvdCaseRow = {
  id: string;
  case_number: string;
  case_type: string;
  country: string;
  product_description: string;
  scope_text: string;
  order_status: string;
  effective_date: string | null;
  hts_references: string | null;
  source_url: string;
  source_document: string | null;
  cash_deposit_notes: string | null;
  content_checksum: string | null;
  source_verified_at: number | string | null;
  created_at: number | string;
  updated_at: number | string;
};

type AdcvdReviewRow = {
  id: string;
  product_id: string;
  shipment_id: string;
  adcvd_case_id: string;
  producer: string | null;
  exporter: string | null;
  manufacturer: string | null;
  scope_review_status: string;
  review_notes: string | null;
  supporting_evidence: string | null;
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

function caseChecksum(input: {
  caseNumber: string;
  caseType: string;
  country: string;
  productDescription: string;
  scopeText: string;
  sourceUrl: string;
}) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function mapCase(row: AdcvdCaseRow): AdcvdCase {
  return {
    id: row.id,
    caseNumber: row.case_number,
    caseType: row.case_type as AdcvdCase["caseType"],
    country: row.country,
    productDescription: row.product_description,
    scopeText: row.scope_text,
    orderStatus: row.order_status as AdcvdCase["orderStatus"],
    effectiveDate: row.effective_date,
    htsReferences: row.hts_references,
    sourceUrl: row.source_url,
    sourceDocument: row.source_document,
    cashDepositNotes: row.cash_deposit_notes,
    sourceVerifiedAt:
      row.source_verified_at == null
        ? null
        : toIso(requireEpochMs(row.source_verified_at)),
    createdAt: toIso(requireEpochMs(row.created_at)) ?? new Date(0).toISOString(),
    updatedAt: toIso(requireEpochMs(row.updated_at)) ?? new Date(0).toISOString(),
  };
}

function mapReview(row: AdcvdReviewRow, adcvdCase?: AdcvdCaseRow): ProductAdcvdReview {
  return {
    id: row.id,
    productId: row.product_id,
    shipmentId: row.shipment_id,
    adcvdCaseId: row.adcvd_case_id,
    producer: row.producer,
    exporter: row.exporter,
    manufacturer: row.manufacturer,
    scopeReviewStatus:
      row.scope_review_status as ProductAdcvdReview["scopeReviewStatus"],
    reviewNotes: row.review_notes,
    supportingEvidence: row.supporting_evidence,
    entryDate: row.entry_date,
    reviewVersion: Number(row.review_version),
    reviewedAt:
      row.reviewed_at == null ? null : toIso(requireEpochMs(row.reviewed_at)),
    isStale: Boolean(Number(row.is_stale)),
    createdAt: toIso(requireEpochMs(row.created_at)) ?? new Date(0).toISOString(),
    updatedAt: toIso(requireEpochMs(row.updated_at)) ?? new Date(0).toISOString(),
    adcvdCase: adcvdCase ? mapCase(adcvdCase) : undefined,
  };
}

async function fetchAdcvdCaseRow(caseId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AdcvdCaseRow>(
    `SELECT * FROM adcvd_cases WHERE id = $1 LIMIT 1`,
    [caseId],
  );
  return result.rows[0] ?? null;
}

async function latestReviewForCase(productId: string, caseId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AdcvdReviewRow>(
    `SELECT * FROM product_adcvd_reviews
     WHERE product_id = $1
       AND adcvd_case_id = $2
       AND superseded_by_id IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [productId, caseId],
  );
  const review = result.rows[0];
  if (!review) return null;
  const adcvdCase = await fetchAdcvdCaseRow(caseId);
  if (!adcvdCase) return null;
  return { review, adcvdCase };
}

export async function listAdcvdCasesPostgres(filters?: {
  country?: string;
  q?: string;
}) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AdcvdCaseRow>(
    `SELECT * FROM adcvd_cases ORDER BY updated_at DESC`,
  );
  let filtered = result.rows;
  if (filters?.country?.trim()) {
    const country = filters.country.trim().toLowerCase();
    filtered = filtered.filter((row) =>
      row.country.toLowerCase().includes(country),
    );
  }
  if (filters?.q?.trim()) {
    const q = filters.q.trim().toLowerCase();
    filtered = filtered.filter(
      (row) =>
        row.case_number.toLowerCase().includes(q) ||
        row.product_description.toLowerCase().includes(q) ||
        row.scope_text.toLowerCase().includes(q),
    );
  }
  return { data: filtered.map(mapCase) };
}

export async function importAdcvdCasesPostgres(input: ImportAdcvdCasesBatchInput) {
  const parsed = importAdcvdCasesBatchSchema.parse(input);
  if (parsed.importToken !== env.htsImportToken) {
    throw new HttpError(
      403,
      "AD/CVD case import requires the local import token.",
    );
  }

  const pool = getAppPostgresPool();
  const now = Date.now();
  let imported = 0;
  let updated = 0;
  const ids: string[] = [];

  for (const item of parsed.cases) {
    const checksum = caseChecksum({
      caseNumber: item.caseNumber,
      caseType: item.caseType,
      country: item.country,
      productDescription: item.productDescription,
      scopeText: item.scopeText,
      sourceUrl: item.sourceUrl,
    });
    const existing = await pool.query<AdcvdCaseRow>(
      `SELECT * FROM adcvd_cases WHERE case_number = $1 LIMIT 1`,
      [item.caseNumber],
    );

    if (existing.rows[0]) {
      if (existing.rows[0].content_checksum === checksum) {
        ids.push(existing.rows[0].id);
        continue;
      }
      await pool.query(
        `UPDATE adcvd_cases SET
           case_type = $2, country = $3, product_description = $4, scope_text = $5,
           order_status = $6, effective_date = $7, hts_references = $8, source_url = $9,
           source_document = $10, cash_deposit_notes = $11, content_checksum = $12,
           source_verified_at = $13, updated_at = $14
         WHERE id = $1`,
        [
          existing.rows[0].id,
          item.caseType,
          item.country,
          item.productDescription,
          item.scopeText,
          item.orderStatus,
          item.effectiveDate ?? null,
          item.htsReferences ?? null,
          item.sourceUrl,
          item.sourceDocument ?? null,
          item.cashDepositNotes ?? null,
          checksum,
          now,
          now,
        ],
      );
      ids.push(existing.rows[0].id);
      updated += 1;
      continue;
    }

    const id = createId();
    await pool.query(
      `INSERT INTO adcvd_cases (
         id, case_number, case_type, country, product_description, scope_text,
         order_status, effective_date, hts_references, source_url, source_document,
         cash_deposit_notes, content_checksum, source_verified_at, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        id,
        item.caseNumber,
        item.caseType,
        item.country,
        item.productDescription,
        item.scopeText,
        item.orderStatus,
        item.effectiveDate ?? null,
        item.htsReferences ?? null,
        item.sourceUrl,
        item.sourceDocument ?? null,
        item.cashDepositNotes ?? null,
        checksum,
        now,
        now,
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

export async function evaluateProductAdcvdPostgres(
  productId: string,
): Promise<{ data: ProductAdcvdPayload }> {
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

  const missingInformation: string[] = [];
  const warnings: string[] = [
    "Potential AD/CVD Exposure — Manual Review Required when scope cannot be confirmed.",
    "Absence of a stored case is not proof that no AD/CVD order applies.",
  ];

  if (!product.hts_code?.trim()) {
    missingInformation.push("HTS classification");
  }
  if (!product.country_of_origin?.trim()) {
    missingInformation.push("Country of origin");
  }
  missingInformation.push("Producer name");
  missingInformation.push("Exporter name");

  const casesResult = await pool.query<AdcvdCaseRow>(`SELECT * FROM adcvd_cases`);
  const potentialCases = [];

  for (const caseRow of casesResult.rows) {
    const matchReasons: string[] = [];
    const countryMatch = countryMatchesScope(
      product.country_of_origin,
      caseRow.country,
    );
    const htsMatch = htsMatchesScope(
      product.hts_code,
      caseRow.hts_references,
    );
    const descriptionMatch = descriptionsOverlap(
      product.description,
      `${caseRow.product_description} ${caseRow.scope_text}`,
    );

    if (countryMatch === true) {
      matchReasons.push("Country of origin overlaps the case country.");
    }
    if (htsMatch === true) {
      matchReasons.push(
        "Product HTS overlaps HTS references listed on the case record. HTS overlap does not determine scope.",
      );
    }
    if (descriptionMatch) {
      matchReasons.push(
        "Product description loosely overlaps case/scope wording and requires manual scope review.",
      );
    }

    if (matchReasons.length === 0) {
      continue;
    }

    const latest = await latestReviewForCase(productId, caseRow.id);
    const scopeReviewStatus = latest
      ? (latest.review
          .scope_review_status as ProductAdcvdReview["scopeReviewStatus"])
      : "potential_exposure";

    potentialCases.push({
      adcvdCase: mapCase(caseRow),
      matchReasons,
      scopeReviewStatus,
      latestReview: latest
        ? mapReview(latest.review, latest.adcvdCase)
        : null,
      message:
        "Potential AD/CVD Exposure — Manual Review Required. Written scope controls applicability.",
    });
  }

  if (casesResult.rows.length === 0) {
    warnings.push(
      "No manually verified AD/CVD case records are stored. Research official sources before concluding.",
    );
  }

  for (const item of potentialCases) {
    if (item.matchReasons.every((reason) => reason.includes("HTS overlaps"))) {
      item.scopeReviewStatus =
        item.scopeReviewStatus === "potential_exposure"
          ? "requires_manual_review"
          : item.scopeReviewStatus;
      item.message =
        "HTS reference overlap only. Scope review required; not subject solely because of HTS.";
    }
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
      potentialCases,
      missingInformation,
      warnings,
      disclaimer: ADCVD_DISCLAIMER,
    },
  };
}

export async function reviewProductAdcvdPostgres(
  productId: string,
  input: ReviewProductAdcvdInput,
) {
  const parsed = reviewProductAdcvdSchema.parse(input);
  const confirmed =
    parsed.scopeReviewStatus === "in_scope_confirmed" ||
    parsed.scopeReviewStatus === "out_of_scope_confirmed";
  if (confirmed && !parsed.supportingEvidence?.trim()) {
    throw new HttpError(
      400,
      "Confirmed AD/CVD scope decisions require supporting evidence/source reference",
    );
  }
  if (
    confirmed &&
    (!parsed.producer?.trim() || !parsed.exporter?.trim()) &&
    parsed.scopeReviewStatus === "in_scope_confirmed"
  ) {
    if (!parsed.reviewNotes?.trim()) {
      throw new HttpError(
        400,
        "In-scope confirmation without producer/exporter requires review notes explaining the determination",
      );
    }
  }

  const pool = getAppPostgresPool();
  const productResult = await pool.query<{ id: string; shipment_id: string }>(
    `SELECT id, shipment_id FROM products WHERE id = $1 LIMIT 1`,
    [productId],
  );
  const product = productResult.rows[0];
  if (!product) throw new HttpError(404, "Product not found");

  const caseResult = await pool.query<AdcvdCaseRow>(
    `SELECT * FROM adcvd_cases WHERE id = $1 LIMIT 1`,
    [parsed.adcvdCaseId],
  );
  if (!caseResult.rows[0]) throw new HttpError(404, "AD/CVD case not found");

  const existing = await latestReviewForCase(productId, parsed.adcvdCaseId);
  const now = Date.now();
  const id = createId();
  const version = existing ? Number(existing.review.review_version) + 1 : 1;

  if (existing && !Boolean(Number(existing.review.is_stale))) {
    await pool.query(
      `UPDATE product_adcvd_reviews
       SET is_stale = 1, superseded_by_id = $2, updated_at = $3
       WHERE id = $1`,
      [existing.review.id, id, now],
    );
  }

  await pool.query(
    `INSERT INTO product_adcvd_reviews (
       id, product_id, shipment_id, adcvd_case_id, producer, exporter, manufacturer,
       scope_review_status, review_notes, supporting_evidence, entry_date,
       review_version, reviewed_at, is_stale, superseded_by_id, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,0,NULL,$14,$15)`,
    [
      id,
      product.id,
      product.shipment_id,
      parsed.adcvdCaseId,
      parsed.producer ?? null,
      parsed.exporter ?? null,
      parsed.manufacturer ?? null,
      parsed.scopeReviewStatus,
      parsed.reviewNotes ?? null,
      parsed.supportingEvidence ?? null,
      parsed.entryDate ?? null,
      version,
      now,
      now,
    ],
  );

  const created = await latestReviewForCaseByReviewId(id);
  if (!created) {
    throw new HttpError(500, "Failed to load created AD/CVD review");
  }
  return { data: mapReview(created.review, created.adcvdCase) };
}

async function latestReviewForCaseByReviewId(reviewId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AdcvdReviewRow>(
    `SELECT * FROM product_adcvd_reviews WHERE id = $1 LIMIT 1`,
    [reviewId],
  );
  const review = result.rows[0];
  if (!review) return null;
  const adcvdCase = await fetchAdcvdCaseRow(review.adcvd_case_id);
  if (!adcvdCase) return null;
  return { review, adcvdCase };
}

export async function countPotentialAdcvdForShipmentPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const productResult = await pool.query<{ id: string }>(
    `SELECT id FROM products WHERE shipment_id = $1`,
    [shipmentId],
  );
  let potential = 0;
  for (const product of productResult.rows) {
    const result = await evaluateProductAdcvdPostgres(product.id);
    potential += result.data.potentialCases.length;
  }
  return potential;
}