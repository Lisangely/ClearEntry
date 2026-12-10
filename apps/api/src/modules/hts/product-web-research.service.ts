import {
  confirmProductWebResearchSchema,
  productEnrichedProfileSchema,
  productWebResearchAutoRunSchema,
  productWebResearchAvailabilitySchema,
  productWebResearchInterpretationSchema,
  productWebResearchResultSchema,
  rejectProductWebResearchSchema,
  requestProductWebResearchSchema,
  type ConfirmProductWebResearchInput,
  type ProductClassificationAttributes,
  type ProductEnrichedProfile,
  type ProductWebResearchAutoRun,
  type ProductWebResearchAutoStatus,
  type ProductWebResearchAvailability,
  type ProductWebResearchFact,
  type ProductWebResearchInterpretation,
  type ProductWebResearchResult,
  type ProductWebResearchSource,
  type ProductWebResearchTrigger,
  type RejectProductWebResearchInput,
  type RequestProductWebResearchInput,
} from "@clearentry/shared";
import { createHash } from "node:crypto";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { env } from "../../config";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  productClassificationAttributes,
  productEnrichedProfiles,
  productWebResearchAutoRuns,
  productWebResearchCache,
  productWebResearchUsage,
  products,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import {
  isBraveSearchConfigured,
  searchBraveWeb,
  type BraveWebResult,
} from "./brave-search.client";
import {
  buildProductWebResearchQuery,
  interpretProductWebResearch,
  type ResearchQueryIdentity,
} from "./product-web-research.extract";
import {
  attributesFromProvisionalProfile,
  classifyAutoRunOutcome,
  localResearchIsInsufficient,
  shouldScheduleAutomaticResearch,
} from "./product-web-research.auto";
import {
  assertResearchCacheOwnedByProductPostgres,
  autoRunRowToSelect,
  enrichedProfileRowToSelect,
  getAutoRunRowByIdPostgres,
  getEnrichedProfileRowByIdPostgres,
  getFreshCompletedResearchCachePostgres,
  getLatestAutoRunRowPostgres,
  getLatestConfirmedEnrichedProfileRowPostgres,
  getLatestDraftEnrichedProfileRowPostgres,
  getWebResearchUsageCountPostgres,
  incrementWebResearchUsagePostgres,
  insertAutoRunPostgres,
  insertEnrichedProfilePostgres,
  insertResearchCachePostgres,
  listActiveAutoRunsForProductPostgres,
  loadClassificationAttributesPostgres,
  loadProductByIdPostgres,
  researchCacheRowToSelect,
  saveClassificationAttributesPostgres,
  updateAutoRunPostgres,
} from "./product-web-research.postgres";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function fingerprintFor(identity: ResearchQueryIdentity, queryText: string) {
  const payload = JSON.stringify({
    provider: "brave_search",
    queryText,
    productName: identity.productName,
    description: identity.description,
    sku: identity.sku,
    manufacturer: identity.manufacturer,
    brand: identity.brand,
    modelNumber: identity.modelNumber,
  });
  return createHash("sha256").update(payload).digest("hex");
}

function mapProfile(row: typeof productEnrichedProfiles.$inferSelect): ProductEnrichedProfile {
  return productEnrichedProfileSchema.parse({
    id: row.id,
    productId: row.productId,
    researchId: row.researchCacheId,
    status: row.status,
    productType: row.productType,
    primaryFunction: row.primaryFunction,
    intendedUse: row.intendedUse,
    material: row.material,
    components: row.components,
    technicalCharacteristics: row.technicalCharacteristics,
    productCategory: row.productCategory,
    confirmedFacts: parseJson<ProductWebResearchFact[]>(
      row.confirmedFactsJson,
      [],
    ),
    acceptedSourceUrls: parseJson<string[]>(row.acceptedSourceUrlsJson, []),
    caveats: parseJson<string[]>(row.caveatsJson, []),
    originalDescriptionSnapshot: row.originalDescriptionSnapshot,
    confirmedAt: toIso(row.confirmedAt),
    rejectedAt: toIso(row.rejectedAt),
    rejectionReason: row.rejectionReason,
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  });
}

