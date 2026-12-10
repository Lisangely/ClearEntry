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
  document_hts_code?: string | null;
  source_tariff_code?: string | null;
  document_hts_lookup?: string | null;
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
    documentHtsCode: row.document_hts_code ?? null,
    sourceTariffCode: row.source_tariff_code ?? null,
    documentHtsLookup: row.document_hts_lookup ?? null,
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

export type RecommendationRunRow = {
  id: string;
  product_id: string;
  shipment_id: string;
  hts_edition_id: string | null;
  search_query: string;
  input_attributes_json: string;
  algorithm_version: string;
  status: string;
  questions_json: string;
  product_understanding_json: string | null;
  other_results_json: string | null;
  created_at: number | string;
};

export type RecommendationCandidateRow = {
  id: string;
  recommendation_run_id: string;
  hts_entry_id: string;
  search_relevance_score: number | string;
  candidate_label: string;
  matching_attributes_json: string;
  missing_attributes_json: string;
  conflict_flags_json: string;
  recommendation_reason: string;
  review_status: string;
  hierarchical_description: string | null;
  created_at: number | string;
};

export type AssignedValidationRow = {
  id: string;
  product_id: string;
  shipment_id: string;
  submitted_hts_code: string;
  normalized_submitted_code: string | null;
  official_description: string | null;
  hierarchy_path: string | null;
  status: string;
  explanation: string;
  supporting_evidence_json: string;
  conflicting_characteristics_json: string;
  missing_information_json: string;
  official_sources_json: string;
  code_kind: string | null;
  exists_in_edition: number | string | boolean;
  is_complete_statistical: number | string | boolean;
  alternatives_json: string;
  document_hts_code: string | null;
  hts_edition_id: string | null;
  hts_edition_label: string | null;
  import_date: string | null;
  algorithm_version: string;
  decision: string;
  decision_notes: string | null;
  selected_alternative_code: string | null;
  validated_at: number | string;
  updated_at: number | string;
};

function asBoolFlag(value: number | string | boolean | null | undefined) {
  if (typeof value === "boolean") return value;
  return Number(value ?? 0) === 1;
}

export function mapRecommendationRunRow(row: RecommendationRunRow) {
  return {
    id: row.id,
    productId: row.product_id,
    shipmentId: row.shipment_id,
    htsEditionId: row.hts_edition_id,
    searchQuery: row.search_query,
    inputAttributesJson: row.input_attributes_json,
    algorithmVersion: row.algorithm_version,
    status: row.status,
    questionsJson: row.questions_json,
    productUnderstandingJson: row.product_understanding_json,
    otherResultsJson: row.other_results_json,
    createdAt: new Date(requireEpochMs(row.created_at)),
  };
}

export function mapRecommendationCandidateRow(row: RecommendationCandidateRow) {
  return {
    id: row.id,
    recommendationRunId: row.recommendation_run_id,
    htsEntryId: row.hts_entry_id,
    searchRelevanceScore: Number(row.search_relevance_score),
    candidateLabel: row.candidate_label,
    matchingAttributesJson: row.matching_attributes_json,
    missingAttributesJson: row.missing_attributes_json,
    conflictFlagsJson: row.conflict_flags_json,
    recommendationReason: row.recommendation_reason,
    reviewStatus: row.review_status,
    hierarchicalDescription: row.hierarchical_description,
    createdAt: new Date(requireEpochMs(row.created_at)),
  };
}

