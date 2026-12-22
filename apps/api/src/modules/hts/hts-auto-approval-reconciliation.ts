import {
  HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD,
  HTS_AUTO_APPROVAL_RULE_VERSION,
  htsCodesMatchAtSameLevel,
  isSoftHtsConflictFlag,
  normalizeHtsForApproval,
  rankHtsCandidatesByRelevance,
} from "@clearentry/shared";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { getAppPostgresPool, isPostgresProvider } from "../../database/postgres/pool";
import { createHtsAutoApprovalService } from "./hts-auto-approval.service";
import {
  getAutoApprovalForProduct,
  type StoredAutoApproval,
} from "./hts-auto-approval.store";

export type ReconciliationAction =
  | "keep_auto_approved"
  | "protected_manual"
  | "propose_reevaluate"
  | "propose_hierarchical_reevaluate"
  | "needs_recommendation"
  | "no_exact_match"
  | "ambiguous_top";

export interface ReconciliationCandidate {
  productId: string;
  shipmentId: string;
  companyId: string | null;
  sku: string;
  productName: string | null;
  sourceRowNumber: number | null;
  originalHts: string | null;
  recommendedHts: string | null;
  relevance: number | null;
  candidateLabel: string | null;
  softConflicts: string[];
  currentStatus: string | null;
  currentRuleVersion: string | null;
  action: ReconciliationAction;
  proposedStatus: string | null;
}

export interface ReconciliationPreview {
  ruleVersion: string;
  totals: {
    productsScanned: number;
    withCompletedRecommendation: number;
    exactMatchTotal: number;
    alreadyAutoApproved: number;
    protectedManual: number;
    proposeReevaluate: number;
    proposeHierarchicalReevaluate: number;
    needsRecommendation: number;
    ambiguousTop: number;
    companies: number;
    shipments: number;
  };
  softSignalBreakdown: {
    withGenericOtherLine: number;
    withRequiresMoreInformation: number;
    relevanceUnder50: number;
  };
  namedSkuPreview: ReconciliationCandidate[];
  sample: ReconciliationCandidate[];
  productIdsToReevaluate: string[];
}

const NAMED_SKUS = new Set([
  "casecn2eodfullb",
  "casecn2tuxblk",
  "casecn3wizmon",
  "casecn3wizmon#2",
  "casecn11",
]);

function originalFromProduct(row: {
  hts_code: string | null;
  document_hts_code: string | null;
  source_tariff_code: string | null;
}): string | null {
  return (
    row.document_hts_code?.trim() ||
    row.source_tariff_code?.trim() ||
    row.hts_code?.trim() ||
    null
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

function parseFlags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function softConflictsFrom(flags: string[]): string[] {
  return [...new Set(flags.filter((flag) => isSoftHtsConflictFlag(flag)))];
}

function hasCurrentRuleVersion(row: StoredAutoApproval | null): boolean {
  if (!row) return false;
  return (
    row.ruleVersion === HTS_AUTO_APPROVAL_RULE_VERSION ||
    row.evidence.includes(`rule_version:${HTS_AUTO_APPROVAL_RULE_VERSION}`)
  );
}

type ProductScanRow = {
  id: string;
  shipment_id: string;
  company_id: string | null;
  sku: string;
  product_name: string | null;
  source_row_number: number | null;
  hts_code: string | null;
  document_hts_code: string | null;
  source_tariff_code: string | null;
};

type CandidateRow = {
  hts_code: string;
  search_relevance_score: number;
  candidate_label: string;
  conflict_flags_json: string | null;
};

async function loadProducts(
  database: Database,
  shipmentId?: string,
): Promise<ProductScanRow[]> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    if (shipmentId) {
      const result = await pool.query<ProductScanRow>(
        `SELECT p.id, p.shipment_id, s.company_id, p.sku, p.product_name,
                p.source_row_number, p.hts_code, p.document_hts_code, p.source_tariff_code
         FROM products p
         INNER JOIN shipments s ON s.id = p.shipment_id
         WHERE p.shipment_id = $1
         ORDER BY p.sku ASC`,
        [shipmentId],
      );
      return result.rows;
    }
    const result = await pool.query<ProductScanRow>(
      `SELECT p.id, p.shipment_id, s.company_id, p.sku, p.product_name,
              p.source_row_number, p.hts_code, p.document_hts_code, p.source_tariff_code
       FROM products p
       INNER JOIN shipments s ON s.id = p.shipment_id
       ORDER BY p.sku ASC`,
    );
    return result.rows;
  }
  const { products, shipments } = await import("../../database/schema");
  const { eq } = await import("drizzle-orm");
  const rows = await database
    .select({
      id: products.id,
      shipment_id: products.shipmentId,
      company_id: shipments.companyId,
      sku: products.sku,
      product_name: products.productName,
      source_row_number: products.sourceRowNumber,
      hts_code: products.htsCode,
      document_hts_code: products.documentHtsCode,
      source_tariff_code: products.sourceTariffCode,
    })
    .from(products)
    .innerJoin(shipments, eq(shipments.id, products.shipmentId));
  if (!shipmentId) return rows;
  return rows.filter((row) => row.shipment_id === shipmentId);
}