function mapResearchResult(input: {
  cache: typeof productWebResearchCache.$inferSelect;
  cached: boolean;
  message?: string | null;
  enrichedProfile?: ProductEnrichedProfile | null;
}): ProductWebResearchResult {
  const response = parseJson<{
    sources?: ProductWebResearchSource[];
    rawResults?: BraveWebResult[];
  }>(input.cache.responseJson, {});
  const interpretation = productWebResearchInterpretationSchema.parse(
    parseJson(input.cache.interpretationJson, {
      productType: null,
      primaryFunction: null,
      intendedUse: null,
      material: null,
      components: null,
      technicalCharacteristics: null,
      productCategory: null,
      facts: [],
      caveats: [],
    }),
  );
  return productWebResearchResultSchema.parse({
    researchId: input.cache.id,
    productId: input.cache.productId ?? "",
    provider:
      input.cache.provider === "brave_search" ? "brave_search" : "none",
    status: input.cache.status as ProductWebResearchResult["status"],
    cached: input.cached,
    queryText: input.cache.queryText,
    sources: response.sources ?? [],
    interpretation,
    message: input.message ?? null,
    createdAt: toIso(input.cache.createdAt) ?? new Date(0).toISOString(),
    expiresAt: toIso(input.cache.expiresAt),
    enrichedProfile: input.enrichedProfile ?? null,
  });
}

/**
 * Merge confirmed enriched profile fields into classification attributes
 * without overwriting the original invoice description.
 */
export function attributesFromEnrichedProfile(
  profile: ProductEnrichedProfile,
  existing: ProductClassificationAttributes = {},
): ProductClassificationAttributes {
  const notesParts = [
    existing.notes?.trim() || null,
    profile.components
      ? `Enriched components (user-confirmed): ${profile.components}`
      : null,
    profile.productCategory
      ? `Enriched category (user-confirmed): ${profile.productCategory}`
      : null,
    profile.acceptedSourceUrls.length
      ? `Enriched sources: ${profile.acceptedSourceUrls.slice(0, 5).join(" | ")}`
      : null,
  ].filter(Boolean);

  return {
    ...existing,
    productType:
      profile.productType?.trim() || existing.productType || null,
    intendedUse:
      profile.intendedUse?.trim() ||
      profile.primaryFunction?.trim() ||
      existing.intendedUse ||
      null,
    material: profile.material?.trim() || existing.material || null,
    technicalSpecs:
      profile.technicalCharacteristics?.trim() ||
      existing.technicalSpecs ||
      null,
    notes: notesParts.join("\n") || existing.notes || null,
  };
}

