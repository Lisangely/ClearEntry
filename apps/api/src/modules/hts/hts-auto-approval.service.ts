import type {
  HtsAutoApprovalBatchSummary,
  HtsAutoApprovalRecord,
  HtsRecommendationRun,
  ProductClassificationAttributes,
} from "@clearentry/shared";
import { HTS_AUTO_APPROVAL_RULE_VERSION } from "@clearentry/shared";
import { desc, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { getAppPostgresPool } from "../../database/postgres/pool";
import {
  htsAssignedCodeValidations,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
  htsRecommendationCandidates,
  htsRecommendationRuns,
  productClassificationAttributes,
  products,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import { createContinuousLearningService } from "./continuous-learning.service";
import {
  evaluateHtsAutoApproval,
  normalizeHtsForApproval,
  rankHtsCandidatesByRelevance,
  summarizeAutoApprovalBatch,
  type AutoApprovalCandidate,
  type AutoApprovalEditionCode,
} from "./hts-auto-approval";
import {
  appendAutoApprovalHistory,
  getAutoApprovalForProduct,
  listAutoApprovalHistory,
  listAutoApprovalsForShipment,
  listAutoApprovedProductIds,
  mapAutoApproval,
  upsertAutoApproval,
  type StoredAutoApproval,
} from "./hts-auto-approval.store";
import { extractDocumentHtsHint } from "./hts-matching";
import { getActiveHtsEditionPostgres } from "./hts.postgres";
import { getHtsEditionIndex } from "./hts-edition-index-cache";
import {
  loadClassificationAttributesPostgres,
  loadProductWithShipmentPostgres,
} from "./hts-recommendation.postgres";
import { getLatestClassificationReviewByProductIdPostgres } from "./hts-reviews.postgres";
import { listRecommendationRunsForProductPostgres, listRecommendationCandidatesPostgres } from "./hts-recommendation.postgres";
import { listHtsCodesByIdsPostgres } from "./hts.postgres";

function parseJsonArray(raw: string | null | undefined): string[] {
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

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function sameApproval(
  existing: StoredAutoApproval,
  next: {
    validationStatus: string;
    originalHtsCode: string | null;
    recommendedHtsCode: string | null;
    editionId: string | null;
    recommendationRunId: string | null;
    approvalMethod: string | null;
  },
) {
  return (
    existing.validationStatus === next.validationStatus &&
    existing.originalHtsCode === next.originalHtsCode &&
    existing.recommendedHtsCode === next.recommendedHtsCode &&
    existing.editionId === next.editionId &&
    existing.recommendationRunId === next.recommendationRunId &&
    existing.approvalMethod === next.approvalMethod &&
    !existing.overridden
  );
}

export function createHtsAutoApprovalService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  async function loadProduct(productId: string) {
    if (isPostgresProvider()) {
      const loaded = await loadProductWithShipmentPostgres(productId);
      return {
        ...loaded.product,
        companyId: loaded.shipment.companyId,
      };
    }
    const rows = await database
      .select({
        product: products,
        companyId: shipments.companyId,
      })
      .from(products)
      .innerJoin(shipments, eq(shipments.id, products.shipmentId))
      .where(eq(products.id, productId))
      .limit(1);
    if (!rows[0]) throw new HttpError(404, "Product not found");
    return {
      ...rows[0].product,
      companyId: rows[0].companyId,
    };
  }

  async function loadAttributes(
    productId: string,
  ): Promise<ProductClassificationAttributes> {
    if (isPostgresProvider()) {
      return loadClassificationAttributesPostgres(productId);
    }
    const rows = await database
      .select()
      .from(productClassificationAttributes)
      .where(eq(productClassificationAttributes.productId, productId))
      .limit(1);
    if (!rows[0]) return {};
    return parseJsonObject(rows[0].attributesJson) as ProductClassificationAttributes;
  }

  function resolveOriginalHts(
    product: {
      htsCode: string | null;
      sku: string;
      notes: string | null;
      documentHtsCode?: string | null;
      sourceTariffCode?: string | null;
    },
    attributes: ProductClassificationAttributes,
  ): string | null {
    if (product.htsCode?.trim()) return product.htsCode.trim();
    // Imported document HTS is source evidence, not an approved classification.
    if (product.documentHtsCode?.trim()) return product.documentHtsCode.trim();
    if (product.sourceTariffCode?.trim()) return product.sourceTariffCode.trim();
    const hint = extractDocumentHtsHint(attributes, product.sku, product.notes);
    return hint;
  }

  async function hasManualApproval(productId: string): Promise<boolean> {
    if (isPostgresProvider()) {
      const latest = await getLatestClassificationReviewByProductIdPostgres(productId);
      return latest?.review_status === "confirmed";
    }
    const rows = await database
      .select()
      .from(htsClassificationReviews)
      .where(eq(htsClassificationReviews.productId, productId))
      .orderBy(desc(htsClassificationReviews.createdAt))
      .limit(1);
    return rows[0]?.reviewStatus === "confirmed";
  }

  async function loadActiveEdition() {
    if (isPostgresProvider()) {
      return getActiveHtsEditionPostgres();
    }
    const rows = await database
      .select()
      .from(htsEditions)
      .where(eq(htsEditions.isActive, true))
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function loadEditionCodes(
    editionId: string,
  ): Promise<AutoApprovalEditionCode[]> {
    // Reuse the process-wide Find Matches index so evaluateAfterRecommendation
    // does not allocate a second full-edition catalog in memory on Free tier.
    const index = await getHtsEditionIndex(editionId, { database });
    return index.editionCodes;
  }

  async function loadRetainedCodes(normalized: string | null): Promise<string[]> {
    if (!normalized) return [];
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{ normalized_code: string }>(
        `SELECT c.normalized_code
         FROM hts_codes c
         INNER JOIN hts_editions e ON e.id = c.edition_id
         WHERE c.normalized_code = $1 AND e.is_active = 0
         LIMIT 5`,
        [normalized],
      );
      return result.rows.map((row) => row.normalized_code);
    }
    const rows = await database
      .select({
        normalizedCode: htsCodes.normalizedCode,
        isActive: htsEditions.isActive,
      })
      .from(htsCodes)
      .innerJoin(htsEditions, eq(htsEditions.id, htsCodes.editionId))
      .where(eq(htsCodes.normalizedCode, normalized));
    return rows
      .filter((row) => !row.isActive)
      .map((row) => row.normalizedCode);
  }

  async function loadLatestCompletedRun(productId: string): Promise<{
    id: string;
    status: string;
    editionId: string | null;
    understanding: Record<string, unknown>;
    candidates: AutoApprovalCandidate[];
  } | null> {
    if (isPostgresProvider()) {
      const runs = await listRecommendationRunsForProductPostgres(productId, 10);
      const run = runs.find((item) => item.status === "completed") ?? runs[0];
      if (!run) return null;
      const candidates = await listRecommendationCandidatesPostgres(run.id);
      const codes = await listHtsCodesByIdsPostgres(
        candidates.map((item) => item.htsEntryId),
      );
      const byId = new Map(codes.map((code) => [code.id, code]));
      return {
        id: run.id,
        status: run.status,
        editionId: run.htsEditionId,
        understanding: parseJsonObject(run.productUnderstandingJson),
        candidates: rankHtsCandidatesByRelevance(
          candidates
            .filter((item) => item.candidateLabel !== "weak_unrelated")
            .map((item) => ({
              htsCode: byId.get(item.htsEntryId)?.htsCode ?? "",
              searchRelevanceScore: Number(item.searchRelevanceScore),
              candidateLabel: item.candidateLabel,
              missingAttributes: parseJsonArray(item.missingAttributesJson),
              conflictFlags: parseJsonArray(item.conflictFlagsJson),
              classificationLevel:
                byId.get(item.htsEntryId)?.classificationLevel ?? null,
            }))
            .filter((item) => item.htsCode),
        ),
      };
    }
    const runs = await database
      .select()
      .from(htsRecommendationRuns)
      .where(eq(htsRecommendationRuns.productId, productId))
      .orderBy(desc(htsRecommendationRuns.createdAt))
      .limit(10);
    const run = runs.find((item) => item.status === "completed") ?? runs[0];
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
      .where(eq(htsRecommendationCandidates.recommendationRunId, run.id))
      .orderBy(desc(htsRecommendationCandidates.searchRelevanceScore));
    return {
      id: run.id,
      status: run.status,
      editionId: run.htsEditionId,
      understanding: parseJsonObject(run.productUnderstandingJson),
      candidates: rankHtsCandidatesByRelevance(
        joined
          .filter((row) => row.candidate.candidateLabel !== "weak_unrelated")
          .map((row) => ({
            htsCode: row.code.htsCode,
            searchRelevanceScore: row.candidate.searchRelevanceScore,
            candidateLabel: row.candidate.candidateLabel,
            missingAttributes: parseJsonArray(
              row.candidate.missingAttributesJson,
            ),
            conflictFlags: parseJsonArray(row.candidate.conflictFlagsJson),
            classificationLevel: row.code.classificationLevel,
          })),
      ),
    };
  }

  async function loadHardErrors(productId: string): Promise<string[]> {
    const errors: string[] = [];
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{
        status: string;
        conflicting_characteristics_json: string;
      }>(
        `SELECT status, conflicting_characteristics_json
         FROM hts_assigned_code_validations
         WHERE product_id = $1
         LIMIT 1`,
        [productId],
      );
      const row = result.rows[0];
      if (row?.status === "invalid_not_found") errors.push("invalid_not_found");
      if (row?.status === "outdated_code") errors.push("outdated_code");
      return errors;
    }
    const rows = await database
      .select()
      .from(htsAssignedCodeValidations)
      .where(eq(htsAssignedCodeValidations.productId, productId))
      .limit(1);
    const row = rows[0];
    if (row?.status === "invalid_not_found") errors.push("invalid_not_found");
    if (row?.status === "outdated_code") errors.push("outdated_code");
    return errors;
  }

  async function persistDecision(input: {
    productId: string;
    shipmentId: string;
    decision: ReturnType<typeof evaluateHtsAutoApproval>;
    editionId: string | null;
    editionLabel: string | null;
    recommendationRunId: string | null;
  }): Promise<StoredAutoApproval> {
    const existing = await getAutoApprovalForProduct(input.productId, database);
    const now = new Date();
    const nextStatus = input.decision.status;
    const approvedAt =
      nextStatus === "auto_approved"
        ? existing?.validationStatus === "auto_approved" && existing.approvedAt
          ? existing.approvedAt
          : now
        : null;

    if (
      existing &&
      sameApproval(existing, {
        validationStatus: nextStatus,
        originalHtsCode: input.decision.originalHtsCode,
        recommendedHtsCode: input.decision.recommendedHtsCode,
        editionId: input.editionId,
        recommendationRunId: input.recommendationRunId,
        approvalMethod: input.decision.approvalMethod,
      })
    ) {
      return existing;
    }

    const previousStatus = existing?.validationStatus ?? null;
    const stored = await upsertAutoApproval(
      {
        id: existing?.id ?? createId(),
        productId: input.productId,
        shipmentId: input.shipmentId,
        originalHtsCode: input.decision.originalHtsCode,
        recommendedHtsCode: input.decision.recommendedHtsCode,
        alternativeHtsCode: input.decision.alternativeHtsCode,
        validationStatus: nextStatus,
        approvalMethod: input.decision.approvalMethod,
        approvedAt,
        confidence: input.decision.confidence,
        ranking: input.decision.ranking,
        editionId: input.editionId,
        editionLabel: input.editionLabel,
        explanation: input.decision.explanation,
        evidence: [
          ...input.decision.evidence.filter(
            (item) => !String(item).startsWith("rule_version:"),
          ),
          `rule_version:${HTS_AUTO_APPROVAL_RULE_VERSION}`,
        ],
        recommendationRunId: input.recommendationRunId,
        ruleVersion: HTS_AUTO_APPROVAL_RULE_VERSION,
        manualApprovalPreserved: input.decision.preserveManual,
        overridden: false,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      },
      database,
    );

    const revoked =
      previousStatus === "auto_approved" && nextStatus !== "auto_approved";
    await appendAutoApprovalHistory(
      {
        productId: input.productId,
        shipmentId: input.shipmentId,
        eventType: revoked
          ? "revalidation_revoked"
          : nextStatus === "auto_approved"
            ? "auto_approved"
            : nextStatus,
        previousStatus,
        newStatus: nextStatus,
        snapshot: {
          originalHtsCode: input.decision.originalHtsCode,
          recommendedHtsCode: input.decision.recommendedHtsCode,
          previousApproval:
            previousStatus === "auto_approved"
              ? {
                  approvedAt: existing?.approvedAt?.toISOString() ?? null,
                  explanation: existing?.explanation ?? null,
                  approvalMethod: existing?.approvalMethod ?? null,
                }
              : null,
          explanation: input.decision.explanation,
          evidence: input.decision.evidence,
        },
      },
      database,
    );
    return stored;
  }

  /**
   * Central approval function. Safe to call repeatedly.
   * Does not change product HTS or document HTS values.
   */
  async function evaluateProduct(
    productId: string,
    options?: {
      recommendation?: Pick<
        HtsRecommendationRun,
        "id" | "status" | "candidates" | "productUnderstanding" | "htsEditionId" | "htsEditionLabel"
      > | null;
      recommendationFailed?: boolean;
      requireCompletedRecommendation?: boolean;
      persist?: boolean;
    },
  ): Promise<HtsAutoApprovalRecord | null> {
    const product = await loadProduct(productId);
    const attributes = await loadAttributes(productId);
    const original = resolveOriginalHts(product, attributes);
    const manual = await hasManualApproval(productId);
    const existing = await getAutoApprovalForProduct(productId, database);

    if (existing?.overridden && existing.validationStatus !== "auto_approved") {
      // Keep a user override until the product is explicitly reprocessed.
      if (options?.requireCompletedRecommendation !== false && !options?.recommendation) {
        return mapAutoApproval(existing);
      }
    }

    const edition = await loadActiveEdition();
    const editionCodes = edition ? await loadEditionCodes(edition.id) : [];

    let candidates: AutoApprovalCandidate[] = [];
    let runId: string | null = null;
    let completed = false;
    let failed = Boolean(options?.recommendationFailed);
    let understandingMissing: string[] = [];
    let ambiguities: string[] = [];

    if (options?.recommendation) {
      runId = options.recommendation.id;
      completed = options.recommendation.status === "completed";
      candidates = rankHtsCandidatesByRelevance(
        options.recommendation.candidates.map((item) => ({
          htsCode: item.htsCode,
          searchRelevanceScore: item.searchRelevanceScore,
          candidateLabel: item.candidateLabel,
          missingAttributes: item.missingAttributes,
          conflictFlags: item.conflictFlags,
          classificationLevel: item.classificationLevel,
        })),
      );
      understandingMissing =
        options.recommendation.productUnderstanding?.missingCriticalInformation ?? [];
      ambiguities = options.recommendation.productUnderstanding?.ambiguities ?? [];
    } else {
      const latest = await loadLatestCompletedRun(productId);
      if (!latest) {
        if (options?.requireCompletedRecommendation) return existing ? mapAutoApproval(existing) : null;
        return existing ? mapAutoApproval(existing) : null;
      }
      runId = latest.id;
      completed = latest.status === "completed";
      failed = latest.status === "failed";
      candidates = latest.candidates;
      const missing = latest.understanding.missingCriticalInformation;
      understandingMissing = Array.isArray(missing)
        ? missing.filter((item): item is string => typeof item === "string")
        : [];
      const amb = latest.understanding.ambiguities;
      ambiguities = Array.isArray(amb)
        ? amb.filter((item): item is string => typeof item === "string")
        : [];
    }

    if (options?.requireCompletedRecommendation && !completed) {
      return existing ? mapAutoApproval(existing) : null;
    }

    const hardValidationErrors = await loadHardErrors(productId);
    const rankedCandidates = rankHtsCandidatesByRelevance(candidates);
    const top = rankedCandidates[0];
    const tiedTopConflicts = rankedCandidates
      .filter(
        (candidate) =>
          top && candidate.searchRelevanceScore === top.searchRelevanceScore,
      )
      .flatMap((candidate) => candidate.conflictFlags ?? []);
    // Soft "Requires More Information" reviewer hints must not become mandatory
    // blockers. Understanding gaps remain available for non-exact mismatches.
    const criticalMissingAttributes =
      ambiguities.length > 0 ? understandingMissing : [];

    const clientReference = await createClientHtsReferencesService({
      database,
    }).findBestMatch({
      companyId: product.companyId,
      productName:
        product.productName || product.description || product.sku,
      countryOfOrigin: product.countryOfOrigin,
      productCode: product.sku,
    });

    const decision = evaluateHtsAutoApproval({
      originalHtsCode: original,
      recommendationCompleted: completed,
      recommendationFailed: failed,
      candidates: rankedCandidates,
      editionCodes,
      retainedEditionCodes: await loadRetainedCodes(
        normalizeHtsForApproval(original),
      ),
      hardValidationErrors,
      classificationConflicts: tiedTopConflicts,
      criticalMissingAttributes,
      hasManualApproval: manual,
      editionId: edition?.id ?? null,
      editionLabel: edition?.editionLabel ?? null,
      recommendationRunId: runId,
      clientReferenceHtsCode: clientReference?.referenceHtsCode ?? null,
      clientReferenceHasInternalConflict: Boolean(
        clientReference?.hasInternalConflict,
      ),
    });

    // Manual approval must not be overwritten. Still record preservation once.
    if (manual && existing?.manualApprovalPreserved) {
      return mapAutoApproval(existing);
    }

    if (options?.persist === false) {
      return {
        id: existing?.id ?? "preview",
        productId: product.id,
        shipmentId: product.shipmentId,
        originalHtsCode: decision.originalHtsCode,
        recommendedHtsCode: decision.recommendedHtsCode,
        alternativeHtsCode: decision.alternativeHtsCode,
        validationStatus: decision.status,
        approvalMethod: decision.approvalMethod,
        approvedAt: null,
        confidence: decision.confidence,
        ranking: decision.ranking,
        editionId: edition?.id ?? null,
        editionLabel: edition?.editionLabel ?? null,
        explanation: decision.explanation,
        evidence: decision.evidence,
        recommendationRunId: runId,
        ruleVersion: HTS_AUTO_APPROVAL_RULE_VERSION,
        manualApprovalPreserved: decision.preserveManual,
        overridden: Boolean(existing?.overridden),
        createdAt: existing?.createdAt.toISOString() ?? new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }

    const previousStatus = existing?.validationStatus ?? null;
    const stored = await persistDecision({
      productId: product.id,
      shipmentId: product.shipmentId,
      decision,
      editionId: edition?.id ?? null,
      editionLabel: edition?.editionLabel ?? null,
      recommendationRunId: runId,
    });

    if (
      decision.status === "auto_approved" &&
      previousStatus !== "auto_approved" &&
      decision.originalHtsCode &&
      decision.recommendedHtsCode
    ) {
      void createContinuousLearningService({ database })
        .captureAutoApproved({
          companyId: product.companyId,
          shipmentId: product.shipmentId,
          productId: product.id,
          productName:
            product.productName || product.description || product.sku,
          countryOfOrigin: product.countryOfOrigin,
          productCode: product.sku,
          originalHtsCode: decision.originalHtsCode,
          recommendedHtsCode: decision.recommendedHtsCode,
          recommendationRunId: runId,
          ruleVersion: HTS_AUTO_APPROVAL_RULE_VERSION,
        })
        .catch(() => undefined);
    }

    return mapAutoApproval(stored);
  }

  return {
    evaluateProduct,

    async evaluateAfterRecommendation(
      productId: string,
      recommendation: HtsRecommendationRun,
    ) {
      try {
        return await evaluateProduct(productId, { recommendation });
      } catch {
        return null;
      }
    },

    async evaluateIfCompletedRecommendationExists(productId: string) {
      try {
        return await evaluateProduct(productId, {
          requireCompletedRecommendation: true,
        });
      } catch {
        return null;
      }
    },

    async recheckAfterProductChange(productId: string) {
      try {
        const existing = await getAutoApprovalForProduct(productId, database);
        if (!existing) return null;
        if (await hasManualApproval(productId)) {
          return mapAutoApproval(existing);
        }
        const latest = await loadLatestCompletedRun(productId);
        if (latest) {
          try {
            const { createHtsRecommendationService } = await import(
              "./hts-recommendation.service"
            );
            await createHtsRecommendationService({ database }).recommendForProduct(
              productId,
              {},
            );
            const refreshed = await getAutoApprovalForProduct(
              productId,
              database,
            );
            return refreshed ? mapAutoApproval(refreshed) : null;
          } catch {
            // Reclassification can fail without an edition; still recheck the last completed run.
          }
        }
        return await evaluateProduct(productId, {
          requireCompletedRecommendation: true,
        });
      } catch {
        return null;
      }
    },

    async recheckAfterEditionChange() {
      const approved = await listAutoApprovedProductIds(database);
      for (const row of approved) {
        try {
          await evaluateProduct(row.productId, {
            requireCompletedRecommendation: true,
          });
        } catch {
          // One product must not stop the rest.
        }
      }
    },

    async getForProduct(productId: string) {
      const row = await getAutoApprovalForProduct(productId, database);
      const history = await listAutoApprovalHistory(productId, database);
      return {
        data: row ? mapAutoApproval(row) : null,
        history,
      };
    },

    async listForShipment(shipmentId: string) {
      const { ensurePendingStatusesForShipment } = await import(
        "./hts-import-classification"
      );
      try {
        await ensurePendingStatusesForShipment(shipmentId, database);
      } catch {
        // Listing must still return whatever status was already stored.
      }
      const rows = await listAutoApprovalsForShipment(shipmentId, database);
      return { data: rows.map(mapAutoApproval) };
    },

    async summarizeShipment(shipmentId: string): Promise<HtsAutoApprovalBatchSummary> {
      const rows = await listAutoApprovalsForShipment(shipmentId, database);
      return summarizeAutoApprovalBatch(rows.map((row) => row.validationStatus));
    },

    async reopen(productId: string) {
      const existing = await getAutoApprovalForProduct(productId, database);
      if (!existing) throw new HttpError(404, "No HTS auto-approval found");
      const now = new Date();
      const stored = await upsertAutoApproval(
        {
          ...existing,
          validationStatus: "needs_review",
          approvalMethod: existing.approvalMethod,
          overridden: true,
          updatedAt: now,
        },
        database,
      );
      await appendAutoApprovalHistory(
        {
          productId,
          shipmentId: existing.shipmentId,
          eventType: "reopened",
          previousStatus: existing.validationStatus,
          newStatus: "needs_review",
          snapshot: {
            previousApproval: {
              status: existing.validationStatus,
              approvedAt: existing.approvedAt?.toISOString() ?? null,
              explanation: existing.explanation,
            },
          },
        },
        database,
      );
      return { data: mapAutoApproval(stored) };
    },

    async override(productId: string, reason?: string | null) {
      const existing = await getAutoApprovalForProduct(productId, database);
      if (!existing) throw new HttpError(404, "No HTS auto-approval found");
      const now = new Date();
      const stored = await upsertAutoApproval(
        {
          ...existing,
          validationStatus: "needs_review",
          approvalMethod: "manual",
          overridden: true,
          manualApprovalPreserved: false,
          updatedAt: now,
        },
        database,
      );
      await appendAutoApprovalHistory(
        {
          productId,
          shipmentId: existing.shipmentId,
          eventType: "manual_override",
          previousStatus: existing.validationStatus,
          newStatus: "needs_review",
          snapshot: {
            reason: reason ?? null,
            previousApproval: {
              status: existing.validationStatus,
              approvedAt: existing.approvedAt?.toISOString() ?? null,
              explanation: existing.explanation,
              originalHtsCode: existing.originalHtsCode,
            },
          },
        },
        database,
      );
      return { data: mapAutoApproval(stored) };
    },

    async markManualApproval(productId: string) {
      const existing = await getAutoApprovalForProduct(productId, database);
      if (!existing) return;
      if (existing.validationStatus !== "auto_approved") return;
      const now = new Date();
      await upsertAutoApproval(
        {
          ...existing,
          validationStatus: "manual_preserved",
          approvalMethod: "manual",
          manualApprovalPreserved: true,
          updatedAt: now,
        },
        database,
      );
      await appendAutoApprovalHistory(
        {
          productId,
          shipmentId: existing.shipmentId,
          eventType: "manual_override",
          previousStatus: existing.validationStatus,
          newStatus: "manual_preserved",
          snapshot: {
            previousApproval: {
              status: existing.validationStatus,
              approvedAt: existing.approvedAt?.toISOString() ?? null,
            },
          },
        },
        database,
      );
    },
  };
}

export const htsAutoApprovalService = createHtsAutoApprovalService();

export function scheduleHtsAutoApprovalRecheck(productId: string) {
  queueMicrotask(() => {
    void import("./hts-import-classification").then((mod) =>
      mod.scheduleProductClassificationAfterSave(productId, undefined, {
        force: true,
      }),
    );
  });
}
