import { desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { getAppPostgresPool, isPostgresProvider } from "../../database/postgres/pool";
import { htsClassificationReviews, products } from "../../database/schema";
import { listProductsForShipmentPostgres } from "./hts-recommendation.postgres";
import { createHtsRecommendationService } from "./hts-recommendation.service";
import { createHtsAutoApprovalService } from "./hts-auto-approval.service";
import {
  appendAutoApprovalHistory,
  getAutoApprovalForProduct,
  listAutoApprovalsForShipment,
  upsertAutoApproval,
  type StoredAutoApproval,
} from "./hts-auto-approval.store";
import {
  findActiveJobForProduct,
  getClassificationJob,
  insertClassificationJob,
  listClassificationJobsByStatuses,
  listClassificationJobsForShipment,
  updateClassificationJob,
} from "./hts-classification-jobs.store";

const PENDING_EVIDENCE = "classification_pending";
const CHECKING_EVIDENCE = "classification_checking";
const FAILED_EVIDENCE = "recommendation_generation_failed";
/** Keep at 1 on Free tier — parallel recommends double peak HTS index RAM. */
const CONCURRENCY = 1;

type ClassifiableProduct = {
  id: string;
  shipmentId: string;
  htsCode: string | null;
  documentHtsCode?: string | null;
  sourceTariffCode?: string | null;
};

type QueuedJob = {
  jobId: string;
  productId: string;
  database: Database;
};

const memoryQueue: QueuedJob[] = [];
const queuedOrRunning = new Set<string>();
let activeWorkers = 0;

function originalHts(product: ClassifiableProduct): string | null {
  return (
    product.documentHtsCode?.trim() ||
    product.sourceTariffCode?.trim() ||
    product.htsCode?.trim() ||
    null
  );
}

function isProcessing(row: StoredAutoApproval | null): boolean {
  if (!row) return true;
  return (
    row.validationStatus === "pending_hts_validation" ||
    row.validationStatus === "checking_hts" ||
    row.validationStatus === "hts_check_failed" ||
    row.evidence.includes(PENDING_EVIDENCE) ||
    row.evidence.includes(FAILED_EVIDENCE)
  );
}

function isProtected(row: StoredAutoApproval | null): boolean {
  if (!row) return false;
  return (
    row.overridden ||
    row.manualApprovalPreserved ||
    row.validationStatus === "manual_preserved"
  );
}

async function hasManualApproval(
  productId: string,
  database: Database,
): Promise<boolean> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{ review_status: string }>(
      `SELECT review_status
       FROM hts_classification_reviews
       WHERE product_id = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [productId],
    );
    return result.rows[0]?.review_status === "confirmed";
  }
  const rows = await database
    .select()
    .from(htsClassificationReviews)
    .where(eq(htsClassificationReviews.productId, productId))
    .orderBy(desc(htsClassificationReviews.createdAt))
    .limit(1);
  return rows[0]?.reviewStatus === "confirmed";
}

async function loadProductsByIds(
  productIds: string[],
  database: Database,
): Promise<ClassifiableProduct[]> {
  if (productIds.length === 0) return [];
  if (isPostgresProvider()) {
    const rows: ClassifiableProduct[] = [];
    for (const id of productIds) {
      const { loadProductWithShipmentPostgres } = await import(
        "./hts-recommendation.postgres"
      );
      try {
        const loaded = await loadProductWithShipmentPostgres(id);
        rows.push(loaded.product);
      } catch {
        // A missing product must not stop status persistence for the rest.
      }
    }
    return rows;
  }
  return database
    .select()
    .from(products)
    .where(inArray(products.id, productIds));
}

async function loadShipmentProducts(
  shipmentId: string,
  database: Database,
): Promise<ClassifiableProduct[]> {
  if (isPostgresProvider()) {
    return listProductsForShipmentPostgres(shipmentId);
  }
  return database
    .select()
    .from(products)
    .where(eq(products.shipmentId, shipmentId));
}

async function writeStatus(
  product: ClassifiableProduct,
  input: {
    status: StoredAutoApproval["validationStatus"];
    explanation: string;
    evidence: string[];
    existing?: StoredAutoApproval | null;
    force?: boolean;
  },
  database: Database,
) {
  const existing =
    input.existing === undefined
      ? await getAutoApprovalForProduct(product.id, database)
      : input.existing;
  if (isProtected(existing)) return existing;
  if (
    existing &&
    !input.force &&
    (existing.validationStatus === "auto_approved" ||
      existing.validationStatus === "manual_preserved")
  ) {
    return existing;
  }
  if (await hasManualApproval(product.id, database)) {
    return existing;
  }
  const now = new Date();
  return upsertAutoApproval(
    {
      id: existing?.id ?? createId(),
      productId: product.id,
      shipmentId: product.shipmentId,
      originalHtsCode: originalHts(product),
      recommendedHtsCode: input.force ? null : (existing?.recommendedHtsCode ?? null),
      alternativeHtsCode: input.force ? null : (existing?.alternativeHtsCode ?? null),
      validationStatus: input.status,
      approvalMethod: input.force ? null : (existing?.approvalMethod ?? null),
      approvedAt: null,
      confidence: input.force ? null : (existing?.confidence ?? null),
      ranking: input.force ? null : (existing?.ranking ?? null),
      editionId: existing?.editionId ?? null,
      editionLabel: existing?.editionLabel ?? null,
      explanation: input.explanation,
      evidence: input.evidence,
      recommendationRunId: input.force
        ? null
        : (existing?.recommendationRunId ?? null),
      ruleVersion: input.force ? null : (existing?.ruleVersion ?? null),
      manualApprovalPreserved: false,
      overridden: false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    },
    database,
  );
}

async function markPending(
  product: ClassifiableProduct,
  database: Database,
  force = false,
) {
  const existing = await getAutoApprovalForProduct(product.id, database);
  if (isProtected(existing)) return;
  if (await hasManualApproval(product.id, database)) return;
  if (
    existing &&
    !force &&
    !isProcessing(existing) &&
    existing.validationStatus !== "hts_check_failed"
  ) {
    return;
  }
  if (force && existing) {
    await appendAutoApprovalHistory(
      {
        productId: product.id,
        shipmentId: product.shipmentId,
        eventType: "classification_invalidated",
        previousStatus: existing.validationStatus,
        newStatus: "pending_hts_validation",
        snapshot: {
          originalHtsCode: existing.originalHtsCode,
          recommendedHtsCode: existing.recommendedHtsCode,
          explanation: existing.explanation,
          approvalMethod: existing.approvalMethod,
        },
      },
      database,
    );
  }
  await writeStatus(
    product,
    {
      existing,
      force,
      status: "pending_hts_validation",
      explanation:
        "Pending HTS Validation. Classification has not finished, and the imported code is not treated as verified.",
      evidence: [PENDING_EVIDENCE],
    },
    database,
  );
}

export async function persistPendingClassification(
  productIds: string[],
  database: Database = defaultDb,
) {
  const rows = await loadProductsByIds(productIds, database);
  for (const product of rows) {
    try {
      await markPending(product, database, false);
    } catch {
      // One product must not stop status persistence for the rest.
    }
  }
}

export async function ensurePendingStatusesForShipment(
  shipmentId: string,
  database: Database = defaultDb,
) {
  const rows = await loadShipmentProducts(shipmentId, database);
  const existing = await listAutoApprovalsForShipment(shipmentId, database);
  const known = new Set(existing.map((row) => row.productId));
  const missing = rows.filter((row) => !known.has(row.id)).map((row) => row.id);
  await persistPendingClassification(missing, database);
}

function pump() {
  while (activeWorkers < CONCURRENCY && memoryQueue.length > 0) {
    const next = memoryQueue.shift();
    if (!next) return;
    activeWorkers += 1;
    void runQueuedJob(next).finally(() => {
      activeWorkers -= 1;
      queuedOrRunning.delete(next.productId);
      pump();
    });
  }
}

const MAX_TRANSIENT_ATTEMPTS = 3;
const pendingRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function isTransientClassificationError(message: string) {
  const text = message.toLowerCase();
  if (
    text.includes("unique constraint") ||
    text.includes("foreign key") ||
    text.includes("constraint failed") ||
    text.includes("not null") ||
    text.includes("product not found")
  ) {
    return false;
  }
  return (
    text.includes("timeout") ||
    text.includes("timed out") ||
    text.includes("econnrefused") ||
    text.includes("econnreset") ||
    text.includes("econnaborted") ||
    text.includes("etimedout") ||
    text.includes("socket hang up") ||
    text.includes("network") ||
    text.includes("temporarily unavailable") ||
    text.includes("service unavailable") ||
    text.includes("too many requests") ||
    /\b503\b/.test(text) ||
    /\b502\b/.test(text) ||
    /\b429\b/.test(text)
  );
}

function backoffMs(attempt: number) {
  return Math.min(8_000, 250 * 2 ** Math.max(0, attempt - 1));
}

function clearRetryTimer(productId: string) {
  const timer = pendingRetryTimers.get(productId);
  if (timer) {
    clearTimeout(timer);
    pendingRetryTimers.delete(productId);
  }
}

async function runQueuedJob(item: QueuedJob) {
  const job = await getClassificationJob(item.jobId, item.database);
  if (!job || job.status === "completed") return;
  const attempt = job.attempts + 1;
  await updateClassificationJob(
    job.id,
    { status: "checking", attempts: attempt },
    item.database,
  );
  const [product] = await loadProductsByIds([item.productId], item.database);
  if (!product) {
    await updateClassificationJob(
      job.id,
      { status: "failed", lastError: "Product not found." },
      item.database,
    );
    return;
  }
  try {
    await writeStatus(
      product,
      {
        force: job.forceReclassify,
        status: "checking_hts",
        explanation: "Checking HTS. Recommendation and validation are in progress.",
        evidence: [CHECKING_EVIDENCE],
      },
      item.database,
    );
    await classifyOne(product, item.database, job.forceReclassify);
    const after = await getAutoApprovalForProduct(product.id, item.database);
    if (
      after &&
      (after.validationStatus === "checking_hts" ||
        after.validationStatus === "pending_hts_validation")
    ) {
      await createHtsAutoApprovalService({ database: item.database }).evaluateProduct(
        product.id,
        { requireCompletedRecommendation: true },
      );
    }
    const settled = await getAutoApprovalForProduct(product.id, item.database);
    if (
      settled &&
      (settled.validationStatus === "checking_hts" ||
        settled.validationStatus === "pending_hts_validation")
    ) {
      await writeStatus(
        product,
        {
          force: true,
          status: "hts_check_failed",
          explanation:
            "HTS Check Failed. Classification finished without a stored validation result.",
          evidence: [
            "UNKNOWN_VALIDATION_ERROR",
            FAILED_EVIDENCE,
            "Classification finished without a stored result.",
          ],
        },
        item.database,
      );
    }
    clearRetryTimer(product.id);
    await updateClassificationJob(
      job.id,
      { status: "completed", lastError: null, forceReclassify: false },
      item.database,
    );
    void import("./returned-goods.service")
      .then(({ scheduleReturnedGoodsClassification }) =>
        scheduleReturnedGoodsClassification(product.id, item.database),
      )
      .catch(() => undefined);
  } catch (error) {
    const message =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Recommendation generation failed.";
    const transient =
      isTransientClassificationError(message) && attempt < MAX_TRANSIENT_ATTEMPTS;
    if (transient) {
      await updateClassificationJob(
        job.id,
        {
          status: "pending",
          lastError: message,
          forceReclassify: job.forceReclassify,
        },
        item.database,
      );
      try {
        await writeStatus(
          product,
          {
            force: true,
            status: "pending_hts_validation",
            explanation:
              "Pending HTS Validation. A transient matching failure will be retried automatically.",
            evidence: [
              message.toLowerCase().includes("timeout")
                ? "MATCHING_TIMEOUT"
                : "DATABASE_CONNECTION_ERROR",
              PENDING_EVIDENCE,
              message.slice(0, 500),
            ],
          },
          item.database,
        );
      } catch {
        // Status persistence failure must not stop the retry schedule.
      }
      const delay = backoffMs(attempt);
      clearRetryTimer(product.id);
      const timer = setTimeout(() => {
        pendingRetryTimers.delete(product.id);
        if (queuedOrRunning.has(product.id)) return;
        queuedOrRunning.add(product.id);
        memoryQueue.push({
          jobId: job.id,
          productId: product.id,
          database: item.database,
        });
        pump();
      }, delay);
      pendingRetryTimers.set(product.id, timer);
      return;
    }
    try {
      await writeStatus(
        product,
        {
          force: true,
          status: "hts_check_failed",
          explanation: `HTS Check Failed. Recommendation generation failed: ${message}`,
          evidence: ["RECOMMENDATION_FAILED", FAILED_EVIDENCE, message],
        },
        item.database,
      );
    } catch {
      // Status persistence failure must not stop the queue.
    }
    clearRetryTimer(product.id);
    await updateClassificationJob(
      job.id,
      { status: "failed", lastError: message.slice(0, 1000) },
      item.database,
    );
  }
}

async function classifyOne(
  product: ClassifiableProduct,
  database: Database,
  force: boolean,
) {
  const existing = await getAutoApprovalForProduct(product.id, database);
  if (isProtected(existing)) return;
  if (await hasManualApproval(product.id, database)) return;
  if (
    existing &&
    !force &&
    existing.validationStatus === "auto_approved"
  ) {
    return;
  }

  try {
    await createHtsRecommendationService({ database }).recommendForProduct(
      product.id,
      { limit: 8 },
    );
  } catch (error) {
    const message =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Recommendation generation failed.";
    await writeStatus(
      product,
      {
        force: true,
        status: "hts_check_failed",
        explanation: `HTS Check Failed. Recommendation generation failed: ${message}`,
        evidence: [FAILED_EVIDENCE, message],
      },
      database,
    );
  }
}

async function enqueueOne(
  product: ClassifiableProduct,
  database: Database,
  force: boolean,
) {
  if (queuedOrRunning.has(product.id) && !force) return;
  const active = await findActiveJobForProduct(product.id, database);
  if (active && !force) {
    if (!queuedOrRunning.has(product.id)) {
      queuedOrRunning.add(product.id);
      memoryQueue.push({ jobId: active.id, productId: product.id, database });
    }
    return;
  }
  if (active && force) {
    await updateClassificationJob(
      active.id,
      { status: "pending", forceReclassify: true },
      database,
    );
    if (!queuedOrRunning.has(product.id)) {
      queuedOrRunning.add(product.id);
      memoryQueue.push({ jobId: active.id, productId: product.id, database });
    }
    return;
  }
  const job = await insertClassificationJob(
    {
      productId: product.id,
      shipmentId: product.shipmentId,
      forceReclassify: force,
    },
    database,
  );
  queuedOrRunning.add(product.id);
  memoryQueue.push({ jobId: job.id, productId: product.id, database });
}

export async function enqueueProductClassification(
  productIds: string[],
  database: Database = defaultDb,
  options?: { force?: boolean },
) {
  const rows = await loadProductsByIds(productIds, database);
  for (const product of rows) {
    try {
      if (options?.force) {
        await markPending(product, database, true);
      }
      const existing = await getAutoApprovalForProduct(product.id, database);
      if (isProtected(existing)) continue;
      if (await hasManualApproval(product.id, database)) continue;
      if (
        existing &&
        !options?.force &&
        existing.validationStatus === "auto_approved"
      ) {
        continue;
      }
      await enqueueOne(product, database, Boolean(options?.force));
    } catch {
      // One product failure must not stop the rest.
    }
  }
  pump();
}

export async function classifyImportedProducts(
  productIds: string[],
  database: Database = defaultDb,
) {
  await persistPendingClassification(productIds, database);
  await enqueueProductClassification(productIds, database);
  await waitForProductsClassification(productIds, database);
}

export async function waitForProductsClassification(
  productIds: string[],
  database: Database = defaultDb,
  timeoutMs = 60_000,
) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const pendingJobs = (
      await listClassificationJobsByStatuses(["pending", "checking"], database)
    ).filter((job) => productIds.includes(job.productId));
    const rows = await Promise.all(
      productIds.map((id) => getAutoApprovalForProduct(id, database)),
    );
    const stillProcessing = rows.some(
      (row) =>
        row &&
        (row.validationStatus === "pending_hts_validation" ||
          row.validationStatus === "checking_hts"),
    );
    if (pendingJobs.length === 0 && !stillProcessing) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export async function classifyShipmentProducts(
  shipmentId: string,
  database: Database = defaultDb,
) {
  await ensurePendingStatusesForShipment(shipmentId, database);
  const approvals = await listAutoApprovalsForShipment(shipmentId, database);
  const unfinished = approvals
    .filter(
      (row) =>
        row.validationStatus === "pending_hts_validation" ||
        row.validationStatus === "checking_hts",
    )
    .map((row) => row.productId);
  if (unfinished.length > 0) {
    await enqueueProductClassification(unfinished, database);
  }
  await resumeShipmentClassificationJobs(shipmentId, database);
  // Stale-rule refresh is background-only and must never block product list /
  // prepare responses. Authorized bulk reconciliation remains the primary path.
  void import("./hts-auto-approval-reconciliation")
    .then(({ reevaluateStaleApprovalsForShipment }) =>
      reevaluateStaleApprovalsForShipment(shipmentId, database),
    )
    .catch(() => undefined);
}

export async function resumeShipmentClassificationJobs(
  shipmentId: string,
  database: Database = defaultDb,
) {
  const jobs = await listClassificationJobsForShipment(shipmentId, database);
  for (const job of jobs) {
    if (job.status !== "pending" && job.status !== "checking") continue;
    if (queuedOrRunning.has(job.productId)) continue;
    if (job.status === "checking") {
      await updateClassificationJob(job.id, { status: "pending" }, database);
    }
    queuedOrRunning.add(job.productId);
    memoryQueue.push({ jobId: job.id, productId: job.productId, database });
  }
  pump();
}

export async function resumeInterruptedClassificationJobs(
  database: Database = defaultDb,
) {
  const jobs = await listClassificationJobsByStatuses(
    ["pending", "checking"],
    database,
  );
  for (const job of jobs) {
    if (queuedOrRunning.has(job.productId)) continue;
    if (job.status === "checking") {
      await updateClassificationJob(job.id, { status: "pending" }, database);
    }
    queuedOrRunning.add(job.productId);
    memoryQueue.push({ jobId: job.id, productId: job.productId, database });
  }
  pump();
  return { resumed: jobs.length };
}

export async function retryFailedClassificationJobs(
  productIds: string[],
  database: Database = defaultDb,
) {
  await enqueueProductClassification(productIds, database, { force: true });
}

export function scheduleImportedProductClassification(
  productIds: string[],
  database: Database = defaultDb,
) {
  if (productIds.length === 0) return;
  setImmediate(() => {
    void enqueueProductClassification(productIds, database).catch(() => undefined);
  });
}

export async function prepareImportedProductClassification(
  productIds: string[],
  database: Database = defaultDb,
) {
  try {
    await persistPendingClassification(productIds, database);
    await enqueueProductClassification(productIds, database);
  } catch {
    // Approval must still succeed if status persistence fails.
  }
}

export async function scheduleProductClassificationAfterSave(
  productId: string,
  database: Database = defaultDb,
  options?: { force?: boolean },
) {
  try {
    if (options?.force) {
      await enqueueProductClassification([productId], database, { force: true });
    } else {
      await persistPendingClassification([productId], database);
      await enqueueProductClassification([productId], database);
    }
  } catch {
    // Product save must succeed even if classification cannot start.
  }
}

function normalizedField(value: unknown) {
  if (value == null) return "";
  return String(value).trim();
}

export function classificationFieldsChanged(
  input: {
    productName?: unknown;
    description?: unknown;
    htsCode?: unknown;
    notes?: unknown;
    documentHtsCode?: unknown;
  },
  previous?: {
    productName?: string | null;
    description?: string | null;
    htsCode?: string | null;
    notes?: string | null;
    documentHtsCode?: string | null;
  },
) {
  if (!previous) {
    return (
      input.productName !== undefined ||
      input.description !== undefined ||
      input.htsCode !== undefined ||
      input.notes !== undefined ||
      input.documentHtsCode !== undefined
    );
  }
  const changed = (next: unknown, current: unknown) =>
    next !== undefined && normalizedField(next) !== normalizedField(current);
  return (
    changed(input.productName, previous.productName) ||
    changed(input.description, previous.description) ||
    changed(input.htsCode, previous.htsCode) ||
    changed(input.notes, previous.notes) ||
    changed(input.documentHtsCode, previous.documentHtsCode)
  );
}

type BackfillCandidate = {
  productId: string;
  shipmentId: string;
  originalHts: string | null;
  validationStatus: string | null;
};

async function listBackfillCandidates(
  database: Database,
): Promise<BackfillCandidate[]> {
  const productRows = isPostgresProvider()
    ? (
        await getAppPostgresPool().query<{
          id: string;
          shipment_id: string;
          hts_code: string | null;
          document_hts_code: string | null;
          source_tariff_code: string | null;
        }>(
          `SELECT id, shipment_id, hts_code, document_hts_code, source_tariff_code FROM products`,
        )
      ).rows.map((row) => ({
        id: row.id,
        shipmentId: row.shipment_id,
        htsCode: row.hts_code,
        documentHtsCode: row.document_hts_code,
        sourceTariffCode: row.source_tariff_code,
      }))
    : await database.select().from(products);

  const candidates: BackfillCandidate[] = [];
  for (const product of productRows) {
    const original = originalHts(product);
    if (!original) continue;
    if (await hasManualApproval(product.id, database)) continue;
    const approval = await getAutoApprovalForProduct(product.id, database);
    if (approval?.manualApprovalPreserved || approval?.overridden) continue;
    if (approval?.validationStatus === "manual_preserved") continue;
    if (approval?.validationStatus === "auto_approved") continue;
    const incomplete =
      !approval ||
      approval.validationStatus === "pending_hts_validation" ||
      approval.validationStatus === "checking_hts" ||
      approval.validationStatus === "hts_check_failed" ||
      approval.evidence.includes(PENDING_EVIDENCE) ||
      approval.evidence.includes(FAILED_EVIDENCE) ||
      (approval.validationStatus === "validation_error" &&
        approval.evidence.includes("invalid_or_not_found")) ||
      (approval.validationStatus === "needs_review" &&
        !approval.recommendationRunId);
    if (!incomplete) continue;
    candidates.push({
      productId: product.id,
      shipmentId: product.shipmentId,
      originalHts: original,
      validationStatus: approval?.validationStatus ?? null,
    });
  }
  return candidates;
}

export async function previewHtsClassificationBackfill(
  database: Database = defaultDb,
) {
  const candidates = await listBackfillCandidates(database);
  return {
    productCount: candidates.length,
    productIds: candidates.map((row) => row.productId),
  };
}

export async function runHtsClassificationBackfill(
  database: Database = defaultDb,
) {
  const preview = await previewHtsClassificationBackfill(database);
  await persistPendingClassification(preview.productIds, database);
  await enqueueProductClassification(preview.productIds, database);
  return preview;
}
