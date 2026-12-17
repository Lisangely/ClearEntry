import {
  CBP_CROSS_SEARCH_URL,
  HTS_RECOMMENDATION_ALGORITHM_VERSION,
  HTS_RECOMMENDATION_DISCLAIMER,
  bulkHtsRecommendationsSchema,
  confirmHtsRecommendationSchema,
  productClassificationAttributesSchema,
  rankHtsCandidatesByRelevance,
  requestHtsRecommendationsSchema,
  type HtsBulkRecommendationSummaryRow,
  type HtsProductUnderstandingView,
  type HtsRecommendationCandidate,
  type HtsRecommendationRun,
  type ProductClassificationAttributes,
  type RequestHtsRecommendationsInput,
} from "@clearentry/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  dutyEstimates,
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
import { parseOrThrow } from "../../lib/parse";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import {
  buildHtsSearchQuery,
  extractDocumentHtsHint,
  rankHtsCandidates,
} from "./hts-matching";
import {
  assertShipmentExistsPostgres,
  getRecommendationRunPostgres,
  insertRecommendationCandidatesPostgres,
  insertRecommendationRunPostgres,
  listProductsForShipmentPostgres,
  listRecommendationCandidatesPostgres,
  listRecommendationRunsForProductPostgres,
  loadClassificationAttributesPostgres,
  loadProductWithShipmentPostgres,
  markRecommendationRunsOutdatedPostgres,
  saveClassificationAttributesPostgres,
  updateProductHtsCodePostgres,
  updateRecommendationCandidateReviewPostgres,
} from "./hts-recommendation.postgres";
import { insertHtsClassificationReviewPostgres } from "./hts-reviews.postgres";
import {
  getActiveHtsEditionPostgres,
  getHtsCodeByIdPostgres,
  getHtsEditionPostgres,
  listHtsCodesByIdsPostgres,
} from "./hts.postgres";
import { markDutyEstimatesStaleForProductPostgres } from "../duties/duties.postgres";
import { createProductComplianceScreeningService } from "../product-compliance/product-compliance.service";
import { validateHtsCodeAgainstReference } from "./hts-validation";
import { createCbpRulingsService } from "./cbp-rulings.service";
import { compareProductToRuling } from "./cbp-ruling-matching";
import { createClassificationProfileService } from "./classification-profile.service";
import { buildGriConsiderations } from "./hts-legal-notes.service";
import { getCrossAutomationStatus } from "./cbp-cross-client";
import { createClarificationQuestionsService } from "./clarification-questions.service";
import { createVerifiedClassificationsService } from "./verified-classifications.service";
import { createHybridSemanticSearchService } from "./hybrid-semantic-search.service";
import {
  attributesFromEnrichedProfile,
  createProductWebResearchService,
} from "./product-web-research.service";
import { attributesFromProvisionalProfile } from "./product-web-research.auto";
import { createHtsAssignedValidationService } from "./hts-assigned-validation.service";
import { createHtsAutoApprovalService } from "./hts-auto-approval.service";
import { summarizeAutoApprovalBatch } from "./hts-auto-approval";
import { createContinuousLearningService } from "./continuous-learning.service";
import {
  clearHtsEditionIndexCache,
  getHtsEditionIndex,
} from "./hts-edition-index-cache";
import { env } from "../../config";

function parseJsonObject<T extends Record<string, unknown>>(
  raw: string | null | undefined,
  fallback: T,
): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as T)
      : fallback;
  } catch {
    return fallback;
  }
}

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