export function createProductWebResearchService(options?: {
  database?: Database;
  searchFn?: typeof searchBraveWeb;
  /** When true, process auto runs inline (tests). Default uses queueMicrotask. */
  processInline?: boolean;
  /** Optional hook after auto research finishes (e.g. refresh HTS suggestions). */
  onResearchComplete?: (productId: string) => Promise<void>;
}) {
  const database = options?.database ?? defaultDb;
  const searchFn = options?.searchFn ?? searchBraveWeb;
  const processInline = options?.processInline ?? false;
  const onResearchComplete = options?.onResearchComplete;
  const inFlightAuto = new Set<string>();
  /** Injected searchFn (tests) counts as a configured provider. */
  const providerConfigured = () =>
    Boolean(options?.searchFn) ||
    (isBraveSearchConfigured() && env.productWebResearchEnabled);

  async function loadProduct(productId: string) {
    if (isPostgresProvider()) {
      return loadProductByIdPostgres(productId);
    }
    const rows = await database
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!rows[0]) throw new HttpError(404, "Product not found");
    return rows[0];
  }

  async function getUsageCount() {
    const key = dayKey();
    if (isPostgresProvider()) {
      return getWebResearchUsageCountPostgres(key);
    }
    const rows = await database
      .select()
      .from(productWebResearchUsage)
      .where(eq(productWebResearchUsage.dayKey, key))
      .limit(1);
    return rows[0]?.requestCount ?? 0;
  }

  async function incrementUsage() {
    const key = dayKey();
    if (isPostgresProvider()) {
      return incrementWebResearchUsagePostgres(key);
    }
    const now = new Date();
    const existing = await database
      .select()
      .from(productWebResearchUsage)
      .where(eq(productWebResearchUsage.dayKey, key))
      .limit(1);
    if (existing[0]) {
      await database
        .update(productWebResearchUsage)
        .set({
          requestCount: existing[0].requestCount + 1,
          updatedAt: now,
        })
        .where(eq(productWebResearchUsage.id, existing[0].id));
      return existing[0].requestCount + 1;
    }
    await database.insert(productWebResearchUsage).values({
      id: createId(),
      dayKey: key,
      requestCount: 1,
      updatedAt: now,
    });
    return 1;
  }

  async function availability(): Promise<ProductWebResearchAvailability> {
    const used = await getUsageCount();
    const automaticResearchEnabled = env.productWebResearchAutoEnabled;
    if (!env.productWebResearchEnabled) {
      return productWebResearchAvailabilitySchema.parse({
        available: false,
        provider: "none",
        reason: "Product web research is disabled by configuration.",
        dailyLimit: env.productWebResearchDailyLimit,
        requestsUsedToday: used,
        cacheTtlHours: env.productWebResearchCacheTtlHours,
        automaticResearchEnabled,
      });
    }
    if (!providerConfigured()) {
      return productWebResearchAvailabilitySchema.parse({
        available: false,
        provider: "none",
        reason:
          "Online research is unavailable because BRAVE_SEARCH_API_KEY is not configured. Local HTS matching continues to work.",
        dailyLimit: env.productWebResearchDailyLimit,
        requestsUsedToday: used,
        cacheTtlHours: env.productWebResearchCacheTtlHours,
        automaticResearchEnabled,
      });
    }
    if (used >= env.productWebResearchDailyLimit) {
      return productWebResearchAvailabilitySchema.parse({
        available: false,
        provider: "brave_search",
        reason: `Daily research spending/request limit reached (${env.productWebResearchDailyLimit}).`,
        dailyLimit: env.productWebResearchDailyLimit,
        requestsUsedToday: used,
        cacheTtlHours: env.productWebResearchCacheTtlHours,
        automaticResearchEnabled,
      });
    }
    return productWebResearchAvailabilitySchema.parse({
      available: true,
      provider: "brave_search",
      reason: null,
      dailyLimit: env.productWebResearchDailyLimit,
      requestsUsedToday: used,
      cacheTtlHours: env.productWebResearchCacheTtlHours,
      automaticResearchEnabled,
    });
  }

  function mapAutoRun(
    row: typeof productWebResearchAutoRuns.$inferSelect,
  ): ProductWebResearchAutoRun {
    return productWebResearchAutoRunSchema.parse({
      id: row.id,
      productId: row.productId,
      status: row.status,
      trigger: row.trigger,
      queryFingerprint: row.queryFingerprint,
      researchCacheId: row.researchCacheId,
      enrichedProfileId: row.enrichedProfileId,
      message: row.message,
      startedAt: toIso(row.startedAt),
      completedAt: toIso(row.completedAt),
      createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
      updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    });
  }

  async function getLatestConfirmedProfile(productId: string) {
    if (isPostgresProvider()) {
      const row =
        await getLatestConfirmedEnrichedProfileRowPostgres(productId);
      return row ? mapProfile(enrichedProfileRowToSelect(row)) : null;
    }
    const rows = await database
      .select()
      .from(productEnrichedProfiles)
      .where(
        and(
          eq(productEnrichedProfiles.productId, productId),
          eq(productEnrichedProfiles.status, "confirmed"),
        ),
      )
      .orderBy(desc(productEnrichedProfiles.confirmedAt))
      .limit(1);
    return rows[0] ? mapProfile(rows[0]) : null;
  }

  async function getLatestProvisionalProfile(productId: string) {
    if (isPostgresProvider()) {
      const row = await getLatestDraftEnrichedProfileRowPostgres(productId);
      return row ? mapProfile(enrichedProfileRowToSelect(row)) : null;
    }
    const rows = await database
      .select()
      .from(productEnrichedProfiles)
      .where(
        and(
          eq(productEnrichedProfiles.productId, productId),
          eq(productEnrichedProfiles.status, "draft"),
        ),
      )
      .orderBy(desc(productEnrichedProfiles.updatedAt))
      .limit(1);
    return rows[0] ? mapProfile(rows[0]) : null;
  }

  async function getLatestAutoRun(productId: string) {
    if (isPostgresProvider()) {
      const row = await getLatestAutoRunRowPostgres(productId);
      return row ? mapAutoRun(autoRunRowToSelect(row)) : null;
    }
    const rows = await database
      .select()
      .from(productWebResearchAutoRuns)
      .where(eq(productWebResearchAutoRuns.productId, productId))
      .orderBy(desc(productWebResearchAutoRuns.createdAt))
      .limit(1);
    return rows[0] ? mapAutoRun(rows[0]) : null;
  }

  async function readAutoRunRowById(runId: string) {
    if (isPostgresProvider()) {
      const row = await getAutoRunRowByIdPostgres(runId);
      return row ? autoRunRowToSelect(row) : null;
    }
    const rows = await database
      .select()
      .from(productWebResearchAutoRuns)
      .where(eq(productWebResearchAutoRuns.id, runId))
      .limit(1);
    return rows[0] ?? null;
  }

  async function insertAutoRunRecord(input: {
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
    if (isPostgresProvider()) {
      await insertAutoRunPostgres(input);
      return;
    }
    await database.insert(productWebResearchAutoRuns).values({
      id: input.id,
      productId: input.productId,
      status: input.status,
      trigger: input.trigger,
      queryFingerprint: input.queryFingerprint ?? null,
      researchCacheId: input.researchCacheId ?? null,
      enrichedProfileId: input.enrichedProfileId ?? null,
      message: input.message ?? null,
      startedAt: input.startedAt ?? null,
      completedAt: input.completedAt ?? null,
      createdAt: input.createdAt,
      updatedAt: input.updatedAt,
    });
  }

  async function readFreshCompletedCache(
    fingerprint: string,
    now: Date,
  ): Promise<typeof productWebResearchCache.$inferSelect | null> {
    if (isPostgresProvider()) {
      const row = await getFreshCompletedResearchCachePostgres(
        fingerprint,
        now.getTime(),
      );
      return row ? researchCacheRowToSelect(row) : null;
    }
    const rows = await database
      .select()
      .from(productWebResearchCache)
      .where(
        and(
          eq(productWebResearchCache.queryFingerprint, fingerprint),
          gt(productWebResearchCache.expiresAt, now),
          eq(productWebResearchCache.status, "completed"),
        ),
      )
      .orderBy(desc(productWebResearchCache.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function readEnrichedProfileRowById(profileId: string) {
    if (isPostgresProvider()) {
      const row = await getEnrichedProfileRowByIdPostgres(profileId);
      return row ? enrichedProfileRowToSelect(row) : null;
    }
    const rows = await database
      .select()
      .from(productEnrichedProfiles)
      .where(eq(productEnrichedProfiles.id, profileId))
      .limit(1);
    return rows[0] ?? null;
  }

  async function readActiveAutoRun(
    productId: string,
  ): Promise<typeof productWebResearchAutoRuns.$inferSelect | null> {
    if (isPostgresProvider()) {
      const rows = await listActiveAutoRunsForProductPostgres(productId);
      return rows[0] ? autoRunRowToSelect(rows[0]) : null;
    }
    const rows = await database
      .select()
      .from(productWebResearchAutoRuns)
      .where(
        and(
          eq(productWebResearchAutoRuns.productId, productId),
          inArray(productWebResearchAutoRuns.status, [
            "pending",
            "researching",
          ]),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async function updateAutoRun(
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
    if (isPostgresProvider()) {
      await updateAutoRunPostgres(runId, patch);
      return;
    }
    await database
      .update(productWebResearchAutoRuns)
      .set({
        ...patch,
        updatedAt: new Date(),
      })
      .where(eq(productWebResearchAutoRuns.id, runId));
  }

  async function buildIdentityForProduct(productId: string) {
    const product = await loadProduct(productId);
    const identity: ResearchQueryIdentity = {
      productName: product.productName?.trim() || null,
      description: product.description?.trim() || null,
      sku: product.sku?.trim() || null,
      manufacturer: null,
      brand: null,
      modelNumber: null,
    };
    const queryText = buildProductWebResearchQuery(identity);
    const fingerprint = fingerprintFor(identity, queryText);
    return { product, identity, queryText, fingerprint };
  }

  async function processAutomaticResearch(runId: string) {
    if (inFlightAuto.has(runId)) return;
    inFlightAuto.add(runId);
    try {
      const run = await readAutoRunRowById(runId);
      if (!run) return;
      if (run.status !== "pending" && run.status !== "researching") return;

      const now = new Date();
      await updateAutoRun(runId, {
        status: "researching",
        startedAt: run.startedAt ?? now,
        message: "Automatic product research in progress.",
      });

      const { product, fingerprint } = await buildIdentityForProduct(
        run.productId,
      );
      await updateAutoRun(runId, { queryFingerprint: fingerprint });

      const result = await researchProduct(run.productId, {
        productName: product.productName,
        description: product.description,
        sku: product.sku,
        forceRefresh: false,
      });

      const sources = result.data.sources ?? [];
      const hasExactOrLikely = sources.some(
        (source) =>
          source.matchLevel === "exact_product_match" ||
          source.matchLevel === "likely_same_product",
      );
      const outcome = classifyAutoRunOutcome({
        providerAvailable: result.meta.availability.available,
        researchStatus: result.data.status,
        hasExactOrLikelyMatch: hasExactOrLikely,
        productType: result.data.interpretation.productType,
      });

      await updateAutoRun(runId, {
        status: outcome,
        researchCacheId: result.data.researchId,
        enrichedProfileId: result.data.enrichedProfile?.id ?? null,
        message:
          outcome === "needs_review"
            ? "Research finished but findings need human review before treating them as confirmed."
            : outcome === "not_configured"
              ? result.data.message ||
                "Online research is not configured. Local matching continues."
              : outcome === "failed"
                ? result.data.message || "Automatic research failed."
                : "Automatic research completed. Provisional findings available for HTS matching; not auto-approved.",
        completedAt: new Date(),
      });

      if (onResearchComplete && (outcome === "completed" || outcome === "needs_review")) {
        try {
          await onResearchComplete(run.productId);
        } catch {
          // Recommendation refresh is best-effort; never fail the research run.
        }
      }
    } catch (error) {
      await updateAutoRun(runId, {
        status: "failed",
        message:
          error instanceof Error
            ? error.message
            : "Automatic product research failed.",
        completedAt: new Date(),
      });
    } finally {
      inFlightAuto.delete(runId);
    }
  }

  async function enqueueAutoRun(runId: string) {
    if (processInline) {
      await processAutomaticResearch(runId);
      return;
    }
    queueMicrotask(() => {
      void processAutomaticResearch(runId);
    });
  }

  /**
   * Non-blocking automatic research schedule.
   * Never blocks product save / import; respects cache + budgets.
   */
  async function scheduleAutomaticResearch(
    productId: string,
    trigger: ProductWebResearchTrigger,
    options?: { force?: boolean },
  ) {
    await loadProduct(productId);
    const { product, identity, fingerprint } =
      await buildIdentityForProduct(productId);

    const attributes = isPostgresProvider()
      ? await loadClassificationAttributesPostgres(productId)
      : parseJson<ProductClassificationAttributes>(
          (
            await database
              .select()
              .from(productClassificationAttributes)
              .where(eq(productClassificationAttributes.productId, productId))
              .limit(1)
          )[0]?.attributesJson,
          {},
        );

    const local = localResearchIsInsufficient({
      productName: product.productName,
      description: product.description,
      attributes,
    });

    const confirmed = await getLatestConfirmedProfile(productId);
    const confirmedSnapshotMatches = Boolean(
      confirmed &&
        (confirmed.originalDescriptionSnapshot ?? "").trim() ===
          product.description.trim() &&
        (!product.productName ||
          (confirmed.productType ?? "")
            .toLowerCase()
            .includes(product.productName.trim().toLowerCase()) ||
          confirmed.originalDescriptionSnapshot
            ?.toLowerCase()
            .includes(product.productName.trim().toLowerCase())),
    );

    const active = await readActiveAutoRun(productId);

    const now = new Date();
    const freshCacheEntry = await readFreshCompletedCache(fingerprint, now);

    const decision = shouldScheduleAutomaticResearch({
      automaticEnabled: env.productWebResearchAutoEnabled,
      providerConfigured: providerConfigured(),
      trigger,
      hasConfirmedProfile: Boolean(confirmed),
      confirmedSnapshotMatches,
      hasActiveRun: Boolean(active),
      hasFreshCompletedForFingerprint: Boolean(freshCacheEntry),
      localInsufficient: local.insufficient,
      force: options?.force,
    });

    if (decision.notConfigured) {
      const runId = createId();
      await insertAutoRunRecord({
        id: runId,
        productId,
        status: "not_configured",
        trigger,
        queryFingerprint: fingerprint,
        message: decision.skipReason,
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      return {
        data: mapAutoRun((await readAutoRunRowById(runId))!),
        meta: {
          scheduled: false,
          reasons: local.reasons,
          identityUsed: {
            productName: identity.productName,
            description: identity.description,
            sku: identity.sku,
          },
        },
      };
    }

    if (!decision.schedule) {
      // Reuse cache: if fresh completed exists, surface completed/needs_review auto run.
      if (freshCacheEntry && !active) {
        const cachedResult = mapResearchResult({
          cache: freshCacheEntry,
          cached: true,
        });
        const hasExactOrLikely = cachedResult.sources.some(
          (source) =>
            source.matchLevel === "exact_product_match" ||
            source.matchLevel === "likely_same_product",
        );
        const outcome = classifyAutoRunOutcome({
          providerAvailable: true,
          researchStatus: "completed",
          hasExactOrLikelyMatch: hasExactOrLikely,
          productType: cachedResult.interpretation.productType,
        });
        const runId = createId();
        const provisional = await getLatestProvisionalProfile(productId);
        await insertAutoRunRecord({
          id: runId,
          productId,
          status: outcome,
          trigger,
          queryFingerprint: fingerprint,
          researchCacheId: freshCacheEntry.id,
          enrichedProfileId: provisional?.id ?? null,
          message:
            decision.skipReason ??
            "Used cached research; no duplicate provider call.",
          completedAt: now,
          createdAt: now,
          updatedAt: now,
        });
        return {
          data: mapAutoRun((await readAutoRunRowById(runId))!),
          meta: {
            scheduled: false,
            cached: true,
            reasons: local.reasons,
          },
        };
      }

      const runId = createId();
      await insertAutoRunRecord({
        id: runId,
        productId,
        status: "skipped",
        trigger,
        queryFingerprint: fingerprint,
        message: decision.skipReason,
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      return {
        data: mapAutoRun((await readAutoRunRowById(runId))!),
        meta: {
          scheduled: false,
          reasons: local.reasons,
        },
      };
    }

    const runId = createId();
    await insertAutoRunRecord({
      id: runId,
      productId,
      status: "pending",
      trigger,
      queryFingerprint: fingerprint,
      message: `Queued automatic research (${trigger}).`,
      createdAt: now,
      updatedAt: now,
    });
    await enqueueAutoRun(runId);

    return {
      data: mapAutoRun((await readAutoRunRowById(runId))!),
      meta: {
        scheduled: true,
        reasons: local.reasons,
        identityUsed: {
          productName: identity.productName,
          description: identity.description,
          sku: identity.sku,
        },
      },
    };
  }

  /** Fire-and-forget helper for create/import paths. */
  function scheduleAutomaticResearchBackground(
    productId: string,
    trigger: ProductWebResearchTrigger,
  ) {
    queueMicrotask(() => {
      void scheduleAutomaticResearch(productId, trigger).catch(() => {
        // Never surface background scheduling failures to product writes.
      });
    });
  }

  async function researchProduct(
    productId: string,
    rawInput: RequestProductWebResearchInput = {},
  ) {
    const input = parseOrThrow(
      requestProductWebResearchSchema.safeParse(rawInput ?? {}),
    );
    const product = await loadProduct(productId);
    const status = await availability();

    const identity: ResearchQueryIdentity = {
      productName:
        input.productName?.trim() || product.productName?.trim() || null,
      description:
        input.description?.trim() || product.description?.trim() || null,
      sku: input.sku?.trim() || product.sku?.trim() || null,
      manufacturer: input.manufacturer?.trim() || null,
      brand: input.brand?.trim() || null,
      modelNumber: input.modelNumber?.trim() || null,
    };

    if (!identity.productName && !identity.description) {
      throw new HttpError(
        400,
        "Product name or description is required for online research",
      );
    }

    const queryText = buildProductWebResearchQuery(identity);
    const fingerprint = fingerprintFor(identity, queryText);
    const now = new Date();

    if (!input.forceRefresh) {
      const cached = await readFreshCompletedCache(fingerprint, now);
      if (cached) {
        const profile = await getLatestConfirmedProfile(productId);
        return {
          data: mapResearchResult({
            cache: cached,
            cached: true,
            message: "Returned cached research result.",
            enrichedProfile: profile,
          }),
          meta: { availability: status },
        };
      }
    }

    if (!status.available) {
      const unavailableId = createId();
      const expiresAt = new Date(
        now.getTime() + env.productWebResearchCacheTtlHours * 3600_000,
      );
      const emptyInterpretation: ProductWebResearchInterpretation = {
        productType: null,
        primaryFunction: null,
        intendedUse: null,
        material: null,
        components: null,
        technicalCharacteristics: null,
        productCategory: null,
        facts: [],
        caveats: [
          status.reason ??
            "Online research is unavailable. Continue with local HTS matching.",
        ],
      };
      const unavailableCache = {
        id: unavailableId,
        productId,
        queryFingerprint: fingerprint,
        provider: "none",
        queryText,
        requestJson: JSON.stringify({ identity }),
        responseJson: JSON.stringify({ sources: [], rawResults: [] }),
        interpretationJson: JSON.stringify(emptyInterpretation),
        status: "unavailable" as const,
        createdAt: now,
        expiresAt,
      };
      if (isPostgresProvider()) {
        await insertResearchCachePostgres(unavailableCache);
      } else {
        await database.insert(productWebResearchCache).values(unavailableCache);
      }
      return {
        data: mapResearchResult({
          cache: {
            id: unavailableId,
            productId,
            queryFingerprint: fingerprint,
            provider: "none",
            queryText,
            requestJson: JSON.stringify({ identity }),
            responseJson: JSON.stringify({ sources: [], rawResults: [] }),
            interpretationJson: JSON.stringify(emptyInterpretation),
            status: "unavailable",
            createdAt: now,
            expiresAt,
          },
          cached: false,
          message: status.reason,
        }),
        meta: { availability: status },
      };
    }

    await incrementUsage();

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      env.productWebResearchTimeoutMs,
    );

    let rawResults: BraveWebResult[] = [];
    let failureMessage: string | null = null;
    try {
      rawResults = await searchFn({
        query: queryText,
        count: env.productWebResearchMaxResults,
        signal: controller.signal,
      });
    } catch (error) {
      failureMessage =
        error instanceof Error ? error.message : "Web search provider failed";
    } finally {
      clearTimeout(timer);
    }

    const { sources, interpretation } = interpretProductWebResearch({
      identity,
      results: rawResults,
    });

    const researchId = createId();
    const expiresAt = new Date(
      now.getTime() + env.productWebResearchCacheTtlHours * 3600_000,
    );
    const statusValue = failureMessage ? "failed" : "completed";

    const requestJson = JSON.stringify({
      identity,
      outboundFields: [
        "productName",
        "description",
        "sku",
        "manufacturer",
        "brand",
        "modelNumber",
      ],
    });
    const completedCache = {
      id: researchId,
      productId,
      queryFingerprint: fingerprint,
      provider: "brave_search",
      queryText,
      requestJson,
      responseJson: JSON.stringify({ sources, rawResults }),
      interpretationJson: JSON.stringify(interpretation),
      status: statusValue,
      createdAt: now,
      expiresAt,
    };
    if (isPostgresProvider()) {
      await insertResearchCachePostgres(completedCache);
    } else {
      await database.insert(productWebResearchCache).values(completedCache);
    }

    // Draft enriched profile for UI review — not confirmed.
    const draftId = createId();
    const draftProfileInput = {
      id: draftId,
      productId,
      researchCacheId: researchId,
      status: "draft" as const,
      productType: interpretation.productType,
      primaryFunction: interpretation.primaryFunction,
      intendedUse: interpretation.intendedUse,
      material: interpretation.material,
      components: interpretation.components,
      technicalCharacteristics: interpretation.technicalCharacteristics,
      productCategory: interpretation.productCategory,
      confirmedFactsJson: JSON.stringify(interpretation.facts),
      acceptedSourceUrlsJson: JSON.stringify(
        sources
          .filter(
            (source) =>
              source.matchLevel === "exact_product_match" ||
              source.matchLevel === "likely_same_product",
          )
          .map((source) => source.url)
          .slice(0, 10),
      ),
      caveatsJson: JSON.stringify(interpretation.caveats),
      originalDescriptionSnapshot: product.description,
      createdAt: now,
      updatedAt: now,
    };
    if (isPostgresProvider()) {
      await insertEnrichedProfilePostgres(draftProfileInput);
    } else {
      await database.insert(productEnrichedProfiles).values(draftProfileInput);
    }

    const draft = await readEnrichedProfileRowById(draftId);

    return {
      data: mapResearchResult({
        cache: {
          id: researchId,
          productId,
          queryFingerprint: fingerprint,
          provider: "brave_search",
          queryText,
          requestJson: "{}",
          responseJson: JSON.stringify({ sources, rawResults }),
          interpretationJson: JSON.stringify(interpretation),
          status: statusValue,
          createdAt: now,
          expiresAt,
        },
        cached: false,
        message: failureMessage
          ? `Search provider error: ${failureMessage}`
          : "Review sources and confirm characteristics before re-running HTS matching.",
        enrichedProfile: draft ? mapProfile(draft) : null,
      }),
      meta: {
        availability: await availability(),
      },
    };
  }

  async function confirmResearch(
    productId: string,
    rawInput: ConfirmProductWebResearchInput,
  ) {
    const input = parseOrThrow(
      confirmProductWebResearchSchema.safeParse(rawInput),
    );
    await loadProduct(productId);

    let cacheInterpretationJson: string;
    if (isPostgresProvider()) {
      const cacheRow = await assertResearchCacheOwnedByProductPostgres(
        input.researchId,
        productId,
      );
      cacheInterpretationJson = cacheRow.interpretation_json;
    } else {
      const cacheRows = await database
        .select()
        .from(productWebResearchCache)
        .where(eq(productWebResearchCache.id, input.researchId))
        .limit(1);
      if (!cacheRows[0] || cacheRows[0].productId !== productId) {
        throw new HttpError(404, "Research result not found for this product");
      }
      cacheInterpretationJson = cacheRows[0].interpretationJson;
    }

    const interpretation = productWebResearchInterpretationSchema.parse(
      parseJson(cacheInterpretationJson, {
        productType: null,
        primaryFunction: null,
        intendedUse: null,
        material: null,
        components: null,
        technicalCharacteristics: null,
        productCategory: null,
        facts: [],
        caveats: [],
      }),
    );

    const confirmedFacts: ProductWebResearchFact[] =
      input.confirmedFacts.length > 0
        ? input.confirmedFacts.map((fact) => {
            const prior = interpretation.facts.find((item) => item.key === fact.key);
            return {
              key: fact.key,
              label: prior?.label ?? fact.key,
              value: fact.value,
              confidence: fact.confidence ?? prior?.confidence ?? "observed_in_source",
              sourceUrls: prior?.sourceUrls ?? input.acceptedSourceUrls,
              notes: prior?.notes ?? null,
            };
          })
        : interpretation.facts.filter(
            (fact) => fact.confidence !== "uncertain",
          );

    const factValue = (key: string) =>
      confirmedFacts.find((fact) => fact.key === key)?.value?.trim() || null;

    const now = new Date();
    const profileId = createId();
    const confirmedProfileInput = {
      id: profileId,
      productId,
      researchCacheId: input.researchId,
      status: "confirmed" as const,
      productType: factValue("productType") || interpretation.productType,
      primaryFunction:
        factValue("primaryFunction") || interpretation.primaryFunction,
      intendedUse: factValue("intendedUse") || interpretation.intendedUse,
      material: factValue("material") || interpretation.material,
      components: factValue("components") || interpretation.components,
      technicalCharacteristics:
        factValue("technicalCharacteristics") ||
        interpretation.technicalCharacteristics,
      productCategory:
        factValue("productCategory") || interpretation.productCategory,
      confirmedFactsJson: JSON.stringify(confirmedFacts),
      acceptedSourceUrlsJson: JSON.stringify(input.acceptedSourceUrls),
      caveatsJson: JSON.stringify(interpretation.caveats),
      originalDescriptionSnapshot: (await loadProduct(productId)).description,
      confirmedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    if (isPostgresProvider()) {
      await insertEnrichedProfilePostgres(confirmedProfileInput);
    } else {
      await database.insert(productEnrichedProfiles).values(
        confirmedProfileInput,
      );
    }

    const profile = mapProfile((await readEnrichedProfileRowById(profileId))!);

    if (input.applyToClassificationProfile) {
      const existing = isPostgresProvider()
        ? await loadClassificationAttributesPostgres(productId)
        : parseJson<ProductClassificationAttributes>(
            (
              await database
                .select()
                .from(productClassificationAttributes)
                .where(
                  eq(productClassificationAttributes.productId, productId),
                )
                .limit(1)
            )[0]?.attributesJson,
            {},
          );
      const merged = attributesFromEnrichedProfile(profile, existing);
      if (isPostgresProvider()) {
        await saveClassificationAttributesPostgres(productId, merged);
      } else {
        const existingAttr = await database
          .select()
          .from(productClassificationAttributes)
          .where(eq(productClassificationAttributes.productId, productId))
          .limit(1);
        if (existingAttr[0]) {
          await database
            .update(productClassificationAttributes)
            .set({
              attributesJson: JSON.stringify(merged),
              updatedAt: now,
            })
            .where(
              eq(productClassificationAttributes.productId, productId),
            );
        } else {
          await database.insert(productClassificationAttributes).values({
            productId,
            attributesJson: JSON.stringify(merged),
            updatedAt: now,
          });
        }
      }
    }

    return {
      data: {
        profile,
        appliedToClassificationProfile: Boolean(
          input.applyToClassificationProfile,
        ),
        // Caller (routes) may rerun recommendations — never auto-approve HTS.
        shouldRerunRecommendations: Boolean(input.rerunRecommendations),
        limit: input.limit,
      },
    };
  }

  async function rejectResearch(
    productId: string,
    rawInput: RejectProductWebResearchInput,
  ) {
    const input = parseOrThrow(
      rejectProductWebResearchSchema.safeParse(rawInput),
    );
    await loadProduct(productId);
    if (isPostgresProvider()) {
      await assertResearchCacheOwnedByProductPostgres(
        input.researchId,
        productId,
      );
    } else {
      const cacheRows = await database
        .select()
        .from(productWebResearchCache)
        .where(eq(productWebResearchCache.id, input.researchId))
        .limit(1);
      if (!cacheRows[0] || cacheRows[0].productId !== productId) {
        throw new HttpError(404, "Research result not found for this product");
      }
    }

    const now = new Date();
    const profileId = createId();
    const rejectedProfileInput = {
      id: profileId,
      productId,
      researchCacheId: input.researchId,
      status: "rejected" as const,
      confirmedFactsJson: "[]",
      acceptedSourceUrlsJson: "[]",
      caveatsJson: JSON.stringify([
        "User rejected web research findings for this product.",
      ]),
      originalDescriptionSnapshot: (await loadProduct(productId)).description,
      rejectedAt: now,
      rejectionReason: input.reason ?? null,
      createdAt: now,
      updatedAt: now,
    };
    if (isPostgresProvider()) {
      await insertEnrichedProfilePostgres(rejectedProfileInput);
    } else {
      await database.insert(productEnrichedProfiles).values(rejectedProfileInput);
    }

    return {
      data: mapProfile((await readEnrichedProfileRowById(profileId))!),
    };
  }

  return {
    availability,
    researchProduct,
    confirmResearch,
    rejectResearch,
    getLatestConfirmedProfile,
    getLatestProvisionalProfile,
    getLatestAutoRun,
    scheduleAutomaticResearch,
    scheduleAutomaticResearchBackground,
    processAutomaticResearch,
    attributesFromEnrichedProfile,
    attributesFromProvisionalProfile,
  };
}

export const productWebResearchService = createProductWebResearchService();
