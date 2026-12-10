/**
 * Postgres dual-path helpers for product web research persistence.
 * Never invents HTS codes or confidence — reads/writes stored rows only.
 */
import type {
  ProductWebResearchAutoStatus,
  ProductWebResearchTrigger,
} from "@clearentry/shared";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import type { productEnrichedProfiles } from "../../database/schema";
import type { productWebResearchAutoRuns } from "../../database/schema";
import type { productWebResearchCache } from "../../database/schema";
import { createId } from "../../database/ids";
import { loadProductWithShipmentPostgres } from "./hts-recommendation.postgres";

export {
  loadClassificationAttributesPostgres,
  saveClassificationAttributesPostgres,
} from "./hts-recommendation.postgres";

type EnrichedProfilePgRow = {
  id: string;
  product_id: string;
  research_cache_id: string | null;
  status: string;
  product_type: string | null;
  primary_function: string | null;
  intended_use: string | null;
  material: string | null;
  components: string | null;
  technical_characteristics: string | null;
  product_category: string | null;
  confirmed_facts_json: string;
  accepted_source_urls_json: string;
  caveats_json: string;
  original_description_snapshot: string | null;
  confirmed_at: number | string | null;
  rejected_at: number | string | null;
  rejection_reason: string | null;
  created_at: number | string;
  updated_at: number | string;
};

type AutoRunPgRow = {
  id: string;
  product_id: string;
  status: string;
  trigger: string;
  query_fingerprint: string | null;
  research_cache_id: string | null;
  enriched_profile_id: string | null;
  message: string | null;
  started_at: number | string | null;
  completed_at: number | string | null;
  created_at: number | string;
  updated_at: number | string;
};

type CachePgRow = {
  id: string;
  product_id: string | null;
  query_fingerprint: string;
  provider: string;
  query_text: string;
  request_json: string;
  response_json: string;
  interpretation_json: string;
  status: string;
  created_at: number | string;
  expires_at: number | string;
};

type UsagePgRow = {
  id: string;
  day_key: string;
  request_count: number | string;
  updated_at: number | string;
};

function optionalEpochMs(value: number | string | null | undefined) {
  if (value == null) return null;
  return new Date(requireEpochMs(value));
}

