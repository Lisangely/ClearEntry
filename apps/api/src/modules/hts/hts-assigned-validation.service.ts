import {
  HTS_ASSIGNED_VALIDATION_ALGORITHM_VERSION,
  formatHtsCodeDisplay,
  htsAssignedValidationDecisionInputSchema,
  productClassificationAttributesSchema,
  type HtsAssignedAlternative,
  type HtsAssignedValidationBulkSummary,
  type HtsAssignedValidationResult,
  type ProductClassificationAttributes,
} from "@clearentry/shared";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  dutyEstimates,
  htsAssignedCodeValidations,
  htsCodes,
  htsEditions,
  productClassificationAttributes,
  productEnrichedProfiles,
  products,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import { refineAssignedValidationWithTopCandidate } from "./hts-assigned-confirmation";
import { evaluateAssignedHtsCompatibility } from "./hts-assigned-compatibility";
import {
  buildHtsIndexRow,
  buildHtsSearchQuery,
  extractDocumentHtsHint,
  rankHtsCandidates,
  reconstructHierarchy,
  type HtsIndexRow,
} from "./hts-matching";
import {
  getActiveHtsEditionPostgres,
  getHtsEditionPostgres,
  listHtsCodeIndexRowsPostgres,
} from "./hts.postgres";
import {
  getAssignedValidationForProductPostgres,
  loadClassificationAttributesPostgres,
  loadProductWithShipmentPostgres,
  upsertAssignedValidationPostgres,
} from "./hts-recommendation.postgres";

const editionIndexCache = new Map<
  string,
  {
    rows: HtsIndexRow[];
    byNormalized: Map<string, HtsIndexRow>;
    builtAt: number;
  }
>();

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

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function mapRow(
  row: typeof htsAssignedCodeValidations.$inferSelect,
): HtsAssignedValidationResult {
  let alternatives: HtsAssignedAlternative[] = [];
  try {
    const parsed = JSON.parse(row.alternativesJson) as unknown;
    alternatives = Array.isArray(parsed)
      ? (parsed as HtsAssignedAlternative[])
      : [];
  } catch {
    alternatives = [];
  }

  return {
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    submittedHtsCode: row.submittedHtsCode,
    normalizedSubmittedCode: row.normalizedSubmittedCode,
    officialDescription: row.officialDescription,
    hierarchyPath: row.hierarchyPath,
    status: row.status as HtsAssignedValidationResult["status"],
    explanation: row.explanation,
    supportingEvidence: parseJsonArray(row.supportingEvidenceJson),
    conflictingCharacteristics: parseJsonArray(
      row.conflictingCharacteristicsJson,
    ),
    missingInformation: parseJsonArray(row.missingInformationJson),
    officialSources: parseJsonArray(row.officialSourcesJson),
    codeKind: (row.codeKind as HtsAssignedValidationResult["codeKind"]) ?? null,
    existsInEdition: Boolean(row.existsInEdition),
    isCompleteStatistical: Boolean(row.isCompleteStatistical),
    alternatives,
    documentHtsCode: row.documentHtsCode,
    htsEditionId: row.htsEditionId,
    htsEditionLabel: row.htsEditionLabel,
    importDate: row.importDate,
    algorithmVersion: row.algorithmVersion,
    decision: row.decision as HtsAssignedValidationResult["decision"],
    decisionNotes: row.decisionNotes,
    selectedAlternativeCode: row.selectedAlternativeCode,
    validatedAt: toIso(row.validatedAt),
    updatedAt: toIso(row.updatedAt),
  };
}

