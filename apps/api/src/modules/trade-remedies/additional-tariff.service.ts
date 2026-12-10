import { createHash } from "node:crypto";
import {
  TRADE_REMEDY_DISCLAIMER,
  importTariffMeasuresBatchSchema,
  reviewProductTariffSchema,
  type ImportTariffMeasuresBatchInput,
  type ProductAdditionalTariffsPayload,
  type ProductTariffReview,
  type ReviewProductTariffInput,
  type TariffMeasure,
  type TradeRemediesShipmentSummary,
} from "@clearentry/shared";
import { and, desc, eq, isNull, like } from "drizzle-orm";
import { env } from "../../config";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  dutyEstimates,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
  productTariffReviews,
  products,
  shipments,
  tariffMeasures,
} from "../../database/schema";
import { isPostgresProvider } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import {
  evaluateProductAdditionalTariffsPostgres,
  getShipmentTradeRemediesSummaryPostgres,
  getTariffMeasurePostgres,
  importTariffMeasuresPostgres,
  listTariffMeasuresPostgres,
  reviewProductTariffPostgres,
} from "./additional-tariff.postgres";
import { evaluateMeasureApplicability } from "./measure-evaluation";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function measureChecksum(input: {
  officialIdentifier: string;
  measureType: string;
  description: string;
  countryScope: string | null;
  htsScope: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  rawRateExpression: string | null;
  sourceUrl: string;
}) {
  return createHash("sha256")
    .update(JSON.stringify(input))
    .digest("hex");
}