async function loadLatestCompletedCandidates(
  productId: string,
  database: Database,
): Promise<{ runId: string; candidates: CandidateRow[] } | null> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const runs = await pool.query<{ id: string }>(
      `SELECT id FROM hts_recommendation_runs
       WHERE product_id = $1 AND status = 'completed'
       ORDER BY created_at DESC
       LIMIT 1`,
      [productId],
    );
    const runId = runs.rows[0]?.id;
    if (!runId) return null;
    const candidates = await pool.query<CandidateRow>(
      `SELECT hc.hts_code, c.search_relevance_score, c.candidate_label, c.conflict_flags_json
       FROM hts_recommendation_candidates c
       INNER JOIN hts_codes hc ON hc.id = c.hts_entry_id
       WHERE c.recommendation_run_id = $1
         AND c.candidate_label IS DISTINCT FROM 'weak_unrelated'`,
      [runId],
    );
    return { runId, candidates: candidates.rows };
  }

  const {
    htsCodes,
    htsRecommendationCandidates,
    htsRecommendationRuns,
  } = await import("../../database/schema");
  const { desc, eq } = await import("drizzle-orm");
  const runs = await database
    .select()
    .from(htsRecommendationRuns)
    .where(eq(htsRecommendationRuns.productId, productId))
    .orderBy(desc(htsRecommendationRuns.createdAt))
    .limit(10);
  const run = runs.find((item) => item.status === "completed") ?? null;
  if (!run) return null;
  const joined = await database
    .select({
      candidate: htsRecommendationCandidates,
      code: htsCodes,
    })
    .from(htsRecommendationCandidates)
    .innerJoin(
      htsCodes,
      eq(htsCodes.id, htsRecommendationCandidates.htsEntryId),
    )
    .where(eq(htsRecommendationCandidates.recommendationRunId, run.id));
  return {
    runId: run.id,
    candidates: joined
      .filter((row) => row.candidate.candidateLabel !== "weak_unrelated")
      .map((row) => ({
        hts_code: row.code.htsCode,
        search_relevance_score: row.candidate.searchRelevanceScore,
        candidate_label: row.candidate.candidateLabel,
        conflict_flags_json: row.candidate.conflictFlagsJson,
      })),
  };
}

