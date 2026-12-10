/**
 * Postgres dual-path helpers for HTS satellite modules (profiles, evidence,
 * clarification, CBP rulings, verified classifications, legal notes).
 * Never invents HTS codes or confidence — persists/reads stored rows only.
 */
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import {
  loadProductWithShipmentPostgres,
  saveClassificationAttributesPostgres,
} from "./hts-recommendation.postgres";

function asBool(value: number | string | boolean | null | undefined) {
  if (typeof value === "boolean") return value;
  return Number(value ?? 0) === 1;
}

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export async function loadProductPostgres(productId: string) {
  const { product } = await loadProductWithShipmentPostgres(productId);
  return product;
}

// --- classification profiles / evidence ---

export type ClassificationProfileRow = {
  product_id: string;
  product_type: string | null;
  primary_function: string | null;
  intended_use: string | null;
  material: string | null;
  construction: string | null;
  composition: string | null;
  capacity: string | null;
  dimensions: string | null;
  weight: string | null;
  technical_specs: string | null;
  power_rating: string | null;
  is_complete_unit: number | string | boolean | null;
  article_role: string | null;
  verified_attributes_json: string;
  notes: string | null;
  updated_at: number | string;
};

export async function getClassificationProfilePostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ClassificationProfileRow>(
    `SELECT * FROM product_classification_profiles WHERE product_id = $1 LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function upsertClassificationProfilePostgres(input: {
  productId: string;
  productType: string | null;
  primaryFunction: string | null;
  intendedUse: string | null;
  material: string | null;
  construction: string | null;
  composition: string | null;
  capacity: string | null;
  dimensions: string | null;
  weight: string | null;
  technicalSpecs: string | null;
  powerRating: string | null;
  isCompleteUnit: boolean | null;
  articleRole: string | null;
  verifiedAttributesJson: string;
  notes: string | null;
  updatedAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO product_classification_profiles (
       product_id, product_type, primary_function, intended_use, material,
       construction, composition, capacity, dimensions, weight, technical_specs,
       power_rating, is_complete_unit, article_role, verified_attributes_json,
       notes, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
     )
     ON CONFLICT (product_id) DO UPDATE SET
       product_type = EXCLUDED.product_type,
       primary_function = EXCLUDED.primary_function,
       intended_use = EXCLUDED.intended_use,
       material = EXCLUDED.material,
       construction = EXCLUDED.construction,
       composition = EXCLUDED.composition,
       capacity = EXCLUDED.capacity,
       dimensions = EXCLUDED.dimensions,
       weight = EXCLUDED.weight,
       technical_specs = EXCLUDED.technical_specs,
       power_rating = EXCLUDED.power_rating,
       is_complete_unit = EXCLUDED.is_complete_unit,
       article_role = EXCLUDED.article_role,
       verified_attributes_json = EXCLUDED.verified_attributes_json,
       notes = EXCLUDED.notes,
       updated_at = EXCLUDED.updated_at`,
    [
      input.productId,
      input.productType,
      input.primaryFunction,
      input.intendedUse,
      input.material,
      input.construction,
      input.composition,
      input.capacity,
      input.dimensions,
      input.weight,
      input.technicalSpecs,
      input.powerRating,
      input.isCompleteUnit == null ? null : input.isCompleteUnit ? 1 : 0,
      input.articleRole,
      input.verifiedAttributesJson,
      input.notes,
      input.updatedAt.getTime(),
    ],
  );
}

export async function listClassificationEvidencePostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    product_id: string;
    recommendation_run_id: string | null;
    evidence_type: string;
    source_reference: string | null;
    supporting_facts_json: string;
    conflicting_facts_json: string;
    review_status: string;
    payload_json: string;
    created_at: number | string;
  }>(
    `SELECT * FROM classification_evidence
     WHERE product_id = $1
     ORDER BY created_at ASC`,
    [productId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    productId: row.product_id,
    recommendationRunId: row.recommendation_run_id,
    evidenceType: row.evidence_type,
    sourceReference: row.source_reference,
    supportingFacts: parseJsonArray(row.supporting_facts_json),
    conflictingFacts: parseJsonArray(row.conflicting_facts_json),
    reviewStatus: row.review_status,
    payloadJson: row.payload_json,
    createdAt: new Date(requireEpochMs(row.created_at)),
  }));
}

