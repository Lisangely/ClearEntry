import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { htsEditions } from "./hts";
import { products } from "./products";
import { shipments } from "./shipments";

export const tariffMeasures = sqliteTable(
  "tariff_measures",
  {
    id: text("id").primaryKey(),
    measureType: text("measure_type").notNull(),
    officialIdentifier: text("official_identifier").notNull(),
    description: text("description").notNull(),
    countryScope: text("country_scope"),
    htsScope: text("hts_scope"),
    legalConditions: text("legal_conditions"),
    effectiveFrom: text("effective_from"),
    effectiveTo: text("effective_to"),
    publicationDate: text("publication_date"),
    rawRateExpression: text("raw_rate_expression"),
    sourceUrl: text("source_url").notNull(),
    sourceDocument: text("source_document"),
    verifiedAt: integer("verified_at", { mode: "timestamp_ms" }),
    dataStatus: text("data_status").notNull().default("unverified"),
    exclusionNotes: text("exclusion_notes"),
    cumulativeTreatment: text("cumulative_treatment")
      .notNull()
      .default("unknown"),
    contentChecksum: text("content_checksum"),
    retrievedAt: integer("retrieved_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("tariff_measures_identifier_type_uidx").on(
      table.officialIdentifier,
      table.measureType,
    ),
    index("tariff_measures_type_idx").on(table.measureType),
    index("tariff_measures_data_status_idx").on(table.dataStatus),
    check(
      "tariff_measures_type_check",
      sql`${table.measureType} in ('chapter_99', 'section_301', 'section_232', 'other_additional')`,
    ),
    check(
      "tariff_measures_data_status_check",
      sql`${table.dataStatus} in ('current', 'historical', 'superseded', 'unverified')`,
    ),
    check(
      "tariff_measures_cumulative_check",
      sql`${table.cumulativeTreatment} in ('unknown', 'cumulative', 'alternative', 'exception')`,
    ),
  ],
);

export const productTariffReviews = sqliteTable(
  "product_tariff_reviews",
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
    tariffMeasureId: text("tariff_measure_id")
      .notNull()
      .references(() => tariffMeasures.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    applicabilityStatus: text("applicability_status").notNull(),
    evidenceReference: text("evidence_reference"),
    notes: text("notes"),
    htsCode: text("hts_code"),
    htsEditionId: text("hts_edition_id").references(() => htsEditions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    originCountry: text("origin_country"),
    entryDate: text("entry_date"),
    reviewVersion: integer("review_version").notNull().default(1),
    reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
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
    index("product_tariff_reviews_product_id_idx").on(table.productId),
    index("product_tariff_reviews_shipment_id_idx").on(table.shipmentId),
    index("product_tariff_reviews_measure_id_idx").on(table.tariffMeasureId),
    check(
      "product_tariff_reviews_status_check",
      sql`${table.applicabilityStatus} in ('potentially_applicable', 'applicable_verified', 'not_applicable_verified', 'requires_additional_information', 'requires_manual_review', 'reference_data_unavailable')`,
    ),
  ],
);

export const adcvdCases = sqliteTable(
  "adcvd_cases",
  {
    id: text("id").primaryKey(),
    caseNumber: text("case_number").notNull(),
    caseType: text("case_type").notNull(),
    country: text("country").notNull(),
    productDescription: text("product_description").notNull(),
    scopeText: text("scope_text").notNull(),
    orderStatus: text("order_status").notNull().default("unknown"),
    effectiveDate: text("effective_date"),
    htsReferences: text("hts_references"),
    sourceUrl: text("source_url").notNull(),
    sourceDocument: text("source_document"),
    cashDepositNotes: text("cash_deposit_notes"),
    contentChecksum: text("content_checksum"),
    sourceVerifiedAt: integer("source_verified_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("adcvd_cases_case_number_uidx").on(table.caseNumber),
    index("adcvd_cases_country_idx").on(table.country),
    index("adcvd_cases_type_idx").on(table.caseType),
    check(
      "adcvd_cases_type_check",
      sql`${table.caseType} in ('AD', 'CVD', 'AD_CVD')`,
    ),
    check(
      "adcvd_cases_order_status_check",
      sql`${table.orderStatus} in ('investigation', 'order', 'administrative_review', 'revoked', 'unknown')`,
    ),
  ],
);

export const productAdcvdReviews = sqliteTable(
  "product_adcvd_reviews",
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
    adcvdCaseId: text("adcvd_case_id")
      .notNull()
      .references(() => adcvdCases.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    producer: text("producer"),
    exporter: text("exporter"),
    manufacturer: text("manufacturer"),
    scopeReviewStatus: text("scope_review_status").notNull(),
    reviewNotes: text("review_notes"),
    supportingEvidence: text("supporting_evidence"),
    entryDate: text("entry_date"),
    reviewVersion: integer("review_version").notNull().default(1),
    reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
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
    index("product_adcvd_reviews_product_id_idx").on(table.productId),
    index("product_adcvd_reviews_shipment_id_idx").on(table.shipmentId),
    index("product_adcvd_reviews_case_id_idx").on(table.adcvdCaseId),
    check(
      "product_adcvd_reviews_status_check",
      sql`${table.scopeReviewStatus} in ('not_started', 'potential_exposure', 'requires_manual_review', 'in_scope_confirmed', 'out_of_scope_confirmed', 'insufficient_information')`,
    ),
  ],
);