function classifyCandidate(input: {
  product: ProductScanRow;
  approval: StoredAutoApproval | null;
  original: string | null;
  run: { runId: string; candidates: CandidateRow[] } | null;
}): ReconciliationCandidate {
  const base = {
    productId: input.product.id,
    shipmentId: input.product.shipment_id,
    companyId: input.product.company_id,
    sku: input.product.sku,
    productName: input.product.product_name,
    sourceRowNumber: input.product.source_row_number,
    originalHts: input.original,
    recommendedHts: null as string | null,
    relevance: null as number | null,
    candidateLabel: null as string | null,
    softConflicts: [] as string[],
    currentStatus: input.approval?.validationStatus ?? null,
    currentRuleVersion: input.approval?.ruleVersion ?? null,
  };

  if (isProtected(input.approval)) {
    return {
      ...base,
      action: "protected_manual",
      proposedStatus: input.approval?.validationStatus ?? "manual_preserved",
    };
  }

  if (!input.run || input.run.candidates.length === 0) {
    return {
      ...base,
      action: "needs_recommendation",
      proposedStatus: null,
    };
  }

  const ranked = rankHtsCandidatesByRelevance(
    input.run.candidates.map((row) => ({
      htsCode: row.hts_code,
      searchRelevanceScore: Number(row.search_relevance_score),
      candidateLabel: row.candidate_label,
      conflictFlags: parseFlags(row.conflict_flags_json),
    })),
  );
  const top = ranked[0]!;
  const tied = ranked.filter(
    (item) => item.searchRelevanceScore === top.searchRelevanceScore,
  );
  const distinct = new Set(
    tied.map((item) => normalizeHtsForApproval(item.htsCode) ?? item.htsCode),
  );
  const softConflicts = softConflictsFrom(top.conflictFlags ?? []);
  const enriched = {
    ...base,
    recommendedHts: top.htsCode,
    relevance: top.searchRelevanceScore,
    candidateLabel: top.candidateLabel ?? null,
    softConflicts,
  };

  if (distinct.size > 1) {
    return {
      ...enriched,
      action: "ambiguous_top",
      proposedStatus: "needs_review",
    };
  }

  if (
    !input.original ||
    !htsCodesMatchAtSameLevel(input.original, top.htsCode)
  ) {
    return {
      ...enriched,
      action: "no_exact_match",
      proposedStatus: null,
    };
  }

  if (
    input.approval?.validationStatus === "auto_approved" &&
    hasCurrentRuleVersion(input.approval)
  ) {
    return {
      ...enriched,
      action: "keep_auto_approved",
      proposedStatus: "auto_approved",
    };
  }

  return {
    ...enriched,
    action: "propose_reevaluate",
    proposedStatus: "auto_approved",
  };
}

export async function previewHtsAutoApprovalReconciliation(
  database: Database = defaultDb,
  options?: { sampleLimit?: number },
): Promise<ReconciliationPreview> {
  const products = await loadProducts(database);
  const all: ReconciliationCandidate[] = [];

  for (const product of products) {
    const original = originalFromProduct(product);
    const approval = await getAutoApprovalForProduct(product.id, database);
    const run = await loadLatestCompletedCandidates(product.id, database);
    all.push(
      classifyCandidate({
        product,
        approval,
        original,
        run,
      }),
    );
  }

  const service = createHtsAutoApprovalService({ database });
  for (let index = 0; index < all.length; index += 1) {
    const row = all[index]!;
    if (row.action !== "no_exact_match" && row.action !== "ambiguous_top") {
      continue;
    }
    if (row.currentStatus === "auto_approved") continue;
    try {
      const preview = await service.evaluateProduct(row.productId, {
        requireCompletedRecommendation: true,
        persist: false,
      });
      if (preview?.validationStatus !== "auto_approved") continue;
      if (preview.approvalMethod === HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD) {
        all[index] = {
          ...row,
          recommendedHts: preview.recommendedHtsCode,
          relevance: preview.confidence,
          action: "propose_hierarchical_reevaluate",
          proposedStatus: "auto_approved",
        };
        continue;
      }
      if (
        row.action === "ambiguous_top" &&
        preview.approvalMethod === "automatic_top_match"
      ) {
        all[index] = {
          ...row,
          recommendedHts: preview.recommendedHtsCode,
          relevance: preview.confidence,
          action: "propose_reevaluate",
          proposedStatus: "auto_approved",
        };
      }
    } catch {
      // Preview must stay read-only even if one product cannot be evaluated.
    }
  }

  const exact = all.filter(
    (row) =>
      row.action === "keep_auto_approved" ||
      row.action === "propose_reevaluate",
  );
  const propose = all.filter((row) => row.action === "propose_reevaluate");
  const proposeHierarchical = all.filter(
    (row) => row.action === "propose_hierarchical_reevaluate",
  );
  const namedSkuPreview = all.filter((row) =>
    NAMED_SKUS.has(row.sku.toLowerCase()),
  );

  return {
    ruleVersion: HTS_AUTO_APPROVAL_RULE_VERSION,
    totals: {
      productsScanned: products.length,
      withCompletedRecommendation: all.filter(
        (row) => row.action !== "needs_recommendation",
      ).length,
      exactMatchTotal: exact.length,
      alreadyAutoApproved: all.filter(
        (row) => row.action === "keep_auto_approved",
      ).length,
      protectedManual: all.filter((row) => row.action === "protected_manual")
        .length,
      proposeReevaluate: propose.length,
      proposeHierarchicalReevaluate: proposeHierarchical.length,
      needsRecommendation: all.filter(
        (row) => row.action === "needs_recommendation",
      ).length,
      ambiguousTop: all.filter((row) => row.action === "ambiguous_top").length,
      companies: new Set(all.map((row) => row.companyId).filter(Boolean)).size,
      shipments: new Set(all.map((row) => row.shipmentId)).size,
    },
    softSignalBreakdown: {
      withGenericOtherLine: propose.filter((row) =>
        row.softConflicts.includes("generic_other_line"),
      ).length,
      withRequiresMoreInformation: propose.filter(
        (row) => row.candidateLabel === "requires_more_information",
      ).length,
      relevanceUnder50: propose.filter((row) => (row.relevance ?? 100) < 50)
        .length,
    },
    namedSkuPreview,
    sample: [...propose, ...proposeHierarchical].slice(
      0,
      options?.sampleLimit ?? 40,
    ),
    productIdsToReevaluate: [...propose, ...proposeHierarchical].map(
      (row) => row.productId,
    ),
  };
}