export async function insertClassificationEvidencePostgres(input: {
  id: string;
  productId: string;
  recommendationRunId: string | null;
  evidenceType: string;
  sourceReference: string | null;
  supportingFactsJson: string;
  conflictingFactsJson: string;
  payloadJson: string;
  createdAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO classification_evidence (
       id, product_id, recommendation_run_id, evidence_type, source_reference,
       supporting_facts_json, conflicting_facts_json, review_status,
       payload_json, created_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,'suggested',$8,$9)`,
    [
      input.id,
      input.productId,
      input.recommendationRunId,
      input.evidenceType,
      input.sourceReference,
      input.supportingFactsJson,
      input.conflictingFactsJson,
      input.payloadJson,
      input.createdAt.getTime(),
    ],
  );
}

// --- clarification questions ---

export type ClarificationQuestionRow = {
  id: string;
  product_id: string;
  recommendation_run_id: string | null;
  question: string;
  attribute_key: string;
  explanation: string;
  related_candidate_codes_json: string;
  answer_options_json: string;
  allow_free_text: number | string | boolean;
  status: string;
  priority: number | string;
  created_at: number | string;
};

export function mapClarificationQuestionRow(row: ClarificationQuestionRow) {
  return {
    id: row.id,
    productId: row.product_id,
    recommendationRunId: row.recommendation_run_id,
    question: row.question,
    attributeKey: row.attribute_key,
    explanation: row.explanation,
    relatedCandidateCodes: parseJsonArray(row.related_candidate_codes_json),
    answerOptions: parseJsonArray(row.answer_options_json),
    allowFreeText: asBool(row.allow_free_text),
    status: row.status,
    priority: Number(row.priority),
  };
}

export async function markPendingClarificationQuestionsOutdatedPostgres(
  productId: string,
) {
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE classification_questions
     SET status = 'outdated'
     WHERE product_id = $1 AND status = 'pending'`,
    [productId],
  );
}

export async function insertClarificationQuestionsPostgres(
  rows: Array<{
    id: string;
    productId: string;
    recommendationRunId: string | null;
    question: string;
    attributeKey: string;
    explanation: string;
    relatedCandidateCodesJson: string;
    answerOptionsJson: string;
    allowFreeText: boolean;
    priority: number;
    createdAt: Date;
  }>,
) {
  if (!rows.length) return;
  const pool = getAppPostgresPool();
  const values: unknown[] = [];
  const placeholders: string[] = [];
  let idx = 1;
  for (const row of rows) {
    placeholders.push(
      `($${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},'pending',$${idx++},$${idx++})`,
    );
    values.push(
      row.id,
      row.productId,
      row.recommendationRunId,
      row.question,
      row.attributeKey,
      row.explanation,
      row.relatedCandidateCodesJson,
      row.answerOptionsJson,
      row.allowFreeText ? 1 : 0,
      row.priority,
      row.createdAt.getTime(),
    );
  }
  await pool.query(
    `INSERT INTO classification_questions (
       id, product_id, recommendation_run_id, question, attribute_key,
       explanation, related_candidate_codes_json, answer_options_json,
       allow_free_text, status, priority, created_at
     ) VALUES ${placeholders.join(",")}`,
    values,
  );
}

export async function listClarificationQuestionsForProductPostgres(
  productId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ClarificationQuestionRow>(
    `SELECT * FROM classification_questions
     WHERE product_id = $1
     ORDER BY priority DESC`,
    [productId],
  );
  return result.rows.map(mapClarificationQuestionRow);
}

export async function getClarificationQuestionPostgres(questionId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ClarificationQuestionRow>(
    `SELECT * FROM classification_questions WHERE id = $1 LIMIT 1`,
    [questionId],
  );
  return result.rows[0] ? mapClarificationQuestionRow(result.rows[0]) : null;
}

export async function insertClarificationAnswerPostgres(input: {
  id: string;
  questionId: string;
  productId: string;
  answerValue: string;
  answerSource: string;
  answeredAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO classification_answers (
       id, question_id, product_id, answer_value, answer_source, answered_at
     ) VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      input.id,
      input.questionId,
      input.productId,
      input.answerValue,
      input.answerSource,
      input.answeredAt.getTime(),
    ],
  );
}