export function createHtsRecommendationService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;
  const rulingsService = createCbpRulingsService({ database });
  const profileService = createClassificationProfileService({ database });
  const clarificationService = createClarificationQuestionsService({
    database,
  });
  const verifiedService = createVerifiedClassificationsService({ database });
  const hybridSearchService = createHybridSemanticSearchService({ database });
  const webResearchService = createProductWebResearchService({ database });
  const autoApprovalService = createHtsAutoApprovalService({ database });

  async function activeOrSelectedEdition(editionId?: string) {
    if (isPostgresProvider()) {
      if (editionId) {
        const edition = await getHtsEditionPostgres(editionId);
        if (!edition) throw new HttpError(404, "HTS edition not found");
        return edition;
      }
      const active = await getActiveHtsEditionPostgres();
      if (active) return active;
      throw new HttpError(
        409,
        "No active HTS reference edition is available. Import an official USITC dataset first.",
      );
    }
    if (editionId) {
      const rows = await database
        .select()
        .from(htsEditions)
        .where(eq(htsEditions.id, editionId))
        .limit(1);
      if (!rows[0]) throw new HttpError(404, "HTS edition not found");
      return rows[0];
    }
    const active = await database
      .select()
      .from(htsEditions)
      .where(eq(htsEditions.isActive, true))
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    if (active[0]) return active[0];
    throw new HttpError(
      409,
      "No active HTS reference edition is available. Import an official USITC dataset first.",
    );
  }

  async function loadEditionIndex(editionId: string) {
    const index = await getHtsEditionIndex(editionId, { database });
    if (index.rows.length === 0) {
      throw new HttpError(
        409,
        "Selected HTS edition has no imported codes.",
      );
    }
    return index;
  }

  async function loadProduct(productId: string) {
    if (isPostgresProvider()) {
      return loadProductWithShipmentPostgres(productId);
    }
    const rows = await database
      .select({
        product: products,
        shipment: shipments,
      })
      .from(products)
      .innerJoin(shipments, eq(shipments.id, products.shipmentId))
      .where(eq(products.id, productId))
      .limit(1);
    if (!rows[0]) throw new HttpError(404, "Product not found");
    return rows[0];
  }

  async function loadStoredAttributes(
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
    return productClassificationAttributesSchema.parse(
      parseJsonObject(rows[0].attributesJson, {}),
    );
  }

  async function saveAttributes(
    productId: string,
    attributes: ProductClassificationAttributes,
  ) {
    if (isPostgresProvider()) {
      return saveClassificationAttributesPostgres(productId, attributes);
    }
    const now = new Date();
    const existing = await database
      .select()
      .from(productClassificationAttributes)
      .where(eq(productClassificationAttributes.productId, productId))
      .limit(1);
    const merged = {
      ...(existing[0]
        ? parseJsonObject(existing[0].attributesJson, {})
        : {}),
      ...attributes,
    };
    const payload = JSON.stringify(merged);
    if (existing[0]) {
      await database
        .update(productClassificationAttributes)
        .set({ attributesJson: payload, updatedAt: now })
        .where(eq(productClassificationAttributes.productId, productId));
    } else {
      await database.insert(productClassificationAttributes).values({
        productId,
        attributesJson: payload,
        updatedAt: now,
      });
    }
    return productClassificationAttributesSchema.parse(merged);
  }

  async function mapRun(
    runId: string,
  ): Promise<HtsRecommendationRun> {
    const runRecord = isPostgresProvider()
      ? await getRecommendationRunPostgres(runId)
      : (
          await database
            .select()
            .from(htsRecommendationRuns)
            .where(eq(htsRecommendationRuns.id, runId))
            .limit(1)
        )[0];
    if (!runRecord) throw new HttpError(404, "Recommendation run not found");

    let editionLabel = "Unknown HTS edition";
    let sourceUrl = "https://hts.usitc.gov/";
    if (isPostgresProvider()) {
      const edition = runRecord.htsEditionId
        ? await getHtsEditionPostgres(runRecord.htsEditionId)
        : null;
      if (edition) {
        editionLabel = edition.editionLabel;
        sourceUrl = edition.sourceUrl ?? sourceUrl;
      }
    } else {
      const editionRows = runRecord.htsEditionId
        ? await database
            .select()
            .from(htsEditions)
            .where(eq(htsEditions.id, runRecord.htsEditionId))
            .limit(1)
        : [];
      if (editionRows[0]) {
        editionLabel = editionRows[0].editionLabel;
        sourceUrl = editionRows[0].sourceUrl ?? sourceUrl;
      }
    }

    type CandidateCode = {
      id: string;
      htsCode: string;
      description: string;
      classificationLevel: string;
      generalRate: string | null;
      specialRate: string | null;
    };
    type CandidatePair = {
      candidate: {
        id: string;
        hierarchicalDescription: string | null;
        searchRelevanceScore: number;
        candidateLabel: string;
        matchingAttributesJson: string;
        missingAttributesJson: string;
        conflictFlagsJson: string;
        recommendationReason: string;
        reviewStatus: string;
        htsEntryId: string;
      };
      code: CandidateCode;
    };

    let pairs: CandidatePair[] = [];
    if (isPostgresProvider()) {
      const candidateRows = await listRecommendationCandidatesPostgres(runId);
      const codes = await listHtsCodesByIdsPostgres(
        candidateRows.map((row) => row.htsEntryId),
      );
      const codeById = new Map(codes.map((code) => [code.id, code]));
      pairs = candidateRows.flatMap((candidate) => {
        const code = codeById.get(candidate.htsEntryId);
        return code ? [{ candidate, code }] : [];
      });
    } else {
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
        .where(eq(htsRecommendationCandidates.recommendationRunId, runId))
        .orderBy(desc(htsRecommendationCandidates.searchRelevanceScore));
      pairs = joined;
    }

    const mappedCandidates: HtsRecommendationCandidate[] = rankHtsCandidatesByRelevance(
      pairs.map((row) => ({
        id: row.candidate.id,
        recommendationRunId: runId,
        htsEntryId: row.code.id,
        htsCode: row.code.htsCode,
        officialDescription: row.code.description,
        hierarchicalDescription:
          row.candidate.hierarchicalDescription ?? row.code.description,
        classificationLevel: row.code.classificationLevel,
        generalRate: row.code.generalRate,
        specialRate: row.code.specialRate,
        searchRelevanceScore: row.candidate.searchRelevanceScore,
        candidateLabel:
          row.candidate.candidateLabel as HtsRecommendationCandidate["candidateLabel"],
        matchingAttributes: parseJsonArray<string>(
          row.candidate.matchingAttributesJson,
        ),
        missingAttributes: parseJsonArray<string>(
          row.candidate.missingAttributesJson,
        ),
        conflictFlags: parseJsonArray<string>(row.candidate.conflictFlagsJson),
        recommendationReason: row.candidate.recommendationReason,
        reviewStatus:
          row.candidate.reviewStatus as HtsRecommendationCandidate["reviewStatus"],
        officialSourceUrl: sourceUrl,
        editionLabel,
      })),
    );

    const candidates = mappedCandidates.filter(
      (item) => item.candidateLabel !== "weak_unrelated",
    );
    const persistedOther = parseJsonArray<HtsRecommendationCandidate>(
      runRecord.otherResultsJson,
    );
    const otherSearchResults =
      persistedOther.length > 0
        ? persistedOther
        : mappedCandidates.filter(
            (item) => item.candidateLabel === "weak_unrelated",
          );

    const understandingRaw = parseJsonObject<Record<string, unknown>>(
      runRecord.productUnderstandingJson,
      {},
    );
    const productUnderstanding =
      Object.keys(understandingRaw).length > 0
        ? (understandingRaw as unknown as HtsProductUnderstandingView)
        : null;

    return {
      id: runRecord.id,
      productId: runRecord.productId,
      shipmentId: runRecord.shipmentId,
      htsEditionId: runRecord.htsEditionId ?? "",
      htsEditionLabel: editionLabel,
      searchQuery: runRecord.searchQuery,
      inputAttributes: productClassificationAttributesSchema.parse(
        parseJsonObject(runRecord.inputAttributesJson, {}),
      ),
      algorithmVersion: runRecord.algorithmVersion,
      status: runRecord.status as HtsRecommendationRun["status"],
      createdAt: toIso(runRecord.createdAt),
      questions: parseJsonArray(runRecord.questionsJson),
      candidates,
      otherSearchResults,
      productUnderstanding,
      disclaimer: HTS_RECOMMENDATION_DISCLAIMER,
    };
  }

  async function recommendForProduct(
    productId: string,
    rawInput: RequestHtsRecommendationsInput = {},
  ) {
    const input = parseOrThrow(
      requestHtsRecommendationsSchema.safeParse(rawInput),
    );
    const { product, shipment } = await loadProduct(productId);
    const edition = await activeOrSelectedEdition(input.editionId);
    const index = await loadEditionIndex(edition.id);

    const stored = await loadStoredAttributes(productId);
    const enrichedProfile =
      await webResearchService.getLatestConfirmedProfile(productId);
    const provisionalProfile = enrichedProfile
      ? null
      : await webResearchService.getLatestProvisionalProfile(productId);
    const enrichedAttributes = enrichedProfile
      ? attributesFromEnrichedProfile(enrichedProfile, stored)
      : provisionalProfile
        ? attributesFromProvisionalProfile(provisionalProfile, stored)
        : stored;
    // Do not let empty/null UI attributes wipe persisted product name / specs.
    const incoming = input.attributes ?? {};
    const mergedIncoming = Object.fromEntries(
      Object.entries(incoming).filter(([, value]) => {
        if (value == null) return false;
        if (typeof value === "string" && value.trim() === "") return false;
        return true;
      }),
    );
    const productName =
      (typeof incoming.productType === "string" &&
      incoming.productType.trim()
        ? incoming.productType.trim()
        : null) ||
      product.productName?.trim() ||
      enrichedAttributes.productType?.trim() ||
      stored.productType?.trim() ||
      null;

    // Persist only user/document attributes — never auto-write unverified web facts.
    const persistedAttributes = productClassificationAttributesSchema.parse({
      ...stored,
      ...mergedIncoming,
      ...(typeof incoming.productType === "string" &&
      incoming.productType.trim()
        ? { productType: incoming.productType.trim() }
        : {}),
    });
    if (input.attributes) {
      await saveAttributes(productId, persistedAttributes);
    }

    const attributes = productClassificationAttributesSchema.parse({
      ...persistedAttributes,
      ...enrichedAttributes,
      ...mergedIncoming,
      ...(productName ? { productType: productName } : {}),
    });

    // Original invoice description stays primary; enriched facts only append via attributes.
    const primaryDescription = (
      input.description?.trim() ||
      product.description
    ).trim();
    const searchQuery = buildHtsSearchQuery(primaryDescription, attributes, {
      productName,
    });
    if (!searchQuery) {
      throw new HttpError(400, "Product description is required for matching");
    }

    const documentHtsHint =
      extractDocumentHtsHint(attributes, product.sku, product.notes) ??
      (() => {
        const source =
          ("documentHtsCode" in product ? product.documentHtsCode : null) ??
          ("sourceTariffCode" in product ? product.sourceTariffCode : null);
        const digits = String(source ?? "").replace(/\D/g, "");
        return digits.length >= 4 ? digits : null;
      })();
    const clientRefService = createClientHtsReferencesService({ database });
    const clientReference = await clientRefService.findBestMatch({
      companyId: shipment.companyId,
      productName:
        productName ||
        product.productName ||
        product.description ||
        product.sku,
      countryOfOrigin: product.countryOfOrigin,
      productCode: product.sku,
    });
    const clientHtsHint = clientReference?.normalizedReferenceHts ?? null;
    const { createLearningRejectedScopesService } = await import(
      "./learning-rejected-scopes.service"
    );
    const rejectedHtsCodes = await createLearningRejectedScopesService({
      database,
    }).rejectedNormalizedSet({
      companyId: shipment.companyId,
      productName:
        productName ||
        product.productName ||
        product.description ||
        product.sku,
      countryOfOrigin: product.countryOfOrigin,
    });
    const ranked = rankHtsCandidates({
      rows: index.rows,
      byNormalized: index.byNormalized,
      queryText: searchQuery,
      attributes: {
        ...attributes,
        productType: productName ?? attributes.productType ?? null,
      },
      limit: input.limit ?? 15,
      documentHtsHint,
      clientHtsHint,
      rejectedHtsCodes,
    });
    if (clientReference?.sourceLabel) {
      const label = clientReference.sourceLabel;
      for (const candidate of [
        ...ranked.recommended,
        ...ranked.otherSearchResults,
      ]) {
        candidate.matchingAttributes = candidate.matchingAttributes.map((attr) =>
          attr === "client_hts_reference" ? label : attr,
        );
      }
    }
    const { recommended, otherSearchResults, questions, understanding } =
      ranked;

    // Automatic research triggers from weak / ambiguous matching — non-blocking.
    // Skip when a confirmed HTS exists or research already ran / is in flight.
    const hasConfirmedHts = Boolean(product.htsCode?.trim());
    const latestAuto = await webResearchService.getLatestAutoRun(product.id);
    const autoAlreadyHandled = Boolean(
      latestAuto &&
        ["pending", "researching", "completed", "needs_review", "not_configured"].includes(
          latestAuto.status,
        ),
    );
    const credible = recommended.filter(
      (item) =>
        item.candidateLabel === "strong_candidate" ||
        item.candidateLabel === "possible_candidate",
    );
    if (!hasConfirmedHts && !autoAlreadyHandled && !enrichedProfile) {
      if (
        !understanding.identityTokensTrusted ||
        understanding.isKitOrSet ||
        understanding.ambiguities.length > 0
      ) {
        webResearchService.scheduleAutomaticResearchBackground(
          product.id,
          "hts_ambiguous",
        );
      } else if (credible.length === 0) {
        webResearchService.scheduleAutomaticResearchBackground(
          product.id,
          "hts_weak_candidates",
        );
      } else if (understanding.missingCriticalInformation.length > 0) {
        webResearchService.scheduleAutomaticResearchBackground(
          product.id,
          "missing_characteristics",
        );
      }
    }

    // Mark prior completed runs for this product as outdated when characteristics change.
    if (isPostgresProvider()) {
      await markRecommendationRunsOutdatedPostgres(product.id);
    } else {
      await database
        .update(htsRecommendationRuns)
        .set({ status: "outdated" })
        .where(
          and(
            eq(htsRecommendationRuns.productId, product.id),
            eq(htsRecommendationRuns.status, "completed"),
          ),
        );
    }

    const runId = createId();
    const now = new Date();
    const understandingView: HtsProductUnderstandingView = {
      mainProductType: understanding.mainProductType,
      primaryFunction: understanding.primaryFunction,
      intendedUse: understanding.intendedUse,
      targetObject: understanding.targetObject,
      explicitMaterial: understanding.explicitMaterial,
      inferredMaterialPossibilities:
        understanding.inferredMaterialPossibilities,
      categories: understanding.categories,
      missingCriticalInformation: understanding.missingCriticalInformation,
      ambiguities: understanding.ambiguities,
      explicitFacts: understanding.explicitFacts,
      inferredPossibilities: understanding.inferredPossibilities,
      isKitOrSet: understanding.isKitOrSet,
      commercialModifiers: understanding.commercialModifiers,
      keywordRoles: understanding.keywordRoles,
    };

    const otherResultsView: HtsRecommendationCandidate[] =
      otherSearchResults.map((candidate) => ({
        id: `other-${candidate.row.id}`,
        recommendationRunId: runId,
        htsEntryId: candidate.row.id,
        htsCode: candidate.row.htsCode,
        officialDescription: candidate.row.description,
        hierarchicalDescription: candidate.hierarchicalDescription,
        classificationLevel: candidate.row.classificationLevel,
        generalRate: candidate.row.generalRate,
        specialRate: candidate.row.specialRate,
        searchRelevanceScore: candidate.searchRelevanceScore,
        candidateLabel: candidate.candidateLabel,
        matchingAttributes: candidate.matchingAttributes,
        missingAttributes: candidate.missingAttributes,
        conflictFlags: candidate.conflictFlags,
        recommendationReason: candidate.recommendationReason,
        reviewStatus: "suggested",
        officialSourceUrl: edition.sourceUrl ?? "https://hts.usitc.gov/",
        editionLabel: edition.editionLabel,
      }));

    const runPayload = {
      id: runId,
      productId: product.id,
      shipmentId: shipment.id,
      htsEditionId: edition.id,
      searchQuery,
      inputAttributesJson: JSON.stringify(attributes),
      algorithmVersion: HTS_RECOMMENDATION_ALGORITHM_VERSION,
      status: "completed",
      questionsJson: JSON.stringify(questions),
      productUnderstandingJson: JSON.stringify(understandingView),
      otherResultsJson: JSON.stringify(otherResultsView),
      createdAt: now,
    };
    const candidatePayloads = recommended.map((candidate) => ({
      id: createId(),
      recommendationRunId: runId,
      htsEntryId: candidate.row.id,
      searchRelevanceScore: candidate.searchRelevanceScore,
      candidateLabel: candidate.candidateLabel,
      matchingAttributesJson: JSON.stringify(candidate.matchingAttributes),
      missingAttributesJson: JSON.stringify(candidate.missingAttributes),
      conflictFlagsJson: JSON.stringify(candidate.conflictFlags),
      recommendationReason: candidate.recommendationReason,
      reviewStatus: "suggested",
      hierarchicalDescription: candidate.hierarchicalDescription,
      createdAt: now,
    }));

    if (isPostgresProvider()) {
      await insertRecommendationRunPostgres(runPayload);
      await insertRecommendationCandidatesPostgres(candidatePayloads);
    } else {
      await database.insert(htsRecommendationRuns).values(runPayload);
      if (candidatePayloads.length > 0) {
        await database
          .insert(htsRecommendationCandidates)
          .values(candidatePayloads);
      }
    }

    let rulingMatches: Array<{
      ruling: Awaited<
        ReturnType<typeof rulingsService.listAllForMatching>
      >[number];
      match: ReturnType<typeof compareProductToRuling>;
    }> = [];
    try {
      const storedRulings = await rulingsService.listAllForMatching(100);
      rulingMatches = storedRulings
        .map((ruling) => ({
          ruling,
          match: compareProductToRuling({
            understanding,
            attributes,
            ruling: {
              rulingNumber: ruling.rulingNumber,
              productDescription: ruling.productDescription,
              productType: ruling.productType,
              materials: ruling.materials,
              intendedUse: ruling.intendedUse,
              technicalCharacteristics: ruling.technicalCharacteristics,
              htsCode: ruling.htsCode,
              status: ruling.status,
            },
          }),
        }))
        .filter(
          (item) =>
            item.match.similarityLabel !== "not_comparable" ||
            item.match.relevanceScore >= 20,
        )
        .sort((a, b) => b.match.relevanceScore - a.match.relevanceScore)
        .slice(0, 8);
    } catch {
      rulingMatches = [];
    }

    const softPersistSideEffects = async (work: () => Promise<unknown>) => {
      try {
        await work();
      } catch {
        // Evidence/clarification still write SQLite on beta; never fail matching.
      }
    };

    for (const item of rulingMatches.slice(0, 5)) {
      await softPersistSideEffects(() =>
        profileService.recordEvidence({
          productId: product.id,
          recommendationRunId: runId,
          evidenceType: "cbp_ruling",
          sourceReference: item.ruling.officialUrl,
          supportingFacts: item.match.factualSimilarities,
          conflictingFacts: item.match.factualDifferences,
          payload: {
            rulingNumber: item.ruling.rulingNumber,
            htsCode: item.ruling.htsCode,
            similarityLabel: item.match.similarityLabel,
            relevanceExplanation: item.match.relevanceExplanation,
            status: item.ruling.status,
          },
        }),
      );
    }

    const topHierarchy = recommended[0]?.hierarchicalDescription ?? null;
    const griConsiderations = buildGriConsiderations({
      hierarchy: topHierarchy,
      productHints: [
        understanding.mainProductType,
        understanding.primaryFunction,
        understanding.explicitMaterial,
      ].filter((value): value is string => Boolean(value)),
    });
    await softPersistSideEffects(() =>
      profileService.recordEvidence({
        productId: product.id,
        recommendationRunId: runId,
        evidenceType: "gri_consideration",
        sourceReference: "https://hts.usitc.gov/",
        supportingFacts: [
          "GRI framework attached for human legal review — not an automatic determination.",
        ],
        conflictingFacts: [],
        payload: { griConsiderations },
      }),
    );

    if (recommended[0]) {
      await softPersistSideEffects(() =>
        profileService.recordEvidence({
          productId: product.id,
          recommendationRunId: runId,
          evidenceType: "hts_hierarchy",
          sourceReference: "https://hts.usitc.gov/",
          supportingFacts: [
            recommended[0].hierarchicalDescription,
            recommended[0].recommendationReason,
          ],
          conflictingFacts: recommended[0].conflictFlags,
          payload: {
            htsCode: recommended[0].row.htsCode,
            candidateLabel: recommended[0].candidateLabel,
          },
        }),
      );
    }

    const clarificationDrafts =
      clarificationService.generateClarificationQuestions({
        productId: product.id,
        recommendationRunId: runId,
        understanding,
        attributes,
        candidates: recommended,
      });
    let clarificationQuestions: Awaited<
      ReturnType<typeof clarificationService.persistQuestions>
    > = [];
    try {
      clarificationQuestions = await clarificationService.persistQuestions(
        product.id,
        runId,
        clarificationDrafts,
      );
    } catch {
      clarificationQuestions = [];
    }

    let verifiedMatches: Awaited<
      ReturnType<typeof verifiedService.matchForProduct>
    > = { data: [] };
    try {
      verifiedMatches = await verifiedService.matchForProduct({
        companyId: shipment.companyId,
        description: primaryDescription,
        manufacturer: null,
        manufacturerPartNumber: null,
        sku: product.sku,
        material: attributes.material ?? understanding.explicitMaterial,
        primaryFunction:
          attributes.intendedUse ?? understanding.primaryFunction,
        limit: 8,
      });
    } catch {
      verifiedMatches = { data: [] };
    }

    let hybridHits: Awaited<
      ReturnType<typeof hybridSearchService.search>
    >["data"] = [];
    try {
      const hybrid = await hybridSearchService.search({
        query: searchQuery,
        editionId: edition.id,
        limit: 15,
      });
      hybridHits = hybrid.data;

      // Soft boost: annotate matching recommended candidates with hybrid signal
      // without rewriting the base ranking algorithm.
      const hybridByCode = new Map(
        hybridHits.map((hit) => [hit.code.replace(/\D/g, ""), hit]),
      );
      for (const candidate of recommended) {
        const digits = candidate.row.htsCode.replace(/\D/g, "");
        const hit =
          hybridByCode.get(digits) ??
          [...hybridByCode.entries()].find(([key]) =>
            digits.startsWith(key.slice(0, 6)) ||
            key.startsWith(digits.slice(0, 6)),
          )?.[1];
        if (hit && hit.hybridScore >= 0.25) {
          candidate.matchingAttributes = [
            ...candidate.matchingAttributes,
            `hybrid_fts_signal:${hit.hybridScore.toFixed(2)}`,
          ];
          candidate.recommendationReason = `${candidate.recommendationReason} Hybrid retrieval also surfaced this provision (score ${hit.hybridScore.toFixed(2)}; lexical/synonym signal only).`;
        }
      }
    } catch {
      hybridHits = [];
    }

    for (const match of verifiedMatches.data.slice(0, 3)) {
      await softPersistSideEffects(() =>
        profileService.recordEvidence({
          productId: product.id,
          recommendationRunId: runId,
          evidenceType: "user_note",
          sourceReference: `verified_classification:${match.record.id}`,
          supportingFacts: match.similarities,
          conflictingFacts: match.differences,
          payload: {
            confirmedHtsCode: match.record.confirmedHtsCode,
            matchLabel: match.label,
            score: match.score,
            verificationStatus: match.record.verificationStatus,
          },
        }),
      );
    }

    const run = await mapRun(runId);
    const autoApproval = await autoApprovalService.evaluateAfterRecommendation(
      product.id,
      run,
    );
    return {
      data: run,
      autoApproval,
      meta: {
        product: {
          id: product.id,
          sku: product.sku,
          productName: product.productName ?? null,
          description: product.description,
          htsCode: product.htsCode,
          countryOfOrigin: product.countryOfOrigin,
        },
        attributes,
        cbpCrossSearchUrl: CBP_CROSS_SEARCH_URL,
        candidateCount: run.candidates.length,
        otherSearchResultCount: run.otherSearchResults.length,
        crossAutomation: getCrossAutomationStatus(),
        rulingMatches: rulingMatches.map((item) => ({
          rulingNumber: item.ruling.rulingNumber,
          rulingDate: item.ruling.rulingDate,
          productDescription: item.ruling.productDescription,
          htsCode: item.ruling.htsCode,
          status: item.ruling.status,
          officialUrl: item.ruling.officialUrl,
          similarityLabel: item.match.similarityLabel,
          factualSimilarities: item.match.factualSimilarities,
          factualDifferences: item.match.factualDifferences,
          relevanceExplanation: item.match.relevanceExplanation,
          relevanceScore: item.match.relevanceScore,
        })),
        griConsiderations,
        legalNotesMessage:
          "Official legal notes not available locally unless imported into hts_legal_notes.",
        clarificationQuestions,
        verifiedMatches: verifiedMatches.data,
        hybridSearch: {
          method: isPostgresProvider()
            ? "pg_tsvector_synonym_lexical_v1"
            : "hybrid_fts5_synonym_lexical_v1",
          hitCount: hybridHits.length,
          topHits: hybridHits.slice(0, 5).map((hit) => ({
            code: hit.code,
            description: hit.description,
            hybridScore: hit.hybridScore,
            matchReasons: hit.matchReasons,
          })),
        },
        enrichedProductProfile: enrichedProfile,
        provisionalProductProfile: provisionalProfile,
        autoWebResearch: await webResearchService.getLatestAutoRun(product.id),
        webResearchNote: enrichedProfile
          ? "Confirmed enriched product profile applied to matching attributes. Original invoice description was not overwritten. Internet research never auto-approves HTS codes."
          : provisionalProfile
            ? "Provisional web research findings influenced candidate retrieval only. They are unverified and were not written as confirmed attributes or HTS codes."
            : null,
      },
    };
  }

  return {
    recommendForProduct,

    async listForProduct(productId: string) {
      await loadProduct(productId);
      const runs = isPostgresProvider()
        ? await listRecommendationRunsForProductPostgres(productId, 20)
        : await database
            .select()
            .from(htsRecommendationRuns)
            .where(eq(htsRecommendationRuns.productId, productId))
            .orderBy(desc(htsRecommendationRuns.createdAt))
            .limit(20);
      const data = [];
      for (const run of runs) {
        data.push(await mapRun(run.id));
      }
      return { data };
    },

    async getRun(runId: string) {
      return { data: await mapRun(runId) };
    },

    async bulkForShipment(shipmentId: string, rawInput: unknown) {
      const input = parseOrThrow(bulkHtsRecommendationsSchema.safeParse(rawInput ?? {}));
      const productRows = isPostgresProvider()
        ? await (async () => {
            await assertShipmentExistsPostgres(shipmentId);
            return listProductsForShipmentPostgres(shipmentId);
          })()
        : await (async () => {
            const shipmentRows = await database
              .select()
              .from(shipments)
              .where(eq(shipments.id, shipmentId))
              .limit(1);
            if (!shipmentRows[0]) throw new HttpError(404, "Shipment not found");
            return database
              .select()
              .from(products)
              .where(eq(products.shipmentId, shipmentId));
          })();

      const selected =
        input.productIds && input.productIds.length > 0
          ? productRows.filter((row) => input.productIds!.includes(row.id))
          : productRows;

      const summary: HtsBulkRecommendationSummaryRow[] = [];
      const batchStatuses: Array<
        | "auto_approved"
        | "needs_review"
        | "missing_original_hts"
        | "validation_error"
        | "manual_preserved"
        | "obsolete_hts"
        | "invalid_hts"
        | "hts_check_failed"
      > = [];
      for (const product of selected) {
        try {
          const result = await recommendForProduct(product.id, {
            limit: input.limitPerProduct ?? 8,
            editionId: input.editionId,
          });
          const top = result.data.candidates[0] ?? null;
          const approvalStatus = result.autoApproval?.validationStatus;
          batchStatuses.push(
            approvalStatus === "auto_approved" ||
              approvalStatus === "missing_original_hts" ||
              approvalStatus === "validation_error" ||
              approvalStatus === "manual_preserved" ||
              approvalStatus === "needs_review" ||
              approvalStatus === "obsolete_hts" ||
              approvalStatus === "invalid_hts" ||
              approvalStatus === "hts_check_failed"
              ? approvalStatus
              : "needs_review",
          );
          summary.push({
            productId: product.id,
            sku: product.sku,
            description: product.description,
            currentHtsCode: product.htsCode,
            recommendationRunId: result.data.id,
            topSuggestedHtsCode: top?.htsCode ?? null,
            additionalCandidateCount: Math.max(
              0,
              result.data.candidates.length - (top ? 1 : 0),
            ),
            matchingStatus: "completed",
            requiresAdditionalInformation:
              result.data.questions.length > 0 ||
              result.data.candidates.some(
                (item) => item.candidateLabel === "requires_more_information",
              ),
            autoApprovalStatus: approvalStatus ?? null,
          });
        } catch {
          batchStatuses.push("validation_error");
          summary.push({
            productId: product.id,
            sku: product.sku,
            description: product.description,
            currentHtsCode: product.htsCode,
            recommendationRunId: null,
            topSuggestedHtsCode: null,
            additionalCandidateCount: 0,
            matchingStatus: "failed",
            requiresAdditionalInformation: true,
            autoApprovalStatus: null,
          });
        }
      }

      return {
        data: {
          shipmentId,
          algorithmVersion: HTS_RECOMMENDATION_ALGORITHM_VERSION,
          disclaimer: HTS_RECOMMENDATION_DISCLAIMER,
          rows: summary,
          autoApprovalSummary: summarizeAutoApprovalBatch(batchStatuses),
        },
      };
    },

    async confirmCandidate(productId: string, rawInput: unknown) {
      const input = parseOrThrow(
        confirmHtsRecommendationSchema.safeParse(rawInput),
      );
      const { product, shipment } = await loadProduct(productId);
      const run = await mapRun(input.recommendationRunId);
      if (run.productId !== productId) {
        throw new HttpError(400, "Recommendation run does not belong to product");
      }
      const candidate = run.candidates.find((item) => item.id === input.candidateId);
      if (!candidate) {
        throw new HttpError(404, "Recommendation candidate not found");
      }
      if (candidate.htsCode !== input.selectedHtsCode) {
        throw new HttpError(
          400,
          "selectedHtsCode must match the chosen candidate code",
        );
      }

      if (isPostgresProvider()) {
        await updateRecommendationCandidateReviewPostgres(
          candidate.id,
          "selected",
          run.id,
        );
      } else {
        await database
          .update(htsRecommendationCandidates)
          .set({ reviewStatus: "selected" })
          .where(
            and(
              eq(htsRecommendationCandidates.recommendationRunId, run.id),
              eq(htsRecommendationCandidates.id, candidate.id),
            ),
          );
      }

      let exactMatch: Parameters<
        typeof validateHtsCodeAgainstReference
      >[0]["exactMatch"] = null;
      if (isPostgresProvider()) {
        const edition = await getHtsEditionPostgres(run.htsEditionId);
        const code = await getHtsCodeByIdPostgres(candidate.htsEntryId);
        if (edition && code) {
          exactMatch = {
            id: code.id,
            editionId: run.htsEditionId,
            htsCode: code.htsCode,
            normalizedCode: code.normalizedCode,
            parentCode: code.parentCode ?? null,
            statisticalSuffix: null,
            description: code.description,
            indent: null,
            classificationLevel: code.classificationLevel as
              | "chapter"
              | "heading"
              | "subheading"
              | "tariff_line"
              | "statistical"
              | "other",
            unitOfQuantity: null,
            generalRate: code.generalRate,
            specialRate: code.specialRate,
            column2Rate: null,
            quotaQuantity: null,
            additionalDuties: null,
            editionLabel: edition.editionLabel,
            source: edition.source,
            publicationDate: edition.publicationDate ?? null,
            effectiveFrom: edition.effectiveFrom,
            effectiveTo: edition.effectiveTo,
          };
        }
      } else {
        const editionRows = await database
          .select()
          .from(htsEditions)
          .where(eq(htsEditions.id, run.htsEditionId))
          .limit(1);
        const edition = editionRows[0] ?? null;
        const codeRows = await database
          .select()
          .from(htsCodes)
          .where(eq(htsCodes.id, candidate.htsEntryId))
          .limit(1);
        const code = codeRows[0] ?? null;
        if (edition && code) {
          exactMatch = {
            id: code.id,
            editionId: code.editionId,
            htsCode: code.htsCode,
            normalizedCode: code.normalizedCode,
            parentCode: code.parentCode ?? null,
            statisticalSuffix: code.statisticalSuffix ?? null,
            description: code.description,
            indent: code.indent,
            classificationLevel: code.classificationLevel as
              | "chapter"
              | "heading"
              | "subheading"
              | "tariff_line"
              | "statistical"
              | "other",
            unitOfQuantity: code.unitOfQuantity,
            generalRate: code.generalRate,
            specialRate: code.specialRate,
            column2Rate: code.column2Rate,
            quotaQuantity: code.quotaQuantity,
            additionalDuties: code.additionalDuties,
            editionLabel: edition.editionLabel,
            source: edition.source,
            publicationDate: edition.publicationDate ?? null,
            effectiveFrom: edition.effectiveFrom,
            effectiveTo: edition.effectiveTo,
          };
        }
      }
      const validation = validateHtsCodeAgainstReference({
        htsCode: input.selectedHtsCode,
        productDescription: product.description,
        referenceDataAvailable: Boolean(exactMatch),
        exactMatch,
      });

      const notesParts = [
        input.reviewNotes?.trim() || null,
        `Selected from recommendation run ${run.id} (${run.algorithmVersion}).`,
        `Search Relevance Score: ${candidate.searchRelevanceScore}.`,
      ];
      if (input.cbpRulingNumbers?.length) {
        notesParts.push(
          `CBP ruling refs (user-supplied): ${input.cbpRulingNumbers.join(", ")}.`,
        );
      }
      if (input.cbpRulingUrls?.length) {
        notesParts.push(
          `CBP ruling URLs (user-supplied): ${input.cbpRulingUrls.join(", ")}.`,
        );
      }
      notesParts.push(`CROSS research: ${CBP_CROSS_SEARCH_URL}`);

      const reviewId = createId();
      const now = new Date();
      const reviewStatus = input.applyToProduct === true ? "confirmed" : "draft";
      if (isPostgresProvider()) {
        await insertHtsClassificationReviewPostgres({
          id: reviewId,
          productId: product.id,
          shipmentId: shipment.id,
          originalHtsCode: product.htsCode,
          selectedHtsCode: input.selectedHtsCode,
          validationStatus: validation.status,
          reviewStatus,
          reviewNotes: notesParts.filter(Boolean).join(" "),
          flaggedForAdditionalReview: false,
          referenceEditionId: run.htsEditionId || null,
          referenceEditionLabel: run.htsEditionLabel,
          confirmedAt: input.applyToProduct === true ? now : null,
          reviewerIdentifier: null,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        try {
          await database.insert(htsClassificationReviews).values({
            id: reviewId,
            productId: product.id,
            shipmentId: shipment.id,
            originalHtsCode: product.htsCode,
            selectedHtsCode: input.selectedHtsCode,
            validationStatus: validation.status,
            reviewStatus,
            reviewNotes: notesParts.filter(Boolean).join(" "),
            flaggedForAdditionalReview: false,
            referenceEditionId: run.htsEditionId || null,
            referenceEditionLabel: run.htsEditionLabel,
            confirmedAt: input.applyToProduct === true ? now : null,
            reviewerIdentifier: null,
            createdAt: now,
            updatedAt: now,
          });
        } catch {
          // Local SQLite path may lack migration; confirmation must still succeed.
        }
      }

      let verifiedClassificationId: string | null = null;
      if (input.applyToProduct === true) {
        const previousHts = product.htsCode?.trim() || null;
        if (isPostgresProvider()) {
          await updateProductHtsCodePostgres(
            product.id,
            input.selectedHtsCode,
            now,
          );
        } else {
          await database
            .update(products)
            .set({
              htsCode: input.selectedHtsCode,
              updatedAt: now,
            })
            .where(eq(products.id, product.id));
        }
        if (isPostgresProvider()) {
          await updateRecommendationCandidateReviewPostgres(
            candidate.id,
            "confirmed",
          );
        } else {
          await database
            .update(htsRecommendationCandidates)
            .set({ reviewStatus: "confirmed" })
            .where(eq(htsRecommendationCandidates.id, candidate.id));
        }
        if (
          previousHts &&
          previousHts !== input.selectedHtsCode.trim()
        ) {
          if (isPostgresProvider()) {
            await markDutyEstimatesStaleForProductPostgres(
              product.id,
              now.getTime(),
            );
          } else {
            await database
              .update(dutyEstimates)
              .set({
                isStale: true,
                calculationStatus: "stale",
                updatedAt: now,
              })
              .where(
                and(
                  eq(dutyEstimates.productId, product.id),
                  eq(dutyEstimates.isStale, false),
                ),
              );
          }
        }
        try {
          await createProductComplianceScreeningService({
            database,
          }).screenProduct(product.id);
        } catch {
          // Advisory screening only.
        }
        createHtsAssignedValidationService({
          database,
        }).scheduleValidationBackground(product.id);
        await autoApprovalService.markManualApproval(product.id);

        const rejectedHtsCodes = run.candidates
          .filter((item) => item.id !== candidate.id)
          .map((item) => item.htsCode)
          .slice(0, 20);
        void createContinuousLearningService({ database })
          .captureManualHtsConfirmation({
            companyId: shipment.companyId,
            shipmentId: shipment.id,
            productId: product.id,
            productName:
              product.productName || product.description || product.sku,
            countryOfOrigin: product.countryOfOrigin,
            productCode: product.sku,
            documentHtsCode:
              ("documentHtsCode" in product
                ? (product.documentHtsCode as string | null | undefined)
                : null) ?? null,
            htsBefore: previousHts,
            htsAfter: input.selectedHtsCode,
            recommendationRunId: run.id,
            rejectedHtsCodes,
          })
          .catch(() => undefined);

        if (
          input.saveToVerifiedLibrary === true &&
          input.importToken &&
          input.importToken === env.htsImportToken
        ) {
          const attrs = await loadStoredAttributes(productId);
          const saved = await verifiedService.createFromApproved({
            companyId: shipment.companyId,
            productId: product.id,
            originalDescription: product.description,
            sku: product.sku,
            material: attrs.material ?? null,
            primaryFunction: attrs.intendedUse ?? null,
            intendedUse: attrs.intendedUse ?? null,
            confirmedHtsCode: input.selectedHtsCode,
            htsEditionId: run.htsEditionId || null,
            classificationExplanation:
              input.reviewNotes ??
              "Saved from explicit human confirmation in ClearEntry.",
            supportingEvidenceJson: JSON.stringify([
              {
                type: "human_confirmation",
                recommendationRunId: run.id,
                candidateId: candidate.id,
              },
            ]),
            importToken: input.importToken,
          });
          verifiedClassificationId = saved.data.id;
        }
      }

      return {
        data: {
          reviewId,
          productId: product.id,
          selectedHtsCode: input.selectedHtsCode,
          appliedToProduct: input.applyToProduct === true,
          validationStatus: validation.status,
          recommendationRunId: run.id,
          candidateId: candidate.id,
          verifiedClassificationId,
        },
        meta: {
          disclaimer: HTS_RECOMMENDATION_DISCLAIMER,
          cbpCrossSearchUrl: CBP_CROSS_SEARCH_URL,
        },
      };
    },

    async updateProductAttributes(productId: string, rawInput: unknown) {
      await loadProduct(productId);
      const attributes = parseOrThrow(
        productClassificationAttributesSchema.safeParse(rawInput ?? {}),
      );
      const saved = await saveAttributes(productId, attributes);
      const { scheduleProductClassificationAfterSave } = await import(
        "./hts-import-classification"
      );
      await scheduleProductClassificationAfterSave(productId, database, {
        force: true,
      });
      try {
        await createProductComplianceScreeningService({
          database,
        }).screenProduct(productId);
      } catch {
        // Advisory compliance refresh must not block attribute saves.
      }
      return { data: { productId, attributes: saved } };
    },

    /** Test helper */
    clearIndexCache() {
      clearHtsEditionIndexCache();
    },
  };
}

export const htsRecommendationService = createHtsRecommendationService();
