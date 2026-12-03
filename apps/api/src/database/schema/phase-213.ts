import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { companies } from "./companies";
import { products } from "./products";
import { htsEditions, htsRecommendationRuns } from "./hts";

export const classificationQuestions = sqliteTable(
  "classification_questions",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recommendationRunId: text("recommendation_run_id").references(
      () => htsRecommendationRuns.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    question: text("question").notNull(),
    attributeKey: text("attribute_key").notNull(),
    explanation: text("explanation").notNull(),
    relatedCandidateCodesJson: text("related_candidate_codes_json")
      .notNull()
      .default("[]"),
    answerOptionsJson: text("answer_options_json").notNull().default("[]"),
    allowFreeText: integer("allow_free_text", { mode: "boolean" })
      .notNull()
      .default(true),
    status: text("status").notNull().default("pending"),
    priority: integer("priority").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("classification_questions_product_id_idx").on(table.productId),
    index("classification_questions_run_id_idx").on(table.recommendationRunId),
    check(
      "classification_questions_status_check",
      sql`${table.status} in ('pending', 'answered', 'skipped', 'outdated')`,
    ),
  ],
);

export const classificationAnswers = sqliteTable(
  "classification_answers",
  {
    id: text("id").primaryKey(),
    questionId: text("question_id")
      .notNull()
      .references(() => classificationQuestions.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    answerValue: text("answer_value").notNull(),
    answerSource: text("answer_source").notNull().default("user"),
    answeredAt: integer("answered_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("classification_answers_question_id_idx").on(table.questionId),
    index("classification_answers_product_id_idx").on(table.productId),
    check(
      "classification_answers_source_check",
      sql`${table.answerSource} in ('user', 'imported_document', 'system_inferred')`,
    ),
  ],
);

export const verifiedClassifications = sqliteTable(
  "verified_classifications",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    productId: text("product_id").references(() => products.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    originalDescription: text("original_description").notNull(),
    normalizedDescription: text("normalized_description").notNull(),
    productFingerprint: text("product_fingerprint").notNull(),
    manufacturer: text("manufacturer"),
    manufacturerPartNumber: text("manufacturer_part_number"),
    sku: text("sku"),
    material: text("material"),
    primaryFunction: text("primary_function"),
    intendedUse: text("intended_use"),
    technicalCharacteristics: text("technical_characteristics"),
    confirmedHtsCode: text("confirmed_hts_code").notNull(),
    htsEditionId: text("hts_edition_id").references(() => htsEditions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    classificationExplanation: text("classification_explanation"),
    supportingEvidenceJson: text("supporting_evidence_json")
      .notNull()
      .default("[]"),
    cbpRulingReferencesJson: text("cbp_ruling_references_json")
      .notNull()
      .default("[]"),
    reviewerIdentifier: text("reviewer_identifier"),
    verificationStatus: text("verification_status")
      .notNull()
      .default("current_edition_reviewed"),
    verifiedAt: integer("verified_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    version: integer("version").notNull().default(1),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("verified_classifications_company_id_idx").on(table.companyId),
    index("verified_classifications_hts_code_idx").on(table.confirmedHtsCode),
    index("verified_classifications_fingerprint_idx").on(
      table.productFingerprint,
    ),
    index("verified_classifications_sku_idx").on(table.sku),
    check(
      "verified_classifications_status_check",
      sql`${table.verificationStatus} in ('current_edition_reviewed', 'new_edition_review_required', 'code_changed', 'code_no_longer_present', 'historical_classification', 'marked_for_revalidation')`,
    ),
  ],
);

export const verifiedClassificationVersions = sqliteTable(
  "verified_classification_versions",
  {
    id: text("id").primaryKey(),
    verifiedClassificationId: text("verified_classification_id")
      .notNull()
      .references(() => verifiedClassifications.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    version: integer("version").notNull(),
    snapshotJson: text("snapshot_json").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("verified_classification_versions_parent_idx").on(
      table.verifiedClassificationId,
    ),
  ],
);

/** FTS5 virtual table — populated by hybridSemanticSearchService.rebuildEditionIndex */
export const htsCodesFts = sqliteTable("hts_codes_fts", {
  htsCodeId: text("hts_code_id").primaryKey(),
  htsCode: text("hts_code").notNull(),
  description: text("description").notNull(),
  hierarchicalText: text("hierarchical_text").notNull(),
  normalizedCode: text("normalized_code").notNull(),
  editionId: text("edition_id").notNull(),
});

export const semanticSearchIndexMetadata = sqliteTable(
  "semantic_search_index_metadata",
  {
    id: text("id").primaryKey(),
    sourceType: text("source_type").notNull(),
    sourceRecordId: text("source_record_id").notNull(),
    modelVersion: text("model_version").notNull(),
    indexVersion: text("index_version").notNull(),
    payloadJson: text("payload_json").notNull().default("{}"),
    indexedAt: integer("indexed_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("semantic_search_index_source_idx").on(
      table.sourceType,
      table.sourceRecordId,
    ),
    check(
      "semantic_search_index_source_check",
      sql`${table.sourceType} in ('hts_code', 'verified_classification', 'cbp_ruling')`,
    ),
  ],
);