export async function markClarificationQuestionAnsweredPostgres(
  questionId: string,
) {
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE classification_questions SET status = 'answered' WHERE id = $1`,
    [questionId],
  );
}

export { saveClassificationAttributesPostgres };

// --- CBP rulings ---

export type CbpRulingRow = {
  id: string;
  ruling_number: string;
  normalized_ruling_number: string;
  ruling_date: string | null;
  official_url: string | null;
  product_description: string;
  product_type: string | null;
  materials: string | null;
  intended_use: string | null;
  technical_characteristics: string | null;
  hts_code: string | null;
  reasoning: string | null;
  legal_references: string | null;
  status: string;
  status_notes: string | null;
  last_verified_at: number | string | null;
  source_mode: string;
  created_at: number | string;
  updated_at: number | string;
};

export function mapCbpRulingRow(row: CbpRulingRow) {
  return {
    id: row.id,
    rulingNumber: row.ruling_number,
    normalizedRulingNumber: row.normalized_ruling_number,
    rulingDate: row.ruling_date,
    officialUrl: row.official_url,
    productDescription: row.product_description,
    productType: row.product_type,
    materials: row.materials,
    intendedUse: row.intended_use,
    technicalCharacteristics: row.technical_characteristics,
    htsCode: row.hts_code,
    reasoning: row.reasoning,
    legalReferences: row.legal_references,
    status: row.status,
    statusNotes: row.status_notes,
    lastVerifiedAt:
      row.last_verified_at == null
        ? null
        : new Date(requireEpochMs(row.last_verified_at)),
    sourceMode: row.source_mode,
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

export async function searchCbpRulingsPostgres(input: {
  q?: string | null;
  htsCode?: string | null;
  status?: string | null;
  limit: number;
}) {
  const pool = getAppPostgresPool();
  const filters: string[] = [];
  const values: unknown[] = [];
  let idx = 1;
  if (input.q?.trim()) {
    filters.push(
      `(lower(ruling_number) LIKE $${idx} OR lower(product_description) LIKE $${idx}
        OR lower(coalesce(product_type,'')) LIKE $${idx}
        OR lower(coalesce(materials,'')) LIKE $${idx}
        OR lower(coalesce(hts_code,'')) LIKE $${idx})`,
    );
    values.push(`%${input.q.trim().toLowerCase()}%`);
    idx += 1;
  }
  if (input.htsCode?.trim()) {
    filters.push(`hts_code LIKE $${idx++}`);
    values.push(`${input.htsCode.trim()}%`);
  }
  if (input.status) {
    filters.push(`status = $${idx++}`);
    values.push(input.status);
  }
  values.push(input.limit);
  const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  const result = await pool.query<CbpRulingRow>(
    `SELECT * FROM cbp_rulings ${where}
     ORDER BY updated_at DESC
     LIMIT $${idx}`,
    values,
  );
  return result.rows.map(mapCbpRulingRow);
}

export async function getCbpRulingPostgres(id: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<CbpRulingRow>(
    `SELECT * FROM cbp_rulings WHERE id = $1 LIMIT 1`,
    [id],
  );
  return result.rows[0] ? mapCbpRulingRow(result.rows[0]) : null;
}

export async function listCbpRulingRelationshipsPostgres(rulingId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    related_ruling_id: string | null;
    related_ruling_number: string;
    relationship_type: string;
    source_reference: string | null;
  }>(
    `SELECT id, related_ruling_id, related_ruling_number, relationship_type, source_reference
     FROM cbp_ruling_relationships
     WHERE ruling_id = $1`,
    [rulingId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    relatedRulingId: row.related_ruling_id,
    relatedRulingNumber: row.related_ruling_number,
    relationshipType: row.relationship_type,
    sourceReference: row.source_reference,
  }));
}

export async function getCbpRulingByNormalizedPostgres(normalized: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<CbpRulingRow>(
    `SELECT * FROM cbp_rulings WHERE normalized_ruling_number = $1 LIMIT 1`,
    [normalized],
  );
  return result.rows[0] ? mapCbpRulingRow(result.rows[0]) : null;
}

export async function upsertCbpRulingPostgres(input: {
  id: string;
  rulingNumber: string;
  normalizedRulingNumber: string;
  rulingDate: string | null;
  officialUrl: string | null;
  productDescription: string;
  productType: string | null;
  materials: string | null;
  intendedUse: string | null;
  technicalCharacteristics: string | null;
  htsCode: string | null;
  reasoning: string | null;
  legalReferences: string | null;
  status: string;
  statusNotes: string | null;
  lastVerifiedAt: Date;
  sourceMode: string;
  createdAt: Date;
  updatedAt: Date;
  isUpdate: boolean;
}) {
  const pool = getAppPostgresPool();
  if (input.isUpdate) {
    await pool.query(
      `UPDATE cbp_rulings SET
         ruling_number = $2, ruling_date = $3, official_url = $4,
         product_description = $5, product_type = $6, materials = $7,
         intended_use = $8, technical_characteristics = $9, hts_code = $10,
         reasoning = $11, legal_references = $12, status = $13,
         status_notes = $14, last_verified_at = $15, source_mode = $16,
         updated_at = $17
       WHERE id = $1`,
      [
        input.id,
        input.rulingNumber,
        input.rulingDate,
        input.officialUrl,
        input.productDescription,
        input.productType,
        input.materials,
        input.intendedUse,
        input.technicalCharacteristics,
        input.htsCode,
        input.reasoning,
        input.legalReferences,
        input.status,
        input.statusNotes,
        input.lastVerifiedAt.getTime(),
        input.sourceMode,
        input.updatedAt.getTime(),
      ],
    );
    return;
  }
  await pool.query(
    `INSERT INTO cbp_rulings (
       id, ruling_number, normalized_ruling_number, ruling_date, official_url,
       product_description, product_type, materials, intended_use,
       technical_characteristics, hts_code, reasoning, legal_references,
       status, status_notes, last_verified_at, source_mode, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [
      input.id,
      input.rulingNumber,
      input.normalizedRulingNumber,
      input.rulingDate,
      input.officialUrl,
      input.productDescription,
      input.productType,
      input.materials,
      input.intendedUse,
      input.technicalCharacteristics,
      input.htsCode,
      input.reasoning,
      input.legalReferences,
      input.status,
      input.statusNotes,
      input.lastVerifiedAt.getTime(),
      input.sourceMode,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
}

export async function insertCbpRulingRelationshipPostgres(input: {
  id: string;
  rulingId: string;
  relatedRulingId: string | null;
  relatedRulingNumber: string;
  relationshipType: string;
  sourceReference: string | null;
  createdAt: Date;
}) {
  const pool = getAppPostgresPool();
  const duplicate = await pool.query<{ id: string }>(
    `SELECT id FROM cbp_ruling_relationships
     WHERE ruling_id = $1
       AND related_ruling_number = $2
       AND relationship_type = $3
     LIMIT 1`,
    [input.rulingId, input.relatedRulingNumber, input.relationshipType],
  );
  if (duplicate.rows[0]) return;
  await pool.query(
    `INSERT INTO cbp_ruling_relationships (
       id, ruling_id, related_ruling_id, related_ruling_number,
       relationship_type, source_reference, created_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      input.id,
      input.rulingId,
      input.relatedRulingId,
      input.relatedRulingNumber,
      input.relationshipType,
      input.sourceReference,
      input.createdAt.getTime(),
    ],
  );
}

export async function listCbpRulingsForMatchingPostgres(limit: number) {
  const pool = getAppPostgresPool();
  const result = await pool.query<CbpRulingRow>(
    `SELECT * FROM cbp_rulings ORDER BY updated_at DESC LIMIT $1`,
    [limit],
  );
  return result.rows.map(mapCbpRulingRow);
}

export async function countCbpRulingsPostgres() {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM cbp_rulings`,
  );
  return Number(result.rows[0]?.count ?? 0);
}

// --- legal notes / code context ---

export async function listHtsCodesByNormalizedPrefixPostgres(input: {
  normalizedPrefix: string;
  editionId?: string;
  limit?: number;
}) {
  const pool = getAppPostgresPool();
  const values: unknown[] = [`${input.normalizedPrefix}%`];
  let sqlText = `SELECT id, edition_id, hts_code, normalized_code, parent_code,
                        description, classification_level, general_rate, special_rate
                 FROM hts_codes
                 WHERE normalized_code LIKE $1`;
  if (input.editionId) {
    values.push(input.editionId);
    sqlText += ` AND edition_id = $2`;
  }
  values.push(input.limit ?? 50);
  sqlText += ` LIMIT $${values.length}`;
  const result = await pool.query<{
    id: string;
    edition_id: string;
    hts_code: string;
    normalized_code: string;
    parent_code: string | null;
    description: string;
    classification_level: string;
    general_rate: string | null;
    special_rate: string | null;
  }>(sqlText, values);
  return result.rows.map((row) => ({
    id: row.id,
    editionId: row.edition_id,
    htsCode: row.hts_code,
    normalizedCode: row.normalized_code,
    parentCode: row.parent_code,
    description: row.description,
    classificationLevel: row.classification_level,
    generalRate: row.general_rate,
    specialRate: row.special_rate,
  }));
}

export async function listHtsLegalNotesPostgres(input: {
  chapter: string;
  heading: string;
  editionId?: string;
  limit?: number;
}) {
  const pool = getAppPostgresPool();
  const values: unknown[] = [
    input.chapter,
    input.heading,
    `${input.chapter}%`,
  ];
  let sqlText = `SELECT id, note_type, chapter_or_section, note_reference,
                        official_text, source_reference
                 FROM hts_legal_notes
                 WHERE (
                   chapter_or_section = $1
                   OR chapter_or_section = $2
                   OR chapter_or_section LIKE $3
                 )`;
  if (input.editionId) {
    values.push(input.editionId);
    sqlText += ` AND hts_edition_id = $${values.length}`;
  }
  values.push(input.limit ?? 50);
  sqlText += ` LIMIT $${values.length}`;
  const result = await pool.query<{
    id: string;
    note_type: string;
    chapter_or_section: string;
    note_reference: string | null;
    official_text: string;
    source_reference: string | null;
  }>(sqlText, values);
  return result.rows.map((row) => ({
    id: row.id,
    noteType: row.note_type,
    chapterOrSection: row.chapter_or_section,
    noteReference: row.note_reference,
    officialText: row.official_text,
    sourceReference: row.source_reference,
  }));
}

// --- verified classifications ---

export type VerifiedClassificationRow = {
  id: string;
  company_id: string;
  product_id: string | null;
  original_description: string;
  normalized_description: string;
  product_fingerprint: string;
  manufacturer: string | null;
  manufacturer_part_number: string | null;
  sku: string | null;
  material: string | null;
  primary_function: string | null;
  intended_use: string | null;
  technical_characteristics: string | null;
  confirmed_hts_code: string;
  hts_edition_id: string | null;
  classification_explanation: string | null;
  supporting_evidence_json: string;
  cbp_ruling_references_json: string;
  reviewer_identifier: string | null;
  verification_status: string;
  verified_at: number | string | null;
  version: number | string;
  created_at: number | string;
  updated_at: number | string;
};

export function mapVerifiedClassificationRow(row: VerifiedClassificationRow) {
  return {
    id: row.id,
    companyId: row.company_id,
    productId: row.product_id,
    originalDescription: row.original_description,
    normalizedDescription: row.normalized_description,
    productFingerprint: row.product_fingerprint,
    manufacturer: row.manufacturer,
    manufacturerPartNumber: row.manufacturer_part_number,
    sku: row.sku,
    material: row.material,
    primaryFunction: row.primary_function,
    intendedUse: row.intended_use,
    technicalCharacteristics: row.technical_characteristics,
    confirmedHtsCode: row.confirmed_hts_code,
    htsEditionId: row.hts_edition_id,
    classificationExplanation: row.classification_explanation,
    supportingEvidenceJson: row.supporting_evidence_json,
    cbpRulingReferencesJson: row.cbp_ruling_references_json,
    reviewerIdentifier: row.reviewer_identifier,
    verificationStatus: row.verification_status,
    verifiedAt:
      row.verified_at == null
        ? null
        : new Date(requireEpochMs(row.verified_at)),
    version: Number(row.version),
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

export async function searchVerifiedClassificationsPostgres(input: {
  companyId?: string | null;
  htsCode?: string | null;
  status?: string | null;
  q?: string | null;
  limit: number;
}) {
  const pool = getAppPostgresPool();
  const filters: string[] = [];
  const values: unknown[] = [];
  let idx = 1;
  if (input.companyId) {
    filters.push(`company_id = $${idx++}`);
    values.push(input.companyId);
  }
  if (input.htsCode?.trim()) {
    filters.push(`confirmed_hts_code LIKE $${idx++}`);
    values.push(`${input.htsCode.trim()}%`);
  }
  if (input.status) {
    filters.push(`verification_status = $${idx++}`);
    values.push(input.status);
  }
  if (input.q?.trim()) {
    filters.push(
      `(lower(original_description) LIKE $${idx} OR lower(normalized_description) LIKE $${idx} OR lower(coalesce(sku,'')) LIKE $${idx})`,
    );
    values.push(`%${input.q.trim().toLowerCase()}%`);
    idx += 1;
  }
  values.push(input.limit);
  const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  const result = await pool.query<VerifiedClassificationRow>(
    `SELECT * FROM verified_classifications ${where}
     ORDER BY verified_at DESC NULLS LAST
     LIMIT $${idx}`,
    values,
  );
  return result.rows.map(mapVerifiedClassificationRow);
}

export async function getVerifiedClassificationPostgres(id: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<VerifiedClassificationRow>(
    `SELECT * FROM verified_classifications WHERE id = $1 LIMIT 1`,
    [id],
  );
  if (!result.rows[0]) return null;
  return mapVerifiedClassificationRow(result.rows[0]);
}

export async function listVerifiedClassificationVersionsPostgres(id: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    verified_classification_id: string;
    version: number | string;
    snapshot_json: string;
    created_at: number | string;
  }>(
    `SELECT * FROM verified_classification_versions
     WHERE verified_classification_id = $1
     ORDER BY version DESC`,
    [id],
  );
  return result.rows.map((row) => ({
    id: row.id,
    verifiedClassificationId: row.verified_classification_id,
    version: Number(row.version),
    snapshotJson: row.snapshot_json,
    createdAt: new Date(requireEpochMs(row.created_at)),
  }));
}

export async function insertVerifiedClassificationPostgres(input: {
  id: string;
  companyId: string;
  productId: string | null;
  originalDescription: string;
  normalizedDescription: string;
  productFingerprint: string;
  manufacturer: string | null;
  manufacturerPartNumber: string | null;
  sku: string | null;
  material: string | null;
  primaryFunction: string | null;
  intendedUse: string | null;
  technicalCharacteristics: string | null;
  confirmedHtsCode: string;
  htsEditionId: string | null;
  classificationExplanation: string | null;
  supportingEvidenceJson: string;
  cbpRulingReferencesJson: string;
  reviewerIdentifier: string | null;
  verificationStatus: string;
  verifiedAt: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO verified_classifications (
       id, company_id, product_id, original_description, normalized_description,
       product_fingerprint, manufacturer, manufacturer_part_number, sku, material,
       primary_function, intended_use, technical_characteristics, confirmed_hts_code,
       hts_edition_id, classification_explanation, supporting_evidence_json,
       cbp_ruling_references_json, reviewer_identifier, verification_status,
       verified_at, version, created_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24
     )`,
    [
      input.id,
      input.companyId,
      input.productId,
      input.originalDescription,
      input.normalizedDescription,
      input.productFingerprint,
      input.manufacturer,
      input.manufacturerPartNumber,
      input.sku,
      input.material,
      input.primaryFunction,
      input.intendedUse,
      input.technicalCharacteristics,
      input.confirmedHtsCode,
      input.htsEditionId,
      input.classificationExplanation,
      input.supportingEvidenceJson,
      input.cbpRulingReferencesJson,
      input.reviewerIdentifier,
      input.verificationStatus,
      input.verifiedAt.getTime(),
      input.version,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
}

export async function insertVerifiedClassificationVersionPostgres(input: {
  id: string;
  verifiedClassificationId: string;
  version: number;
  snapshotJson: string;
  createdAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO verified_classification_versions (
       id, verified_classification_id, version, snapshot_json, created_at
     ) VALUES ($1,$2,$3,$4,$5)`,
    [
      input.id,
      input.verifiedClassificationId,
      input.version,
      input.snapshotJson,
      input.createdAt.getTime(),
    ],
  );
}

export async function listVerifiedClassificationsForCompanyPostgres(
  companyId: string,
  limit: number,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<VerifiedClassificationRow>(
    `SELECT * FROM verified_classifications
     WHERE company_id = $1
     ORDER BY verified_at DESC NULLS LAST
     LIMIT $2`,
    [companyId, limit],
  );
  return result.rows.map(mapVerifiedClassificationRow);
}

export async function listAllVerifiedClassificationsPostgres() {
  const pool = getAppPostgresPool();
  const result = await pool.query<VerifiedClassificationRow>(
    `SELECT * FROM verified_classifications`,
  );
  return result.rows.map(mapVerifiedClassificationRow);
}

export async function updateVerifiedClassificationStatusPostgres(
  id: string,
  status: string,
  updatedAt: Date,
) {
  const pool = getAppPostgresPool();
  await pool.query(
    `UPDATE verified_classifications
     SET verification_status = $2, updated_at = $3
     WHERE id = $1`,
    [id, status, updatedAt.getTime()],
  );
}

export async function htsCodePresentInEditionPostgres(
  editionId: string,
  normalizedPrefix: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM hts_codes
     WHERE edition_id = $1 AND normalized_code LIKE $2
     LIMIT 1`,
    [editionId, `${normalizedPrefix}%`],
  );
  return Boolean(result.rows[0]);
}

export function requireProductOrThrow(
  product: unknown,
  message = "Product not found",
) {
  if (!product) throw new HttpError(404, message);
}