export function createHtsAssignedValidationService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  async function activeEdition(editionId?: string) {
    if (isPostgresProvider()) {
      if (editionId) {
        const edition = await getHtsEditionPostgres(editionId);
        if (!edition) throw new HttpError(404, "HTS edition not found");
        return edition;
      }
      const active = await getActiveHtsEditionPostgres();
      if (!active) {
        throw new HttpError(
          409,
          "No active HTS reference edition is available. Import an official USITC dataset first.",
        );
      }
      return active;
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
    if (!active[0]) {
      throw new HttpError(
        409,
        "No active HTS reference edition is available. Import an official USITC dataset first.",
      );
    }
    return active[0];
  }

  async function loadEditionIndex(editionId: string) {
    const cached = editionIndexCache.get(editionId);
    if (cached && Date.now() - cached.builtAt < 10 * 60_000) return cached;
    const codeRows = isPostgresProvider()
      ? await listHtsCodeIndexRowsPostgres(editionId)
      : await database
          .select()
          .from(htsCodes)
          .where(eq(htsCodes.editionId, editionId));
    const rows = codeRows.map((row) =>
      buildHtsIndexRow({
        id: row.id,
        htsCode: row.htsCode,
        normalizedCode: row.normalizedCode,
        parentCode: row.parentCode ?? null,
        description: row.description,
        classificationLevel: row.classificationLevel,
        generalRate: row.generalRate,
        specialRate: row.specialRate,
      }),
    );
    const byNormalized = new Map(rows.map((row) => [row.normalizedCode, row]));
    const packed = { rows, byNormalized, builtAt: Date.now() };
    editionIndexCache.set(editionId, packed);
    return packed;
  }

  async function loadAttributes(productId: string) {
    if (isPostgresProvider()) {
      return loadClassificationAttributesPostgres(productId);
    }
    const rows = await database
      .select()
      .from(productClassificationAttributes)
      .where(eq(productClassificationAttributes.productId, productId))
      .limit(1);
    if (!rows[0]) return {} as ProductClassificationAttributes;
    return productClassificationAttributesSchema.parse(
      parseJsonObject(rows[0].attributesJson),
    );
  }

  async function loadEnrichedHints(productId: string) {
    const rows = await database
      .select()
      .from(productEnrichedProfiles)
      .where(
        and(
          eq(productEnrichedProfiles.productId, productId),
          eq(productEnrichedProfiles.status, "confirmed"),
        ),
      )
      .limit(1);
    const row = rows[0];
    if (!row) return {};
    return {
      productType: row.productType?.trim() || undefined,
      material: row.material?.trim() || undefined,
      technicalSpecs: row.technicalCharacteristics?.trim() || undefined,
      intendedUse: row.intendedUse?.trim() || undefined,
    };
  }

  function buildAlternatives(input: {
    compatibility: ReturnType<typeof evaluateAssignedHtsCompatibility>;
    index: { rows: HtsIndexRow[]; byNormalized: Map<string, HtsIndexRow> };
    attributes: ProductClassificationAttributes;
    productName: string | null;
    description: string;
    submittedNormalized: string | null;
  }): HtsAssignedAlternative[] {
    if (
      input.compatibility.status === "plausible_review_required" ||
      input.compatibility.status === "insufficient_information"
    ) {
      // Still allow alternatives when insufficient info, but only if ranking finds credible ones.
    }
    if (input.compatibility.status === "invalid_not_found" && !input.submittedNormalized) {
      return [];
    }

    const query = buildHtsSearchQuery(input.description, input.attributes, {
      productName: input.productName,
    });
    if (!query) return [];

    const ranked = rankHtsCandidates({
      rows: input.index.rows,
      byNormalized: input.index.byNormalized,
      queryText: query,
      attributes: {
        ...input.attributes,
        productType: input.productName ?? input.attributes.productType ?? null,
      },
      limit: 8,
      documentHtsHint: extractDocumentHtsHint(input.attributes),
    });

    const alternatives: HtsAssignedAlternative[] = [];
    for (const candidate of ranked.recommended) {
      if (
        input.submittedNormalized &&
        candidate.row.normalizedCode === input.submittedNormalized
      ) {
        continue;
      }
      if (
        candidate.candidateLabel === "weak_unrelated" ||
        candidate.candidateLabel === "potentially_inconsistent"
      ) {
        continue;
      }
      alternatives.push({
        htsCode: candidate.row.htsCode,
        normalizedCode: candidate.row.normalizedCode,
        description: candidate.row.description,
        hierarchyPath: reconstructHierarchy(
          candidate.row,
          input.index.byNormalized,
        ),
        whyMoreAppropriate: candidate.recommendationReason,
        supportingCharacteristics: candidate.matchingAttributes ?? [],
        conflictingCharacteristics: [],
        legalReferences: [],
        missingFacts: ranked.understanding.missingCriticalInformation.slice(0, 5),
        searchRelevanceScore: candidate.searchRelevanceScore ?? null,
      });
      if (alternatives.length >= 5) break;
    }
    return alternatives;
  }

  async function persistValidation(input: {
    productId: string;
    shipmentId: string;
    submittedHtsCode: string;
    compatibility: ReturnType<typeof evaluateAssignedHtsCompatibility>;
    refinement: ReturnType<typeof refineAssignedValidationWithTopCandidate>;
    alternatives: HtsAssignedAlternative[];
    documentHtsCode: string | null;
    edition: { id: string; editionLabel: string };
    importDate?: string | null;
    preserveDecision?: {
      decision: string;
      decisionNotes: string | null;
      selectedAlternativeCode: string | null;
    };
  }) {
    const now = new Date();
    const existing = isPostgresProvider()
      ? await getAssignedValidationForProductPostgres(input.productId)
      : (
          await database
            .select()
            .from(htsAssignedCodeValidations)
            .where(eq(htsAssignedCodeValidations.productId, input.productId))
            .limit(1)
        )[0];

    const keepDecision = Boolean(
      existing &&
        existing.decision !== "pending" &&
        existing.submittedHtsCode === input.submittedHtsCode,
    );
    const decision = keepDecision
      ? existing!.decision
      : input.preserveDecision?.decision ?? "pending";
    const decisionNotes = keepDecision
      ? existing!.decisionNotes
      : input.preserveDecision?.decisionNotes ?? null;
    const selectedAlternativeCode = keepDecision
      ? existing!.selectedAlternativeCode
      : input.preserveDecision?.selectedAlternativeCode ?? null;

    const payload = {
      submittedHtsCode: input.submittedHtsCode,
      normalizedSubmittedCode: input.compatibility.normalizedSubmittedCode,
      officialDescription: input.compatibility.officialDescription,
      hierarchyPath: input.compatibility.hierarchyPath,
      status: input.refinement.status,
      explanation: input.refinement.explanation,
      supportingEvidenceJson: JSON.stringify(
        input.refinement.supportingEvidence,
      ),
      conflictingCharacteristicsJson: JSON.stringify(
        input.refinement.conflictingCharacteristics,
      ),
      missingInformationJson: JSON.stringify(
        input.refinement.missingInformation,
      ),
      officialSourcesJson: JSON.stringify(input.compatibility.officialSources),
      codeKind: input.compatibility.codeKind,
      existsInEdition: input.compatibility.existsInEdition,
      isCompleteStatistical: input.compatibility.isCompleteStatistical,
      alternativesJson: JSON.stringify(input.alternatives),
      documentHtsCode: input.documentHtsCode,
      htsEditionId: input.edition.id,
      htsEditionLabel: input.edition.editionLabel,
      importDate: input.importDate ?? null,
      algorithmVersion: HTS_ASSIGNED_VALIDATION_ALGORITHM_VERSION,
      decision,
      decisionNotes,
      selectedAlternativeCode,
      validatedAt: now,
      updatedAt: now,
    };

    if (isPostgresProvider()) {
      const saved = await upsertAssignedValidationPostgres({
        id: existing?.id ?? createId(),
        productId: input.productId,
        shipmentId: input.shipmentId,
        ...payload,
      });
      return mapRow(saved);
    }

    if (existing) {
      await database
        .update(htsAssignedCodeValidations)
        .set(payload)
        .where(eq(htsAssignedCodeValidations.id, existing.id));
      const updated = await database
        .select()
        .from(htsAssignedCodeValidations)
        .where(eq(htsAssignedCodeValidations.id, existing.id))
        .limit(1);
      return mapRow(updated[0]!);
    }

    const id = createId();
    await database.insert(htsAssignedCodeValidations).values({
      id,
      productId: input.productId,
      shipmentId: input.shipmentId,
      ...payload,
    });
    const created = await database
      .select()
      .from(htsAssignedCodeValidations)
      .where(eq(htsAssignedCodeValidations.id, id))
      .limit(1);
    return mapRow(created[0]!);
  }

  async function validateProduct(
    productId: string,
    options?: { editionId?: string; forceAlternatives?: boolean },
  ) {
    const row = isPostgresProvider()
      ? await loadProductWithShipmentPostgres(productId)
      : (
          await database
            .select({ product: products, shipment: shipments })
            .from(products)
            .innerJoin(shipments, eq(shipments.id, products.shipmentId))
            .where(eq(products.id, productId))
            .limit(1)
        )[0];
    if (!row) throw new HttpError(404, "Product not found");

    const edition = await activeEdition(options?.editionId);
    const index = await loadEditionIndex(edition.id);
    const attributes = await loadAttributes(productId);
    const enriched = await loadEnrichedHints(productId);
    const mergedAttributes: ProductClassificationAttributes = {
      ...enriched,
      ...attributes,
      productType:
        attributes.productType ??
        enriched.productType ??
        row.product.productName ??
        null,
      material: attributes.material ?? enriched.material ?? null,
      technicalSpecs:
        attributes.technicalSpecs ?? enriched.technicalSpecs ?? null,
      intendedUse: attributes.intendedUse ?? enriched.intendedUse ?? null,
    };

    const documentHint =
      extractDocumentHtsHint(
        mergedAttributes,
        row.product.sku,
        row.product.notes,
      ) ??
      (() => {
        const source =
          row.product.documentHtsCode ??
          ("sourceTariffCode" in row.product
            ? (row.product.sourceTariffCode as string | null)
            : null);
        const digits = String(source ?? "").replace(/\D/g, "");
        return digits.length >= 4 ? digits : null;
      })();
    const preservedDocumentHts =
      row.product.documentHtsCode?.trim() ||
      ("sourceTariffCode" in row.product
        ? String(row.product.sourceTariffCode ?? "").trim()
        : "") ||
      null;
    const documentHtsCode =
      preservedDocumentHts ||
      (documentHint ? formatHtsCodeDisplay(documentHint) : null);
    // Prefer the current product HTS; otherwise validate the preserved document HTS
    // without applying it to the product.
    const submitted =
      row.product.htsCode?.trim() ||
      documentHtsCode?.trim() ||
      "";
    if (!submitted) {
      await database
        .delete(htsAssignedCodeValidations)
        .where(eq(htsAssignedCodeValidations.productId, productId));
      throw new HttpError(400, "Product has no HTS code to validate");
    }

    const compatibility = evaluateAssignedHtsCompatibility({
      productName: row.product.productName,
      description: row.product.description,
      material: mergedAttributes.material ?? null,
      intendedUse: mergedAttributes.intendedUse ?? null,
      technicalSpecs: mergedAttributes.technicalSpecs ?? null,
      submittedHtsCode: submitted,
      byNormalized: index.byNormalized,
    });

    const query = buildHtsSearchQuery(
      row.product.description,
      mergedAttributes,
      { productName: row.product.productName },
    );
    const ranked = query
      ? rankHtsCandidates({
          rows: index.rows,
          byNormalized: index.byNormalized,
          queryText: query,
          attributes: {
            ...mergedAttributes,
            productType:
              row.product.productName ?? mergedAttributes.productType ?? null,
          },
          limit: 8,
          documentHtsHint: documentHint,
        })
      : { recommended: [] as ReturnType<typeof rankHtsCandidates>["recommended"] };

    const topCredible = ranked.recommended.filter(
      (candidate) =>
        candidate.candidateLabel === "strong_candidate" ||
        candidate.candidateLabel === "possible_candidate",
    );

    const refinement = refineAssignedValidationWithTopCandidate({
      compatibility,
      topCredible,
    });

    const shouldSuggestAlternatives =
      options?.forceAlternatives === true ||
      refinement.status === "potential_mismatch" ||
      refinement.status === "invalid_not_found" ||
      refinement.status === "outdated_code" ||
      refinement.status === "manual_review_required" ||
      refinement.status === "insufficient_information" ||
      refinement.status === "plausible_review_required";

    const alternatives =
      refinement.status === "appears_appropriate"
        ? []
        : shouldSuggestAlternatives
          ? buildAlternatives({
              compatibility,
              index,
              attributes: mergedAttributes,
              productName: row.product.productName,
              description: row.product.description,
              submittedNormalized: compatibility.normalizedSubmittedCode,
            })
          : [];

    const saved = await persistValidation({
      productId: row.product.id,
      shipmentId: row.product.shipmentId,
      submittedHtsCode: submitted,
      compatibility,
      refinement,
      alternatives,
      documentHtsCode,
      edition: {
        id: edition.id,
        editionLabel: edition.editionLabel,
      },
      importDate: (() => {
        const arrival =
          "estimatedArrival" in row.shipment
            ? (row.shipment as { estimatedArrival?: Date | string | null })
                .estimatedArrival
            : null;
        return arrival ? toIso(arrival).slice(0, 10) : null;
      })(),
    });
    try {
      const { createHtsAutoApprovalService } = await import(
        "./hts-auto-approval.service"
      );
      await createHtsAutoApprovalService({ database }).evaluateIfCompletedRecommendationExists(
        productId,
      );
    } catch {
      // Auto-approval must not fail assigned validation.
    }
    return saved;
  }

  return {
    validateProduct,

    async getForProduct(productId: string) {
      if (isPostgresProvider()) {
        const row = await getAssignedValidationForProductPostgres(productId);
        return { data: row ? mapRow(row) : null };
      }
      const rows = await database
        .select()
        .from(htsAssignedCodeValidations)
        .where(eq(htsAssignedCodeValidations.productId, productId))
        .limit(1);
      return { data: rows[0] ? mapRow(rows[0]) : null };
    },

    async validateOrGet(productId: string) {
      const existing = await this.getForProduct(productId);
      if (existing.data) return { data: existing.data };
      try {
        const data = await validateProduct(productId);
        return { data };
      } catch (error) {
        if (error instanceof HttpError && error.status === 400) {
          return { data: null };
        }
        throw error;
      }
    },

    scheduleValidationBackground(productId: string) {
      queueMicrotask(() => {
        void validateProduct(productId).catch(() => undefined);
      });
    },

    async validateShipment(shipmentId: string) {
      const shipmentRows = await database
        .select({ id: shipments.id })
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .limit(1);
      if (!shipmentRows[0]) throw new HttpError(404, "Shipment not found");

      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.shipmentId, shipmentId));

      const productIds = productRows.map((product) => product.id);
      const attrRows =
        productIds.length === 0
          ? []
          : await database
              .select()
              .from(productClassificationAttributes)
              .where(
                inArray(productClassificationAttributes.productId, productIds),
              );
      const attrsByProduct = new Map(
        attrRows.map((row) => [row.productId, row]),
      );

      const withCodes = productRows.filter((product) => {
        if (product.htsCode?.trim()) return true;
        if (product.documentHtsCode?.trim() || product.sourceTariffCode?.trim()) {
          return true;
        }
        const attrs = attrsByProduct.get(product.id);
        if (!attrs) return false;
        try {
          const parsed = parseJsonObject(attrs.attributesJson);
          return Boolean(extractDocumentHtsHint(parsed as ProductClassificationAttributes));
        } catch {
          return false;
        }
      });
      const results: HtsAssignedValidationResult[] = [];
      for (const product of withCodes) {
        try {
          results.push(await validateProduct(product.id));
        } catch {
          // Skip products that cannot validate (e.g. missing edition mid-run).
        }
      }

      const summary: HtsAssignedValidationBulkSummary = {
        totalProducts: productRows.length,
        productsWithHtsCodes: withCodes.length,
        appearsAppropriate: results.filter(
          (row) => row.status === "appears_appropriate",
        ).length,
        plausibleReviewRequired: results.filter(
          (row) => row.status === "plausible_review_required",
        ).length,
        potentialMismatches: results.filter(
          (row) => row.status === "potential_mismatch",
        ).length,
        invalidOrOutdated: results.filter(
          (row) =>
            row.status === "invalid_not_found" ||
            row.status === "outdated_code",
        ).length,
        needsMoreInformation: results.filter(
          (row) => row.status === "insufficient_information",
        ).length,
        manualReviewRequired: results.filter(
          (row) => row.status === "manual_review_required",
        ).length,
        notYetValidated: Math.max(0, withCodes.length - results.length),
        results,
      };

      return { data: summary };
    },

    async listForShipment(shipmentId: string) {
      const rows = await database
        .select()
        .from(htsAssignedCodeValidations)
        .where(eq(htsAssignedCodeValidations.shipmentId, shipmentId));
      return { data: rows.map(mapRow) };
    },

    async listForProductIds(productIds: string[]) {
      if (productIds.length === 0) return { data: [] as HtsAssignedValidationResult[] };
      const rows = await database
        .select()
        .from(htsAssignedCodeValidations)
        .where(inArray(htsAssignedCodeValidations.productId, productIds));
      return { data: rows.map(mapRow) };
    },

    async recordDecision(productId: string, rawInput: unknown) {
      const input = parseOrThrow(
        htsAssignedValidationDecisionInputSchema.safeParse(rawInput),
      );
      const existing = await database
        .select()
        .from(htsAssignedCodeValidations)
        .where(eq(htsAssignedCodeValidations.productId, productId))
        .limit(1);
      if (!existing[0]) {
        throw new HttpError(404, "No HTS validation result found for product");
      }

      const now = new Date();
      await database
        .update(htsAssignedCodeValidations)
        .set({
          decision: input.decision,
          decisionNotes: input.decisionNotes ?? null,
          selectedAlternativeCode: input.selectedAlternativeCode ?? null,
          updatedAt: now,
        })
        .where(eq(htsAssignedCodeValidations.id, existing[0].id));

      if (
        input.applySelectedCodeToProduct === true &&
        input.decision === "select_alternative" &&
        input.selectedAlternativeCode?.trim()
      ) {
        const previousCode = (
          await database
            .select({ htsCode: products.htsCode })
            .from(products)
            .where(eq(products.id, productId))
            .limit(1)
        )[0]?.htsCode;
        const nextCode = input.selectedAlternativeCode.trim();
        // Explicit confirmation only — never silent overwrite.
        await database
          .update(products)
          .set({
            htsCode: nextCode,
            updatedAt: now,
          })
          .where(eq(products.id, productId));

        if (previousCode?.trim() && previousCode.trim() !== nextCode) {
          // Flag affected duty estimates for review after classification change.
          await database
            .update(dutyEstimates)
            .set({
              isStale: true,
              calculationStatus: "stale",
              updatedAt: now,
            })
            .where(
              and(
                eq(dutyEstimates.productId, productId),
                eq(dutyEstimates.isStale, false),
              ),
            );
        }
        // Re-validate the newly applied code without auto-applying further changes.
        return { data: await validateProduct(productId) };
      }

      const updated = await database
        .select()
        .from(htsAssignedCodeValidations)
        .where(eq(htsAssignedCodeValidations.id, existing[0].id))
        .limit(1);
      return { data: mapRow(updated[0]!) };
    },

    clearIndexCache() {
      editionIndexCache.clear();
    },
  };
}

export const htsAssignedValidationService =
  createHtsAssignedValidationService();
