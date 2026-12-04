import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { products } from "./products";
import { shipments } from "./shipments";

export const htsEditions = sqliteTable(
  "hts_editions",
  {
    id: text("id").primaryKey(),
    editionLabel: text("edition_label").notNull(),
    revisionNumber: text("revision_number"),
    publicationDate: text("publication_date"),
    source: text("source").notNull(),
    sourceUrl: text("source_url"),
    sourceFilename: text("source_filename"),
    fileFormat: text("file_format"),
    fileChecksum: text("file_checksum"),
    importStatus: text("import_status").notNull().default("completed"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(false),
    rejectedCount: integer("rejected_count").notNull().default(0),
    warningCount: integer("warning_count").notNull().default(0),
    importWarningsJson: text("import_warnings_json").notNull().default("[]"),
    effectiveFrom: text("effective_from"),
    effectiveTo: text("effective_to"),
    importedAt: integer("imported_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    codeCount: integer("code_count").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("hts_editions_imported_at_idx").on(table.importedAt),
    index("hts_editions_checksum_idx").on(table.fileChecksum),
    index("hts_editions_is_active_idx").on(table.isActive),
    check(
      "hts_editions_import_status_check",
      sql`${table.importStatus} in ('pending', 'completed', 'partial', 'failed')`,
    ),
    check(
      "hts_editions_file_format_check",
      sql`${table.fileFormat} is null or ${table.fileFormat} in ('json', 'csv')`,
    ),
  ],
);

export const htsCodes = sqliteTable(
  "hts_codes",
  {
    id: text("id").primaryKey(),
    editionId: text("edition_id")
      .notNull()
      .references(() => htsEditions.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    htsCode: text("hts_code").notNull(),
    normalizedCode: text("normalized_code").notNull(),
    parentCode: text("parent_code"),
    statisticalSuffix: text("statistical_suffix"),
    description: text("description").notNull(),
    indent: integer("indent"),
    classificationLevel: text("classification_level").notNull(),
    unitOfQuantity: text("unit_of_quantity"),
    generalRate: text("general_rate"),
    specialRate: text("special_rate"),
    column2Rate: text("column_2_rate"),
    quotaQuantity: text("quota_quantity"),
    additionalDuties: text("additional_duties"),
    sourceMetadata: text("source_metadata"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("hts_codes_edition_normalized_uidx").on(
      table.editionId,
      table.normalizedCode,
    ),
    index("hts_codes_edition_id_idx").on(table.editionId),
    index("hts_codes_hts_code_idx").on(table.htsCode),
    index("hts_codes_normalized_code_idx").on(table.normalizedCode),
    index("hts_codes_parent_code_idx").on(table.parentCode),
    check(
      "hts_codes_level_check",
      sql`${table.classificationLevel} in ('chapter', 'heading', 'subheading', 'tariff_line', 'statistical', 'other')`,
    ),
  ],
);

export const htsClassificationReviews = sqliteTable(
  "hts_classification_reviews",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    originalHtsCode: text("original_hts_code"),
    selectedHtsCode: text("selected_hts_code"),
    validationStatus: text("validation_status").notNull(),
    reviewStatus: text("review_status").notNull().default("draft"),
    reviewNotes: text("review_notes"),
    flaggedForAdditionalReview: integer("flagged_for_additional_review", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    referenceEditionId: text("reference_edition_id").references(
      () => htsEditions.id,
      {
        onDelete: "set null",
        onUpdate: "cascade",
      },
    ),
    referenceEditionLabel: text("reference_edition_label"),
    confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
    reviewerIdentifier: text("reviewer_identifier"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("hts_classification_reviews_product_id_idx").on(table.productId),
    index("hts_classification_reviews_shipment_id_idx").on(table.shipmentId),
    check(
      "hts_classification_reviews_validation_check",
      sql`${table.validationStatus} in ('valid_reference_code', 'invalid_format', 'code_not_found', 'missing_hts_code', 'needs_classification_review', 'reference_data_unavailable')`,
    ),
    check(
      "hts_classification_reviews_status_check",
      sql`${table.reviewStatus} in ('draft', 'flagged', 'confirmed')`,
    ),
  ],
);

export const htsRecommendationRuns = sqliteTable(
  "hts_recommendation_runs",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    htsEditionId: text("hts_edition_id").references(() => htsEditions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    searchQuery: text("search_query").notNull(),
    inputAttributesJson: text("input_attributes_json").notNull().default("{}"),
    algorithmVersion: text("algorithm_version").notNull(),
    status: text("status").notNull().default("completed"),
    questionsJson: text("questions_json").notNull().default("[]"),
    productUnderstandingJson: text("product_understanding_json"),
    otherResultsJson: text("other_results_json").default("[]"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("hts_recommendation_runs_product_id_idx").on(table.productId),
    index("hts_recommendation_runs_shipment_id_idx").on(table.shipmentId),
    check(
      "hts_recommendation_runs_status_check",
      sql`${table.status} in ('pending', 'completed', 'failed', 'outdated')`,
    ),
  ],
);

export const htsRecommendationCandidates = sqliteTable(
  "hts_recommendation_candidates",
  {
    id: text("id").primaryKey(),
    recommendationRunId: text("recommendation_run_id")
      .notNull()
      .references(() => htsRecommendationRuns.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    htsEntryId: text("hts_entry_id")
      .notNull()
      .references(() => htsCodes.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    searchRelevanceScore: real("search_relevance_score").notNull(),
    candidateLabel: text("candidate_label").notNull(),
    matchingAttributesJson: text("matching_attributes_json")
      .notNull()
      .default("[]"),
    missingAttributesJson: text("missing_attributes_json")
      .notNull()
      .default("[]"),
    conflictFlagsJson: text("conflict_flags_json").notNull().default("[]"),
    recommendationReason: text("recommendation_reason").notNull(),
    reviewStatus: text("review_status").notNull().default("suggested"),
    hierarchicalDescription: text("hierarchical_description"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("hts_recommendation_candidates_run_id_idx").on(
      table.recommendationRunId,
    ),
    check(
      "hts_recommendation_candidates_label_check",
      sql`${table.candidateLabel} in ('strong_candidate', 'possible_candidate', 'requires_more_information', 'potentially_inconsistent', 'weak_unrelated')`,
    ),
    check(
      "hts_recommendation_candidates_review_check",
      sql`${table.reviewStatus} in ('suggested', 'flagged_for_research', 'selected', 'rejected', 'confirmed')`,
    ),
  ],
);

export const productClassificationAttributes = sqliteTable(
  "product_classification_attributes",
  {
    productId: text("product_id")
      .primaryKey()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    attributesJson: text("attributes_json").notNull().default("{}"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
);

export const dutyEstimates = sqliteTable(
  "duty_estimates",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    htsCode: text("hts_code").notNull(),
    htsEditionId: text("hts_edition_id").references(() => htsEditions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    htsEditionLabel: text("hts_edition_label"),
    originCountry: text("origin_country").notNull(),
    customsValue: integer("customs_value").notNull(),
    currency: text("currency").notNull(),
    entryDate: text("entry_date"),
    generalRateRaw: text("general_rate_raw"),
    rateType: text("rate_type").notNull(),
    baseDutyAmount: integer("base_duty_amount"),
    additionalDutyAmount: integer("additional_duty_amount"),
    estimatedTotalDuty: integer("estimated_total_duty"),
    calculationStatus: text("calculation_status").notNull(),
    calculationNotesJson: text("calculation_notes_json").notNull().default("[]"),
    formula: text("formula"),
    additionalDutyStatus: text("additional_duty_status")
      .notNull()
      .default("incomplete"),
    reviewNotes: text("review_notes"),
    overrideReason: text("override_reason"),
    isStale: integer("is_stale", { mode: "boolean" }).notNull().default(false),
    supersededById: text("superseded_by_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("duty_estimates_shipment_id_idx").on(table.shipmentId),
    index("duty_estimates_product_id_idx").on(table.productId),
    index("duty_estimates_hts_edition_id_idx").on(table.htsEditionId),
    index("duty_estimates_status_idx").on(table.calculationStatus),
    check(
      "duty_estimates_rate_type_check",
      sql`${table.rateType} in ('ad_valorem', 'free', 'specific', 'compound', 'special_conditional', 'unsupported', 'missing')`,
    ),
    check(
      "duty_estimates_status_check",
      sql`${table.calculationStatus} in ('not_calculated', 'ready_for_review', 'requires_additional_information', 'requires_additional_duty_review', 'partial_estimate', 'reviewed', 'approved_estimate', 'stale')`,
    ),
  ],
);

/**
 * Validation of an HTS code already assigned/imported on a product.
 * Separate from recommendation runs — never silently overwrites product.hts_code.
 */
export const htsAssignedCodeValidations = sqliteTable(
  "hts_assigned_code_validations",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    submittedHtsCode: text("submitted_hts_code").notNull(),
    normalizedSubmittedCode: text("normalized_submitted_code"),
    officialDescription: text("official_description"),
    hierarchyPath: text("hierarchy_path"),
    status: text("status").notNull(),
    explanation: text("explanation").notNull(),
    supportingEvidenceJson: text("supporting_evidence_json")
      .notNull()
      .default("[]"),
    conflictingCharacteristicsJson: text("conflicting_characteristics_json")
      .notNull()
      .default("[]"),
    missingInformationJson: text("missing_information_json")
      .notNull()
      .default("[]"),
    officialSourcesJson: text("official_sources_json").notNull().default("[]"),
    codeKind: text("code_kind"),
    existsInEdition: integer("exists_in_edition", { mode: "boolean" })
      .notNull()
      .default(false),
    isCompleteStatistical: integer("is_complete_statistical", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    alternativesJson: text("alternatives_json").notNull().default("[]"),
    documentHtsCode: text("document_hts_code"),
    htsEditionId: text("hts_edition_id").references(() => htsEditions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    htsEditionLabel: text("hts_edition_label"),
    importDate: text("import_date"),
    algorithmVersion: text("algorithm_version").notNull(),
    decision: text("decision").notNull().default("pending"),
    decisionNotes: text("decision_notes"),
    selectedAlternativeCode: text("selected_alternative_code"),
    validatedAt: integer("validated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("hts_assigned_code_validations_product_id_idx").on(table.productId),
    index("hts_assigned_code_validations_shipment_id_idx").on(table.shipmentId),
    index("hts_assigned_code_validations_status_idx").on(table.status),
    uniqueIndex("hts_assigned_code_validations_product_uidx").on(table.productId),
    check(
      "hts_assigned_code_validations_status_check",
      sql`${table.status} in ('appears_appropriate', 'plausible_review_required', 'potential_mismatch', 'invalid_not_found', 'outdated_code', 'insufficient_information', 'manual_review_required', 'not_yet_validated')`,
    ),
    check(
      "hts_assigned_code_validations_decision_check",
      sql`${table.decision} in ('keep_existing', 'select_alternative', 'request_more_information', 'manual_review', 'pending')`,
    ),
  ],
);