function mapMeasure(row: typeof tariffMeasures.$inferSelect): TariffMeasure {
  return {
    id: row.id,
    measureType: row.measureType as TariffMeasure["measureType"],
    officialIdentifier: row.officialIdentifier,
    description: row.description,
    countryScope: row.countryScope,
    htsScope: row.htsScope,
    legalConditions: row.legalConditions,
    effectiveFrom: row.effectiveFrom,
    effectiveTo: row.effectiveTo,
    publicationDate: row.publicationDate,
    rawRateExpression: row.rawRateExpression,
    sourceUrl: row.sourceUrl,
    sourceDocument: row.sourceDocument,
    verifiedAt: toIso(row.verifiedAt),
    dataStatus: row.dataStatus as TariffMeasure["dataStatus"],
    exclusionNotes: row.exclusionNotes,
    cumulativeTreatment:
      row.cumulativeTreatment as TariffMeasure["cumulativeTreatment"],
    retrievedAt: toIso(row.retrievedAt) ?? new Date(0).toISOString(),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

function mapReview(
  row: typeof productTariffReviews.$inferSelect,
  measure?: typeof tariffMeasures.$inferSelect,
): ProductTariffReview {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    productId: row.productId,
    tariffMeasureId: row.tariffMeasureId,
    applicabilityStatus:
      row.applicabilityStatus as ProductTariffReview["applicabilityStatus"],
    evidenceReference: row.evidenceReference,
    notes: row.notes,
    htsCode: row.htsCode,
    htsEditionId: row.htsEditionId,
    originCountry: row.originCountry,
    entryDate: row.entryDate,
    reviewVersion: row.reviewVersion,
    reviewedAt: toIso(row.reviewedAt),
    isStale: Boolean(row.isStale),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    measure: measure ? mapMeasure(measure) : undefined,
  };
}

export function createAdditionalTariffService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  async function activeOrLatestEdition() {
    const active = await database
      .select()
      .from(htsEditions)
      .where(eq(htsEditions.isActive, true))
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    if (active[0]) return active[0];
    const rows = await database
      .select()
      .from(htsEditions)
      .orderBy(desc(htsEditions.importedAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function latestClassificationConfirmed(productId: string) {
    const rows = await database
      .select()
      .from(htsClassificationReviews)
      .where(eq(htsClassificationReviews.productId, productId))
      .orderBy(desc(htsClassificationReviews.createdAt))
      .limit(1);
    return rows[0]?.reviewStatus === "confirmed";
  }

  async function latestReviewForMeasure(productId: string, measureId: string) {
    const rows = await database
      .select({
        review: productTariffReviews,
        measure: tariffMeasures,
      })
      .from(productTariffReviews)
      .innerJoin(
        tariffMeasures,
        eq(tariffMeasures.id, productTariffReviews.tariffMeasureId),
      )
      .where(
        and(
          eq(productTariffReviews.productId, productId),
          eq(productTariffReviews.tariffMeasureId, measureId),
          isNull(productTariffReviews.supersededById),
        ),
      )
      .orderBy(desc(productTariffReviews.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function latestDutyBase(productId: string) {
    const rows = await database
      .select()
      .from(dutyEstimates)
      .where(
        and(
          eq(dutyEstimates.productId, productId),
          isNull(dutyEstimates.supersededById),
        ),
      )
      .orderBy(desc(dutyEstimates.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function evaluateProductSqlite(
    productId: string,
    options?: { entryDate?: string | null },
  ): Promise<{ data: ProductAdditionalTariffsPayload }> {
    const productRows = await database
      .select({
        product: products,
        shipment: shipments,
      })
      .from(products)
      .innerJoin(shipments, eq(shipments.id, products.shipmentId))
      .where(eq(products.id, productId))
      .limit(1);
    const row = productRows[0];
    if (!row) throw new HttpError(404, "Product not found");

    const edition = await activeOrLatestEdition();
    const classificationConfirmed =
      await latestClassificationConfirmed(productId);
    const duty = await latestDutyBase(productId);
    const entryDate = options?.entryDate ?? duty?.entryDate ?? null;

    const warnings: string[] = [];
    if (!row.product.htsCode?.trim()) {
      warnings.push("Missing HTS classification.");
    }
    if (!row.product.countryOfOrigin?.trim()) {
      warnings.push("Missing country of origin.");
    }
    if (!entryDate) {
      warnings.push("Missing applicable entry date.");
    }
    if (!classificationConfirmed) {
      warnings.push(
        "HTS classification is not confirmed. Additional tariff applicability remains provisional.",
      );
    }
    if (!edition) {
      warnings.push("HTS reference data unavailable.");
    }

    const measures = await database.select().from(tariffMeasures);
    const findings = [];

    for (const measureRow of measures) {
      const measure = mapMeasure(measureRow);
      const evaluation = evaluateMeasureApplicability({
        measure,
        htsCode: row.product.htsCode,
        originCountry: row.product.countryOfOrigin,
        entryDate,
        classificationConfirmed,
      });

      if (
        evaluation.status === "not_applicable_verified" &&
        evaluation.reasons.some((reason) =>
          reason.includes("outside the stored"),
        )
      ) {
        continue;
      }

      const latest = await latestReviewForMeasure(productId, measure.id);
      const status = latest
        ? (latest.review
            .applicabilityStatus as ProductTariffReview["applicabilityStatus"])
        : evaluation.status;

      findings.push({
        measure,
        applicabilityStatus: status,
        reasons: evaluation.reasons,
        missingInformation: evaluation.missingInformation,
        latestReview: latest ? mapReview(latest.review, latest.measure) : null,
      });
    }

    const chapter99Candidates = [];
    if (edition) {
      const chapterRows = await database
        .select({
          code: htsCodes,
          edition: htsEditions,
        })
        .from(htsCodes)
        .innerJoin(htsEditions, eq(htsEditions.id, htsCodes.editionId))
        .where(
          and(
            eq(htsCodes.editionId, edition.id),
            like(htsCodes.normalizedCode, "99%"),
          ),
        )
        .orderBy(htsCodes.normalizedCode)
        .limit(25);
      for (const item of chapterRows) {
        chapter99Candidates.push({
          htsCode: item.code.htsCode,
          description: item.code.description,
          generalRate: item.code.generalRate,
          editionLabel: item.edition.editionLabel,
        });
      }
      if (chapterRows.length > 0) {
        warnings.push(
          "Chapter 99 codes appear in the active USITC edition. Presence alone does not make them applicable to this product.",
        );
      }
    }

    if (
      findings.some((item) => item.measure.cumulativeTreatment === "unknown")
    ) {
      warnings.push(
        "One or more measures have unknown cumulative treatment. Do not automatically combine duty amounts.",
      );
    }

    return {
      data: {
        product: {
          id: row.product.id,
          shipmentId: row.product.shipmentId,
          sku: row.product.sku,
          description: row.product.description,
          htsCode: row.product.htsCode,
          countryOfOrigin: row.product.countryOfOrigin,
        },
        entryDate,
        htsEditionLabel: edition?.editionLabel ?? null,
        classificationConfirmed,
        findings,
        chapter99Candidates,
        warnings,
        disclaimer: TRADE_REMEDY_DISCLAIMER,
      },
    };
  }

  return {
    async listMeasures(filters?: {
      measureType?: string;
      q?: string;
    }) {
      if (isPostgresProvider()) {
        return listTariffMeasuresPostgres(filters);
      }
      const rows = await database
        .select()
        .from(tariffMeasures)
        .orderBy(desc(tariffMeasures.updatedAt));
      let filtered = rows;
      if (filters?.measureType) {
        filtered = filtered.filter(
          (row) => row.measureType === filters.measureType,
        );
      }
      if (filters?.q?.trim()) {
        const q = filters.q.trim().toLowerCase();
        filtered = filtered.filter(
          (row) =>
            row.officialIdentifier.toLowerCase().includes(q) ||
            row.description.toLowerCase().includes(q) ||
            (row.htsScope?.toLowerCase().includes(q) ?? false),
        );
      }
      return { data: filtered.map(mapMeasure) };
    },

    async getMeasure(id: string) {
      if (isPostgresProvider()) {
        return getTariffMeasurePostgres(id);
      }
      const rows = await database
        .select()
        .from(tariffMeasures)
        .where(eq(tariffMeasures.id, id))
        .limit(1);
      if (!rows[0]) throw new HttpError(404, "Tariff measure not found");
      return { data: mapMeasure(rows[0]) };
    },

    async importMeasures(input: ImportTariffMeasuresBatchInput) {
      if (isPostgresProvider()) {
        return importTariffMeasuresPostgres(input);
      }
      const parsed = importTariffMeasuresBatchSchema.parse(input);
      if (parsed.importToken !== env.htsImportToken) {
        throw new HttpError(
          403,
          "Tariff measure import requires the local import token.",
        );
      }

      const now = new Date();
      let imported = 0;
      let updated = 0;
      const ids: string[] = [];

      for (const item of parsed.measures) {
        const checksum = measureChecksum({
          officialIdentifier: item.officialIdentifier,
          measureType: item.measureType,
          description: item.description,
          countryScope: item.countryScope ?? null,
          htsScope: item.htsScope ?? null,
          effectiveFrom: item.effectiveFrom ?? null,
          effectiveTo: item.effectiveTo ?? null,
          rawRateExpression: item.rawRateExpression ?? null,
          sourceUrl: item.sourceUrl,
        });

        const existing = await database
          .select()
          .from(tariffMeasures)
          .where(
            and(
              eq(tariffMeasures.officialIdentifier, item.officialIdentifier),
              eq(tariffMeasures.measureType, item.measureType),
            ),
          )
          .limit(1);

        if (existing[0]) {
          if (existing[0].contentChecksum === checksum) {
            ids.push(existing[0].id);
            continue;
          }
          await database
            .update(tariffMeasures)
            .set({
              description: item.description,
              countryScope: item.countryScope ?? null,
              htsScope: item.htsScope ?? null,
              legalConditions: item.legalConditions ?? null,
              effectiveFrom: item.effectiveFrom ?? null,
              effectiveTo: item.effectiveTo ?? null,
              publicationDate: item.publicationDate ?? null,
              rawRateExpression: item.rawRateExpression ?? null,
              sourceUrl: item.sourceUrl,
              sourceDocument: item.sourceDocument ?? null,
              dataStatus: item.dataStatus,
              exclusionNotes: item.exclusionNotes ?? null,
              cumulativeTreatment: item.cumulativeTreatment,
              contentChecksum: checksum,
              retrievedAt: now,
              updatedAt: now,
              verifiedAt:
                item.dataStatus === "current" || item.dataStatus === "historical"
                  ? now
                  : existing[0].verifiedAt,
            })
            .where(eq(tariffMeasures.id, existing[0].id));
          ids.push(existing[0].id);
          updated += 1;
          continue;
        }

        const id = createId();
        await database.insert(tariffMeasures).values({
          id,
          measureType: item.measureType,
          officialIdentifier: item.officialIdentifier,
          description: item.description,
          countryScope: item.countryScope ?? null,
          htsScope: item.htsScope ?? null,
          legalConditions: item.legalConditions ?? null,
          effectiveFrom: item.effectiveFrom ?? null,
          effectiveTo: item.effectiveTo ?? null,
          publicationDate: item.publicationDate ?? null,
          rawRateExpression: item.rawRateExpression ?? null,
          sourceUrl: item.sourceUrl,
          sourceDocument: item.sourceDocument ?? null,
          verifiedAt:
            item.dataStatus === "current" || item.dataStatus === "historical"
              ? now
              : null,
          dataStatus: item.dataStatus,
          exclusionNotes: item.exclusionNotes ?? null,
          cumulativeTreatment: item.cumulativeTreatment,
          contentChecksum: checksum,
          retrievedAt: now,
          createdAt: now,
          updatedAt: now,
        });
        ids.push(id);
        imported += 1;
      }

      return {
        data: {
          importedCount: imported,
          updatedCount: updated,
          total: ids.length,
          ids,
        },
      };
    },

    async evaluateProduct(
      productId: string,
      options?: { entryDate?: string | null },
    ) {
      if (isPostgresProvider()) {
        return evaluateProductAdditionalTariffsPostgres(productId, options);
      }
      return evaluateProductSqlite(productId, options);
    },

    async reviewProduct(productId: string, input: ReviewProductTariffInput) {
      if (isPostgresProvider()) {
        return reviewProductTariffPostgres(productId, input);
      }
      const parsed = reviewProductTariffSchema.parse(input);
      const verifiedDecision =
        parsed.applicabilityStatus === "applicable_verified" ||
        parsed.applicabilityStatus === "not_applicable_verified";
      if (verifiedDecision && !parsed.evidenceReference?.trim()) {
        throw new HttpError(
          400,
          "Verified applicability decisions require an evidence/source reference",
        );
      }

      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);
      const product = productRows[0];
      if (!product) throw new HttpError(404, "Product not found");

      const measureRows = await database
        .select()
        .from(tariffMeasures)
        .where(eq(tariffMeasures.id, parsed.tariffMeasureId))
        .limit(1);
      if (!measureRows[0]) throw new HttpError(404, "Tariff measure not found");

      const edition = await activeOrLatestEdition();
      const existing = await latestReviewForMeasure(
        productId,
        parsed.tariffMeasureId,
      );
      const now = new Date();
      const id = createId();
      const version = existing ? existing.review.reviewVersion + 1 : 1;

      if (existing && !existing.review.isStale) {
        await database
          .update(productTariffReviews)
          .set({
            isStale: true,
            supersededById: id,
            updatedAt: now,
          })
          .where(eq(productTariffReviews.id, existing.review.id));
      }

      await database.insert(productTariffReviews).values({
        id,
        shipmentId: product.shipmentId,
        productId: product.id,
        tariffMeasureId: parsed.tariffMeasureId,
        applicabilityStatus: parsed.applicabilityStatus,
        evidenceReference: parsed.evidenceReference ?? null,
        notes: parsed.notes ?? null,
        htsCode: parsed.htsCode ?? product.htsCode,
        htsEditionId: edition?.id ?? null,
        originCountry: parsed.originCountry ?? product.countryOfOrigin,
        entryDate: parsed.entryDate ?? null,
        reviewVersion: version,
        reviewedAt: now,
        isStale: false,
        supersededById: null,
        createdAt: now,
        updatedAt: now,
      });

      const created = await database
        .select({
          review: productTariffReviews,
          measure: tariffMeasures,
        })
        .from(productTariffReviews)
        .innerJoin(
          tariffMeasures,
          eq(tariffMeasures.id, productTariffReviews.tariffMeasureId),
        )
        .where(eq(productTariffReviews.id, id))
        .limit(1);

      return { data: mapReview(created[0]!.review, created[0]!.measure) };
    },

    async getShipmentSummary(shipmentId: string): Promise<{
      data: TradeRemediesShipmentSummary;
    }> {
      if (isPostgresProvider()) {
        return getShipmentTradeRemediesSummaryPostgres(shipmentId);
      }
      const shipmentRows = await database
        .select()
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .limit(1);
      if (!shipmentRows[0]) throw new HttpError(404, "Shipment not found");

      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.shipmentId, shipmentId))
        .orderBy(products.sku);

      let productsRequiringAdditionalTariffReview = 0;
      let verifiedAdditionalMeasures = 0;
      let unresolvedFindings = 0;
      let reviewedProducts = 0;
      const summaryProducts = [];

      for (const product of productRows) {
        const evaluation = await evaluateProductSqlite(product.id);
        const duty = await latestDutyBase(product.id);
        const findings = evaluation.data.findings;
        const hasUnresolved = findings.some(
          (finding) =>
            finding.applicabilityStatus === "requires_manual_review" ||
            finding.applicabilityStatus === "requires_additional_information" ||
            finding.applicabilityStatus === "potentially_applicable" ||
            finding.applicabilityStatus === "reference_data_unavailable",
        );
        const verifiedCount = findings.filter(
          (finding) => finding.applicabilityStatus === "applicable_verified",
        ).length;
        const reviewed = findings.some((finding) => finding.latestReview);

        verifiedAdditionalMeasures += verifiedCount;
        if (hasUnresolved) {
          productsRequiringAdditionalTariffReview += 1;
          unresolvedFindings += findings.filter(
            (finding) =>
              finding.applicabilityStatus !== "applicable_verified" &&
              finding.applicabilityStatus !== "not_applicable_verified",
          ).length;
        }
        if (reviewed) reviewedProducts += 1;

        summaryProducts.push({
          productId: product.id,
          sku: product.sku,
          htsCode: product.htsCode,
          countryOfOrigin: product.countryOfOrigin,
          baseDutyAmount:
            duty?.baseDutyAmount == null
              ? null
              : duty.baseDutyAmount / 100,
          additionalTariffStatus: hasUnresolved
            ? "Requires Review"
            : verifiedCount > 0
              ? "Verified Measures"
              : findings.length === 0
                ? "No Stored Measures"
                : "Reviewed",
          adcvdStatus: "See AD/CVD panel",
          reviewStatus: reviewed ? "Reviewed" : "Not Reviewed",
        });
      }

      return {
        data: {
          totalProducts: productRows.length,
          productsRequiringAdditionalTariffReview,
          verifiedAdditionalMeasures,
          potentialAdcvdCases: 0,
          unresolvedFindings,
          reviewedProducts,
          products: summaryProducts,
          disclaimer: TRADE_REMEDY_DISCLAIMER,
        },
      };
    },
  };
}

export const additionalTariffService = createAdditionalTariffService();