export function enrichedProfileRowToSelect(
  row: EnrichedProfilePgRow,
): typeof productEnrichedProfiles.$inferSelect {
  return {
    id: row.id,
    productId: row.product_id,
    researchCacheId: row.research_cache_id,
    status: row.status,
    productType: row.product_type,
    primaryFunction: row.primary_function,
    intendedUse: row.intended_use,
    material: row.material,
    components: row.components,
    technicalCharacteristics: row.technical_characteristics,
    productCategory: row.product_category,
    confirmedFactsJson: row.confirmed_facts_json,
    acceptedSourceUrlsJson: row.accepted_source_urls_json,
    caveatsJson: row.caveats_json,
    originalDescriptionSnapshot: row.original_description_snapshot,
    confirmedAt: optionalEpochMs(row.confirmed_at),
    rejectedAt: optionalEpochMs(row.rejected_at),
    rejectionReason: row.rejection_reason,
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

export function autoRunRowToSelect(
  row: AutoRunPgRow,
): typeof productWebResearchAutoRuns.$inferSelect {
  return {
    id: row.id,
    productId: row.product_id,
    status: row.status,
    trigger: row.trigger,
    queryFingerprint: row.query_fingerprint,
    researchCacheId: row.research_cache_id,
    enrichedProfileId: row.enriched_profile_id,
    message: row.message,
    startedAt: optionalEpochMs(row.started_at),
    completedAt: optionalEpochMs(row.completed_at),
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

export function researchCacheRowToSelect(
  row: CachePgRow,
): typeof productWebResearchCache.$inferSelect {
  return {
    id: row.id,
    productId: row.product_id,
    queryFingerprint: row.query_fingerprint,
    provider: row.provider,
    queryText: row.query_text,
    requestJson: row.request_json,
    responseJson: row.response_json,
    interpretationJson: row.interpretation_json,
    status: row.status,
    createdAt: new Date(requireEpochMs(row.created_at)),
    expiresAt: new Date(requireEpochMs(row.expires_at)),
  };
}

export async function loadProductByIdPostgres(productId: string) {
  const { product } = await loadProductWithShipmentPostgres(productId);
  return product;
}

export async function getWebResearchUsageCountPostgres(dayKey: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<Pick<UsagePgRow, "request_count">>(
    `SELECT request_count
     FROM product_web_research_usage
     WHERE day_key = $1
     LIMIT 1`,
    [dayKey],
  );
  const raw = result.rows[0]?.request_count;
  return raw == null ? 0 : Number(raw);
}

export async function incrementWebResearchUsagePostgres(
  dayKey: string,
): Promise<number> {
  const pool = getAppPostgresPool();
  const existing = await pool.query<UsagePgRow>(
    `SELECT id, request_count
     FROM product_web_research_usage
     WHERE day_key = $1
     LIMIT 1`,
    [dayKey],
  );
  const now = Date.now();
  if (existing.rows[0]) {
    const next = Number(existing.rows[0].request_count) + 1;
    await pool.query(
      `UPDATE product_web_research_usage
       SET request_count = $2, updated_at = $3
       WHERE id = $1`,
      [existing.rows[0].id, next, now],
    );
    return next;
  }
  const id = createId();
  await pool.query(
    `INSERT INTO product_web_research_usage (id, day_key, request_count, updated_at)
     VALUES ($1, $2, 1, $3)`,
    [id, dayKey, now],
  );
  return 1;
}

export async function getLatestConfirmedEnrichedProfileRowPostgres(
  productId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<EnrichedProfilePgRow>(
    `SELECT *
     FROM product_enriched_profiles
     WHERE product_id = $1 AND status = 'confirmed'
     ORDER BY confirmed_at DESC NULLS LAST
     LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function getLatestDraftEnrichedProfileRowPostgres(
  productId: string,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<EnrichedProfilePgRow>(
    `SELECT *
     FROM product_enriched_profiles
     WHERE product_id = $1 AND status = 'draft'
     ORDER BY updated_at DESC
     LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function getEnrichedProfileRowByIdPostgres(profileId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<EnrichedProfilePgRow>(
    `SELECT * FROM product_enriched_profiles WHERE id = $1 LIMIT 1`,
    [profileId],
  );
  return result.rows[0] ?? null;
}

export async function insertEnrichedProfilePostgres(input: {
  id: string;
  productId: string;
  researchCacheId: string | null;
  status: "draft" | "confirmed" | "rejected";
  productType?: string | null;
  primaryFunction?: string | null;
  intendedUse?: string | null;
  material?: string | null;
  components?: string | null;
  technicalCharacteristics?: string | null;
  productCategory?: string | null;
  confirmedFactsJson: string;
  acceptedSourceUrlsJson: string;
  caveatsJson: string;
  originalDescriptionSnapshot?: string | null;
  confirmedAt?: Date | null;
  rejectedAt?: Date | null;
  rejectionReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO product_enriched_profiles (
       id, product_id, research_cache_id, status,
       product_type, primary_function, intended_use, material, components,
       technical_characteristics, product_category,
       confirmed_facts_json, accepted_source_urls_json, caveats_json,
       original_description_snapshot, confirmed_at, rejected_at, rejection_reason,
       created_at, updated_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20
     )`,
    [
      input.id,
      input.productId,
      input.researchCacheId,
      input.status,
      input.productType ?? null,
      input.primaryFunction ?? null,
      input.intendedUse ?? null,
      input.material ?? null,
      input.components ?? null,
      input.technicalCharacteristics ?? null,
      input.productCategory ?? null,
      input.confirmedFactsJson,
      input.acceptedSourceUrlsJson,
      input.caveatsJson,
      input.originalDescriptionSnapshot ?? null,
      input.confirmedAt?.getTime() ?? null,
      input.rejectedAt?.getTime() ?? null,
      input.rejectionReason ?? null,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
}

export async function getAutoRunRowByIdPostgres(runId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AutoRunPgRow>(
    `SELECT * FROM product_web_research_auto_runs WHERE id = $1 LIMIT 1`,
    [runId],
  );
  return result.rows[0] ?? null;
}

export async function getLatestAutoRunRowPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AutoRunPgRow>(
    `SELECT *
     FROM product_web_research_auto_runs
     WHERE product_id = $1
     ORDER BY created_at DESC
     LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function listActiveAutoRunsForProductPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<AutoRunPgRow>(
    `SELECT *
     FROM product_web_research_auto_runs
     WHERE product_id = $1 AND status IN ('pending', 'researching')
     LIMIT 1`,
    [productId],
  );
  return result.rows;
}

export async function insertAutoRunPostgres(input: {
  id: string;
  productId: string;
  status: ProductWebResearchAutoStatus;
  trigger: ProductWebResearchTrigger;
  queryFingerprint?: string | null;
  researchCacheId?: string | null;
  enrichedProfileId?: string | null;
  message?: string | null;
  startedAt?: Date | null;
  completedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO product_web_research_auto_runs (
       id, product_id, status, trigger, query_fingerprint,
       research_cache_id, enriched_profile_id, message,
       started_at, completed_at, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      input.id,
      input.productId,
      input.status,
      input.trigger,
      input.queryFingerprint ?? null,
      input.researchCacheId ?? null,
      input.enrichedProfileId ?? null,
      input.message ?? null,
      input.startedAt?.getTime() ?? null,
      input.completedAt?.getTime() ?? null,
      input.createdAt.getTime(),
      input.updatedAt.getTime(),
    ],
  );
}

export async function updateAutoRunPostgres(
  runId: string,
  patch: Partial<{
    status: ProductWebResearchAutoStatus;
    queryFingerprint: string | null;
    researchCacheId: string | null;
    enrichedProfileId: string | null;
    message: string | null;
    startedAt: Date | null;
    completedAt: Date | null;
  }>,
) {
  const pool = getAppPostgresPool();
  const sets: string[] = ["updated_at = $2"];
  const values: unknown[] = [runId, Date.now()];
  let index = 3;

  const add = (column: string, value: unknown) => {
    sets.push(`${column} = $${index}`);
    values.push(value);
    index += 1;
  };

  if (patch.status !== undefined) add("status", patch.status);
  if (patch.queryFingerprint !== undefined) {
    add("query_fingerprint", patch.queryFingerprint);
  }
  if (patch.researchCacheId !== undefined) {
    add("research_cache_id", patch.researchCacheId);
  }
  if (patch.enrichedProfileId !== undefined) {
    add("enriched_profile_id", patch.enrichedProfileId);
  }
  if (patch.message !== undefined) add("message", patch.message);
  if (patch.startedAt !== undefined) {
    add("started_at", patch.startedAt?.getTime() ?? null);
  }
  if (patch.completedAt !== undefined) {
    add("completed_at", patch.completedAt?.getTime() ?? null);
  }

  await pool.query(
    `UPDATE product_web_research_auto_runs SET ${sets.join(", ")} WHERE id = $1`,
    values,
  );
}

export async function getFreshCompletedResearchCachePostgres(
  queryFingerprint: string,
  nowMs: number,
) {
  const pool = getAppPostgresPool();
  const result = await pool.query<CachePgRow>(
    `SELECT *
     FROM product_web_research_cache
     WHERE query_fingerprint = $1
       AND expires_at > $2
       AND status = 'completed'
     ORDER BY created_at DESC
     LIMIT 1`,
    [queryFingerprint, nowMs],
  );
  return result.rows[0] ?? null;
}

export async function getResearchCacheRowByIdPostgres(cacheId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<CachePgRow>(
    `SELECT * FROM product_web_research_cache WHERE id = $1 LIMIT 1`,
    [cacheId],
  );
  return result.rows[0] ?? null;
}

export async function insertResearchCachePostgres(input: {
  id: string;
  productId: string | null;
  queryFingerprint: string;
  provider: string;
  queryText: string;
  requestJson: string;
  responseJson: string;
  interpretationJson: string;
  status: string;
  createdAt: Date;
  expiresAt: Date;
}) {
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO product_web_research_cache (
       id, product_id, query_fingerprint, provider, query_text,
       request_json, response_json, interpretation_json, status,
       created_at, expires_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      input.id,
      input.productId,
      input.queryFingerprint,
      input.provider,
      input.queryText,
      input.requestJson,
      input.responseJson,
      input.interpretationJson,
      input.status,
      input.createdAt.getTime(),
      input.expiresAt.getTime(),
    ],
  );
}

export async function assertResearchCacheOwnedByProductPostgres(
  cacheId: string,
  productId: string,
) {
  const row = await getResearchCacheRowByIdPostgres(cacheId);
  if (!row || row.product_id !== productId) {
    throw new HttpError(404, "Research result not found for this product");
  }
  return row;
}