/**
 * Re-evaluate existing completed recommendations with the current centralized
 * auto-approval rule. Does not invent HTS codes or regenerate search results.
 */
export async function applyHtsAutoApprovalReconciliation(
  options: {
    confirm: boolean;
    productIds?: string[];
    limit?: number;
    offset?: number;
  },
  database: Database = defaultDb,
) {
  if (options.confirm !== true) {
    throw new Error("Reconciliation apply requires confirm: true");
  }
  const preview = await previewHtsAutoApprovalReconciliation(database);
  const selected =
    options.productIds && options.productIds.length > 0
      ? preview.productIdsToReevaluate.filter((id) =>
          options.productIds!.includes(id),
        )
      : preview.productIdsToReevaluate;
  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const batch = selected.slice(offset, offset + limit);
  const service = createHtsAutoApprovalService({ database });
  const results: Array<{
    productId: string;
    previousStatus: string | null;
    nextStatus: string | null;
  }> = [];

  for (const productId of batch) {
    const before = await getAutoApprovalForProduct(productId, database);
    const next = await service.evaluateProduct(productId, {
      requireCompletedRecommendation: true,
    });
    results.push({
      productId,
      previousStatus: before?.validationStatus ?? null,
      nextStatus: next?.validationStatus ?? null,
    });
  }

  return {
    ruleVersion: HTS_AUTO_APPROVAL_RULE_VERSION,
    requested: batch.length,
    remaining: Math.max(0, selected.length - (offset + batch.length)),
    offset,
    limit,
    results,
    summary: {
      becameAutoApproved: results.filter(
        (row) => row.nextStatus === "auto_approved",
      ).length,
      stillNeedsReview: results.filter(
        (row) => row.nextStatus && row.nextStatus !== "auto_approved",
      ).length,
      unchangedAutoApproved: results.filter(
        (row) =>
          row.previousStatus === "auto_approved" &&
          row.nextStatus === "auto_approved",
      ).length,
    },
  };
}

/**
 * Lightweight stale-rule refresh for a shipment: reuses completed recommendations
 * and the centralized evaluator. Does not regenerate HTS matches or scan the full
 * catalog — only products on this shipment that still look eligible.
 */
export async function reevaluateStaleApprovalsForShipment(
  shipmentId: string,
  database: Database = defaultDb,
) {
  // Shipment-scoped only — never scan the full product catalog on page load.
  const products = await loadProducts(database, shipmentId);
  const toRun: string[] = [];
  for (const product of products) {
    const approval = await getAutoApprovalForProduct(product.id, database);
    if (isProtected(approval)) continue;
    // Already Auto-Approved decisions stay as persisted status on ordinary
    // page views. Do not reload the full HTS edition catalog just to stamp
    // rule_version — that blocked Products for ~90s+ on beta.
    if (approval?.validationStatus === "auto_approved") {
      continue;
    }
    const original = originalFromProduct(product);
    if (!original) continue;
    const run = await loadLatestCompletedCandidates(product.id, database);
    if (!run) continue;
    const decision = classifyCandidate({
      product,
      approval,
      original,
      run,
    });
    if (decision.action === "propose_reevaluate") {
      toRun.push(product.id);
    }
  }

  if (toRun.length === 0) {
    return { reevaluated: 0, productIds: [] as string[] };
  }

  const service = createHtsAutoApprovalService({ database });
  let reevaluated = 0;
  for (const productId of toRun) {
    await service.evaluateProduct(productId, {
      requireCompletedRecommendation: true,
    });
    reevaluated += 1;
  }
  return { reevaluated, productIds: toRun };
}
