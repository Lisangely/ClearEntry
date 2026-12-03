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

export const productWebResearchCache = sqliteTable(
  "product_web_research_cache",
  {
    id: text("id").primaryKey(),
    productId: text("product_id").references(() => products.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    queryFingerprint: text("query_fingerprint").notNull(),
    provider: text("provider").notNull(),
    queryText: text("query_text").notNull(),
    requestJson: text("request_json").notNull().default("{}"),
    responseJson: text("response_json").notNull().default("{}"),
    interpretationJson: text("interpretation_json").notNull().default("{}"),
    status: text("status").notNull().default("completed"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("product_web_research_cache_fingerprint_idx").on(
      table.queryFingerprint,
    ),
    index("product_web_research_cache_product_id_idx").on(table.productId),
    check(
      "product_web_research_cache_status_check",
      sql`${table.status} in ('completed', 'failed', 'unavailable')`,
    ),
  ],
);

export const productEnrichedProfiles = sqliteTable(
  "product_enriched_profiles",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    researchCacheId: text("research_cache_id").references(
      () => productWebResearchCache.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    status: text("status").notNull().default("draft"),
    productType: text("product_type"),
    primaryFunction: text("primary_function"),
    intendedUse: text("intended_use"),
    material: text("material"),
    components: text("components"),
    technicalCharacteristics: text("technical_characteristics"),
    productCategory: text("product_category"),
    confirmedFactsJson: text("confirmed_facts_json").notNull().default("[]"),
    acceptedSourceUrlsJson: text("accepted_source_urls_json")
      .notNull()
      .default("[]"),
    caveatsJson: text("caveats_json").notNull().default("[]"),
    originalDescriptionSnapshot: text("original_description_snapshot"),
    confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
    rejectedAt: integer("rejected_at", { mode: "timestamp_ms" }),
    rejectionReason: text("rejection_reason"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("product_enriched_profiles_product_id_idx").on(table.productId),
    check(
      "product_enriched_profiles_status_check",
      sql`${table.status} in ('draft', 'confirmed', 'rejected')`,
    ),
  ],
);

export const productWebResearchUsage = sqliteTable(
  "product_web_research_usage",
  {
    id: text("id").primaryKey(),
    dayKey: text("day_key").notNull(),
    requestCount: integer("request_count").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("product_web_research_usage_day_uidx").on(table.dayKey),
  ],
);

/** Background automatic product web research runs (non-blocking). */
export const productWebResearchAutoRuns = sqliteTable(
  "product_web_research_auto_runs",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    status: text("status").notNull().default("pending"),
    trigger: text("trigger").notNull(),
    queryFingerprint: text("query_fingerprint"),
    researchCacheId: text("research_cache_id").references(
      () => productWebResearchCache.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    enrichedProfileId: text("enriched_profile_id").references(
      () => productEnrichedProfiles.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    message: text("message"),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    completedAt: integer("completed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("product_web_research_auto_runs_product_id_idx").on(table.productId),
    index("product_web_research_auto_runs_status_idx").on(table.status),
    index("product_web_research_auto_runs_fingerprint_idx").on(
      table.queryFingerprint,
    ),
    check(
      "product_web_research_auto_runs_status_check",
      sql`${table.status} in ('pending', 'researching', 'completed', 'needs_review', 'failed', 'not_configured', 'skipped')`,
    ),
  ],
);
