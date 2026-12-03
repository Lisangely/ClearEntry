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

export const productMaterialProfiles = sqliteTable(
  "product_material_profiles",
  {
    productId: text("product_id")
      .primaryKey()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    materialComposition: text("material_composition"),
    containsSteel: integer("contains_steel", { mode: "boolean" }),
    containsAluminum: integer("contains_aluminum", { mode: "boolean" }),
    containsCopper: integer("contains_copper", { mode: "boolean" }),
    containsOtherMetal: integer("contains_other_metal", { mode: "boolean" }),
    steelPercentage: real("steel_percentage"),
    aluminumPercentage: real("aluminum_percentage"),
    copperPercentage: real("copper_percentage"),
    materialCompositionVerified: integer("material_composition_verified", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    materialEvidenceSource: text("material_evidence_source"),
    metalWeight: real("metal_weight"),
    totalProductWeight: real("total_product_weight"),
    applicableMetalValue: real("applicable_metal_value"),
    countryOfMeltAndPour: text("country_of_melt_and_pour"),
    countryOfSmeltAndCast: text("country_of_smelt_and_cast"),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    check(
      "product_material_profiles_steel_pct",
      sql`${table.steelPercentage} is null or (${table.steelPercentage} >= 0 and ${table.steelPercentage} <= 100)`,
    ),
    check(
      "product_material_profiles_aluminum_pct",
      sql`${table.aluminumPercentage} is null or (${table.aluminumPercentage} >= 0 and ${table.aluminumPercentage} <= 100)`,
    ),
    check(
      "product_material_profiles_copper_pct",
      sql`${table.copperPercentage} is null or (${table.copperPercentage} >= 0 and ${table.copperPercentage} <= 100)`,
    ),
  ],
);

export const productComplianceWarnings = sqliteTable(
  "product_compliance_warnings",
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
    warningType: text("warning_type").notNull(),
    fingerprint: text("fingerprint").notNull(),
    title: text("title").notNull(),
    explanation: text("explanation").notNull(),
    evidenceType: text("evidence_type").notNull(),
    status: text("status").notNull().default("potential"),
    category: text("category"),
    metalStatus: text("metal_status"),
    fdaCategory: text("fda_category"),
    usmcaStatus: text("usmca_status"),
    missingInformationJson: text("missing_information_json")
      .notNull()
      .default("[]"),
    sourceReferencesJson: text("source_references_json")
      .notNull()
      .default("[]"),
    detailsJson: text("details_json").notNull().default("{}"),
    htsCode: text("hts_code"),
    reviewNotes: text("review_notes"),
    ruleVersion: text("rule_version").notNull(),
    outdated: integer("outdated", { mode: "boolean" }).notNull().default(false),
    generatedAt: integer("generated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("product_compliance_warnings_fingerprint_uidx").on(
      table.productId,
      table.warningType,
      table.fingerprint,
    ),
    index("product_compliance_warnings_shipment_id_idx").on(table.shipmentId),
    index("product_compliance_warnings_product_id_idx").on(table.productId),
    index("product_compliance_warnings_type_idx").on(table.warningType),
    check(
      "product_compliance_warnings_type_check",
      sql`${table.warningType} in ('metal_worksheet', 'fda_review', 'usmca_origin')`,
    ),
    check(
      "product_compliance_warnings_evidence_check",
      sql`${table.evidenceType} in ('explicit', 'inferred', 'verified_rule', 'manual')`,
    ),
    check(
      "product_compliance_warnings_status_check",
      sql`${table.status} in ('potential', 'requires_information', 'under_review', 'resolved', 'not_applicable')`,
    ),
  ],
);
