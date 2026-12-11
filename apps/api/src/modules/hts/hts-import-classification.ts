import { eq, inArray } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { products } from "../../database/schema";
import { listProductsForShipmentPostgres } from "./hts-recommendation.postgres";
import { createHtsRecommendationService } from "./hts-recommendation.service";
import {
  getAutoApprovalForProduct,
  listAutoApprovalsForShipment,
  upsertAutoApproval,
  type StoredAutoApproval,
} from "./hts-auto-approval.store";

const PENDING_EVIDENCE = "classification_pending";
const FAILED_EVIDENCE = "recommendation_generation_failed";

type ClassifiableProduct = {
  id: string;
  shipmentId: string;
  htsCode: string | null;
  documentHtsCode?: string | null;
  sourceTariffCode?: string | null;
};

const shipmentLocks = new Map<string, Promise<void>>();

function originalHts(product: ClassifiableProduct): string | null {
  return (
    product.documentHtsCode?.trim() ||
    product.sourceTariffCode?.trim() ||
    product.htsCode?.trim() ||
    null
  );
}

function isPending(row: StoredAutoApproval | null): boolean {
  if (!row) return true;
  return row.evidence.includes(PENDING_EVIDENCE) || row.evidence.includes(FAILED_EVIDENCE);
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
  },
  database: Database,
) {
  const existing =
    input.existing === undefined
      ? await getAutoApprovalForProduct(product.id, database)
      : input.existing;
  if (
    existing &&
    (existing.overridden ||
      existing.manualApprovalPreserved ||
      existing.validationStatus === "auto_approved" ||
      existing.validationStatus === "manual_preserved")
  ) {
    return existing;
  }
  const now = new Date();
  return upsertAutoApproval(
    {
      id: existing?.id ?? createId(),
      productId: product.id,
      shipmentId: product.shipmentId,
      originalHtsCode: originalHts(product),
      recommendedHtsCode: existing?.recommendedHtsCode ?? null,
      alternativeHtsCode: existing?.alternativeHtsCode ?? null,
      validationStatus: input.status,
      approvalMethod: existing?.approvalMethod ?? null,
      approvedAt: null,
      confidence: existing?.confidence ?? null,
      ranking: existing?.ranking ?? null,
      editionId: existing?.editionId ?? null,
      editionLabel: existing?.editionLabel ?? null,
      explanation: input.explanation,
      evidence: input.evidence,
      recommendationRunId: existing?.recommendationRunId ?? null,
      manualApprovalPreserved: false,
      overridden: false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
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
      const existing = await getAutoApprovalForProduct(product.id, database);
      if (existing && !isPending(existing)) continue;
      const original = originalHts(product);
      await writeStatus(
        product,
        {
          existing,
          status: original ? "needs_review" : "missing_original_hts",
          explanation: original
            ? "Needs Review. HTS validation is pending and the imported code is not treated as verified."
            : "Missing Original HTS. This product still needs HTS validation.",
          evidence: [PENDING_EVIDENCE],
        },
        database,
      );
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

async function classifyOne(
  product: ClassifiableProduct,
  database: Database,
) {
  const existing = await getAutoApprovalForProduct(product.id, database);
  if (
    existing &&
    (existing.overridden ||
      existing.manualApprovalPreserved ||
      existing.validationStatus === "manual_preserved" ||
      existing.validationStatus === "auto_approved")
  ) {
    return;
  }
  if (existing && !isPending(existing) && existing.recommendationRunId) {
    return;
  }

  try {
    await createHtsRecommendationService({ database }).recommendForProduct(
      product.id,
      { limit: 8 },
    );
    const [after] = await loadProductsByIds([product.id], database);
    if (
      after &&
      (after.documentHtsCode ?? null) !== (product.documentHtsCode ?? null)
    ) {
      // Classification must not rewrite the original document code.
    }
  } catch (error) {
    const message =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Recommendation generation failed.";
    const original = originalHts(product);
    await writeStatus(
      product,
      {
        status: original ? "needs_review" : "missing_original_hts",
        explanation: original
          ? `Needs Review. Recommendation generation failed: ${message}`
          : `Missing Original HTS. This product still needs HTS validation. Recommendation generation failed: ${message}`,
        evidence: [FAILED_EVIDENCE, message],
      },
      database,
    );
  }
}

export async function classifyImportedProducts(
  productIds: string[],
  database: Database = defaultDb,
) {
  await persistPendingClassification(productIds, database);
  const rows = await loadProductsByIds(productIds, database);
  for (const product of rows) {
    try {
      await classifyOne(product, database);
    } catch {
      // One product failure must not stop the rest.
    }
  }
}

export async function classifyShipmentProducts(
  shipmentId: string,
  database: Database = defaultDb,
) {
  const previous = shipmentLocks.get(shipmentId) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  shipmentLocks.set(shipmentId, chained);
  await previous.catch(() => undefined);
  try {
    await ensurePendingStatusesForShipment(shipmentId, database);
    const rows = await loadShipmentProducts(shipmentId, database);
    for (const product of rows) {
      try {
        await classifyOne(product, database);
      } catch {
        // One product failure must not stop the rest.
      }
    }
  } finally {
    release();
    if (shipmentLocks.get(shipmentId) === chained) {
      shipmentLocks.delete(shipmentId);
    }
  }
}

export function scheduleImportedProductClassification(
  productIds: string[],
  database: Database = defaultDb,
) {
  if (productIds.length === 0) return;
  setImmediate(() => {
    void classifyImportedProducts(productIds, database).catch(() => undefined);
  });
}

export async function prepareImportedProductClassification(
  productIds: string[],
  database: Database = defaultDb,
) {
  try {
    await persistPendingClassification(productIds, database);
  } catch {
    // Approval must still succeed if status persistence fails.
  }
  scheduleImportedProductClassification(productIds, database);
}
