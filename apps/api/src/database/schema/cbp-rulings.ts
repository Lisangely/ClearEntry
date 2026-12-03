import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { products } from "./products";
import { htsRecommendationRuns } from "./hts";

export const cbpRulings = sqliteTable(
  "cbp_rulings",
  {
    id: text("id").primaryKey(),
    rulingNumber: text("ruling_number").notNull(),
    normalizedRulingNumber: text("normalized_ruling_number").notNull(),
    rulingDate: text("ruling_date"),
    officialUrl: text("official_url"),
    productDescription: text("product_description").notNull(),
    productType: text("product_type"),
    materials: text("materials"),
    intendedUse: text("intended_use"),
    technicalCharacteristics: text("technical_characteristics"),
    htsCode: text("hts_code"),
    reasoning: text("reasoning"),
    legalReferences: text("legal_references"),
    status: text("status").notNull().default("unknown_status"),
    statusNotes: text("status_notes"),
    lastVerifiedAt: integer("last_verified_at", { mode: "timestamp_ms" }),
    sourceMode: text("source_mode").notNull().default("manual"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("cbp_rulings_normalized_uidx").on(table.normalizedRulingNumber),
    index("cbp_rulings_hts_code_idx").on(table.htsCode),
    index("cbp_rulings_status_idx").on(table.status),
    check(
      "cbp_rulings_status_check",
      sql`${table.status} in ('active_no_superseding_identified', 'modified', 'revoked', 'superseded', 'historical_requires_verification', 'unknown_status')`,
    ),
    check(
      "cbp_rulings_source_mode_check",
      sql`${table.sourceMode} in ('manual', 'automated_disabled', 'automated')`,
    ),
  ],
);

export const cbpRulingRelationships = sqliteTable(
  "cbp_ruling_relationships",
  {
    id: text("id").primaryKey(),
    rulingId: text("ruling_id")
      .notNull()
      .references(() => cbpRulings.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    relatedRulingId: text("related_ruling_id").references(() => cbpRulings.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    relatedRulingNumber: text("related_ruling_number").notNull(),
    relationshipType: text("relationship_type").notNull(),
    sourceReference: text("source_reference"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("cbp_ruling_relationships_ruling_id_idx").on(table.rulingId),
    check(
      "cbp_ruling_relationships_type_check",
      sql`${table.relationshipType} in ('modifies', 'modified_by', 'revokes', 'revoked_by', 'supersedes', 'superseded_by', 'related')`,
    ),
  ],
);

export const productClassificationProfiles = sqliteTable(
  "product_classification_profiles",
  {
    productId: text("product_id")
      .primaryKey()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    productType: text("product_type"),
    primaryFunction: text("primary_function"),
    intendedUse: text("intended_use"),
    material: text("material"),
    construction: text("construction"),
    composition: text("composition"),
    capacity: text("capacity"),
    dimensions: text("dimensions"),
    weight: text("weight"),
    technicalSpecs: text("technical_specs"),
    powerRating: text("power_rating"),
    isCompleteUnit: integer("is_complete_unit", { mode: "boolean" }),
    articleRole: text("article_role"),
    verifiedAttributesJson: text("verified_attributes_json")
      .notNull()
      .default("[]"),
    notes: text("notes"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    check(
      "product_classification_profiles_role_check",
      sql`${table.articleRole} is null or ${table.articleRole} in ('complete_article', 'part', 'accessory', 'unknown')`,
    ),
  ],
);

export const classificationEvidence = sqliteTable(
  "classification_evidence",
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
      {
        onDelete: "set null",
        onUpdate: "cascade",
      },
    ),
    evidenceType: text("evidence_type").notNull(),
    sourceReference: text("source_reference"),
    supportingFactsJson: text("supporting_facts_json").notNull().default("[]"),
    conflictingFactsJson: text("conflicting_facts_json")
      .notNull()
      .default("[]"),
    reviewStatus: text("review_status").notNull().default("suggested"),
    payloadJson: text("payload_json").notNull().default("{}"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("classification_evidence_product_id_idx").on(table.productId),
    index("classification_evidence_run_id_idx").on(table.recommendationRunId),
    check(
      "classification_evidence_type_check",
      sql`${table.evidenceType} in ('hts_hierarchy', 'legal_note', 'gri_consideration', 'cbp_ruling', 'product_attribute', 'user_note')`,
    ),
    check(
      "classification_evidence_review_check",
      sql`${table.reviewStatus} in ('suggested', 'accepted', 'rejected', 'needs_review')`,
    ),
  ],
);

export const htsLegalNotes = sqliteTable(
  "hts_legal_notes",
  {
    id: text("id").primaryKey(),
    htsEditionId: text("hts_edition_id"),
    noteType: text("note_type").notNull(),
    chapterOrSection: text("chapter_or_section"),
    noteReference: text("note_reference"),
    officialText: text("official_text"),
    sourceReference: text("source_reference"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("hts_legal_notes_edition_idx").on(table.htsEditionId),
    index("hts_legal_notes_chapter_idx").on(table.chapterOrSection),
    check(
      "hts_legal_notes_type_check",
      sql`${table.noteType} in ('section_note', 'chapter_note', 'subheading_note', 'additional_us_note', 'general_note')`,
    ),
  ],
);