export function mapAssignedValidationRow(row: AssignedValidationRow) {
  return {
    id: row.id,
    productId: row.product_id,
    shipmentId: row.shipment_id,
    submittedHtsCode: row.submitted_hts_code,
    normalizedSubmittedCode: row.normalized_submitted_code,
    officialDescription: row.official_description,
    hierarchyPath: row.hierarchy_path,
    status: row.status,
    explanation: row.explanation,
    supportingEvidenceJson: row.supporting_evidence_json,
    conflictingCharacteristicsJson: row.conflicting_characteristics_json,
    missingInformationJson: row.missing_information_json,
    officialSourcesJson: row.official_sources_json,
    codeKind: row.code_kind,
    existsInEdition: asBoolFlag(row.exists_in_edition),
    isCompleteStatistical: asBoolFlag(row.is_complete_statistical),
    alternativesJson: row.alternatives_json,
    documentHtsCode: row.document_hts_code,
    htsEditionId: row.hts_edition_id,
    htsEditionLabel: row.hts_edition_label,
    importDate: row.import_date,
    algorithmVersion: row.algorithm_version,
    decision: row.decision,
    decisionNotes: row.decision_notes,
    selectedAlternativeCode: row.selected_alternative_code,
    validatedAt: new Date(requireEpochMs(row.validated_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

export async function markRecommendationRunsOutdatedPostgres(productId: string) {
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE hts_recommendation_runs
     SET status = 'outdated'
     WHERE product_id = $1 AND status = 'completed'`,
    [productId],
  );
}

export async function insertRecommendationRunPostgres(input: {
  id: string;
  productId: string;
  shipmentId: string;
  htsEditionId: string;
  searchQuery: string;
  inputAttributesJson: string;
  algorithmVersion: string;
  status: string;
  questionsJson: string;
  productUnderstandingJson: string;
  otherResultsJson: string;
  createdAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO hts_recommendation_runs (
       id, product_id, shipment_id, hts_edition_id, search_query,
       input_attributes_json, algorithm_version, status, questions_json,
       product_understanding_json, other_results_json, created_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      input.id,
      input.productId,
      input.shipmentId,
      input.htsEditionId,
      input.searchQuery,
      input.inputAttributesJson,
      input.algorithmVersion,
      input.status,
      input.questionsJson,
      input.productUnderstandingJson,
      input.otherResultsJson,
      input.createdAt.getTime(),
    ],
  );
}

export async function insertRecommendationCandidatesPostgres(
  rows: Array<{
    id: string;
    recommendationRunId: string;
    htsEntryId: string;
    searchRelevanceScore: number;
    candidateLabel: string;
    matchingAttributesJson: string;
    missingAttributesJson: string;
    conflictFlagsJson: string;
    recommendationReason: string;
    reviewStatus: string;
    hierarchicalDescription: string | null;
    createdAt: Date;
  }>,
) {
  if (rows.length === 0) return;
  const pool = getAppPostgresPool();
  const values: unknown[] = [];
  const placeholders: string[] = [];
  let idx = 1;
  for (const row of rows) {
    placeholders.push(
      `($${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++})`,
    );
    values.push(
      row.id,
      row.recommendationRunId,
      row.htsEntryId,
      row.searchRelevanceScore,
      row.candidateLabel,
      row.matchingAttributesJson,
      row.missingAttributesJson,
      row.conflictFlagsJson,
      row.recommendationReason,
      row.reviewStatus,
      row.hierarchicalDescription,
      row.createdAt.getTime(),
    );
  }
  await pool.query(
    `INSERT INTO hts_recommendation_candidates (
       id, recommendation_run_id, hts_entry_id, search_relevance_score,
       candidate_label, matching_attributes_json, missing_attributes_json,
       conflict_flags_json, recommendation_reason, review_status,
       hierarchical_description, created_at
     ) VALUES ${placeholders.join(",")}`,
    values,
  );
}

export async function getRecommendationRunPostgres(runId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<RecommendationRunRow>(
    `SELECT * FROM hts_recommendation_runs WHERE id = $1 LIMIT 1`,
    [runId],
  );
  return result.rows[0] ? mapRecommendationRunRow(result.rows[0]) : null;
}

export async function listRecommendationRunsForProductPostgres(
  productId: string,
  limit = 20,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<RecommendationRunRow>(
    `SELECT * FROM hts_recommendation_runs
     WHERE product_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [productId, limit],
  );
  return result.rows.map(mapRecommendationRunRow);
}

export async function listRecommendationCandidatesPostgres(runId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<RecommendationCandidateRow>(
    `SELECT * FROM hts_recommendation_candidates
     WHERE recommendation_run_id = $1
     ORDER BY search_relevance_score DESC`,
    [runId],
  );
  return result.rows.map(mapRecommendationCandidateRow);
}

export async function updateRecommendationCandidateReviewPostgres(
  candidateId: string,
  reviewStatus: string,
  runId?: string,
) {
  const pool = getAppPostgresPool();
  if (runId) {
    await pool.query(
      `UPDATE hts_recommendation_candidates
       SET review_status = $1
       WHERE recommendation_run_id = $2 AND id = $3`,
      [reviewStatus, runId, candidateId],
    );
    return;
  }
  await pool.query(
    `UPDATE hts_recommendation_candidates
     SET review_status = $1
     WHERE id = $2`,
    [reviewStatus, candidateId],
  );
}

export async function getAssignedValidationForProductPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AssignedValidationRow>(
    `SELECT * FROM hts_assigned_code_validations
     WHERE product_id = $1
     LIMIT 1`,
    [productId],
  );
  return result.rows[0] ? mapAssignedValidationRow(result.rows[0]) : null;
}

export async function upsertAssignedValidationPostgres(input: {
  id: string;
  productId: string;
  shipmentId: string;
  submittedHtsCode: string;
  normalizedSubmittedCode: string | null;
  officialDescription: string | null;
  hierarchyPath: string | null;
  status: string;
  explanation: string;
  supportingEvidenceJson: string;
  conflictingCharacteristicsJson: string;
  missingInformationJson: string;
  officialSourcesJson: string;
  codeKind: string | null;
  existsInEdition: boolean;
  isCompleteStatistical: boolean;
  alternativesJson: string;
  documentHtsCode: string | null;
  htsEditionId: string | null;
  htsEditionLabel: string | null;
  importDate: string | null;
  algorithmVersion: string;
  decision: string;
  decisionNotes: string | null;
  selectedAlternativeCode: string | null;
  validatedAt: Date;
  updatedAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO hts_assigned_code_validations (
       id, product_id, shipment_id, submitted_hts_code, normalized_submitted_code,
       official_description, hierarchy_path, status, explanation,
       supporting_evidence_json, conflicting_characteristics_json,
       missing_information_json, official_sources_json, code_kind,
       exists_in_edition, is_complete_statistical, alternatives_json,
       document_hts_code, hts_edition_id, hts_edition_label, import_date,
       algorithm_version, decision, decision_notes, selected_alternative_code,
       validated_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27
     )
     ON CONFLICT (product_id) DO UPDATE SET
       submitted_hts_code = EXCLUDED.submitted_hts_code,
       normalized_submitted_code = EXCLUDED.normalized_submitted_code,
       official_description = EXCLUDED.official_description,
       hierarchy_path = EXCLUDED.hierarchy_path,
       status = EXCLUDED.status,
       explanation = EXCLUDED.explanation,
       supporting_evidence_json = EXCLUDED.supporting_evidence_json,
       conflicting_characteristics_json = EXCLUDED.conflicting_characteristics_json,
       missing_information_json = EXCLUDED.missing_information_json,
       official_sources_json = EXCLUDED.official_sources_json,
       code_kind = EXCLUDED.code_kind,
       exists_in_edition = EXCLUDED.exists_in_edition,
       is_complete_statistical = EXCLUDED.is_complete_statistical,
       alternatives_json = EXCLUDED.alternatives_json,
       document_hts_code = EXCLUDED.document_hts_code,
       hts_edition_id = EXCLUDED.hts_edition_id,
       hts_edition_label = EXCLUDED.hts_edition_label,
       import_date = EXCLUDED.import_date,
       algorithm_version = EXCLUDED.algorithm_version,
       decision = EXCLUDED.decision,
       decision_notes = EXCLUDED.decision_notes,
       selected_alternative_code = EXCLUDED.selected_alternative_code,
       validated_at = EXCLUDED.validated_at,
       updated_at = EXCLUDED.updated_at`,
    [
      input.id,
      input.productId,
      input.shipmentId,
      input.submittedHtsCode,
      input.normalizedSubmittedCode,
      input.officialDescription,
      input.hierarchyPath,
      input.status,
      input.explanation,
      input.supportingEvidenceJson,
      input.conflictingCharacteristicsJson,
      input.missingInformationJson,
      input.officialSourcesJson,
      input.codeKind,
      input.existsInEdition ? 1 : 0,
      input.isCompleteStatistical ? 1 : 0,
      input.alternativesJson,
      input.documentHtsCode,
      input.htsEditionId,
      input.htsEditionLabel,
      input.importDate,
      input.algorithmVersion,
      input.decision,
      input.decisionNotes,
      input.selectedAlternativeCode,
      input.validatedAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
  const saved = await getAssignedValidationForProductPostgres(input.productId);
  if (!saved) {
    throw new HttpError(500, "Failed to persist assigned HTS validation");
  }
  return saved;
}
