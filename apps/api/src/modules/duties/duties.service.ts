import {
  DUTY_ESTIMATE_DISCLAIMER,
  calculateAdValoremDutyMinor,
  createDutyEstimateSchema,
  fromMinorUnits,
  normalizeHtsCode,
  parseDutyRateExpression,
  reviewDutyEstimateSchema,
  toMinorUnits,
  type CreateDutyEstimateInput,
  type DutyEstimate,
  type DutyShipmentSummary,
  type ReviewDutyEstimateInput,
} from "@clearentry/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { DatabaseSync } from "node:sqlite";
import {
  type Database,
  db as defaultDb,
  sqlite as defaultSqlite,
} from "../../database/client";
import { createId } from "../../database/ids";
import {
  dutyEstimates,
  htsCodes,
  htsEditions,
  productAdcvdReviews,
  productTariffReviews,
  products,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { runSqliteTransactionAsync } from "../../lib/sqlite-transaction";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function parseNotes(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item));
  } catch {
    return [];
  }
}

function mapEstimate(row: typeof dutyEstimates.$inferSelect): DutyEstimate {
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    productId: row.productId,
    htsCode: row.htsCode,
    htsEditionId: row.htsEditionId,
    htsEditionLabel: row.htsEditionLabel,
    originCountry: row.originCountry,
    customsValue: fromMinorUnits(row.customsValue),
    currency: row.currency,
    entryDate: row.entryDate,
    generalRateRaw: row.generalRateRaw,
    rateType: row.rateType as DutyEstimate["rateType"],
    baseDutyAmount:
      row.baseDutyAmount == null ? null : fromMinorUnits(row.baseDutyAmount),
    additionalDutyAmount:
      row.additionalDutyAmount == null
        ? null
        : fromMinorUnits(row.additionalDutyAmount),
    estimatedTotalDuty:
      row.estimatedTotalDuty == null
        ? null
        : fromMinorUnits(row.estimatedTotalDuty),
    calculationStatus:
      row.calculationStatus as DutyEstimate["calculationStatus"],
    calculationNotes: parseNotes(row.calculationNotesJson),
    formula: row.formula,
    additionalDutyStatus: row.additionalDutyStatus,
    reviewNotes: row.reviewNotes,
    isStale: Boolean(row.isStale),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

function isChinaOrigin(origin: string) {
  const normalized = origin.trim().toLowerCase();
  return (
    normalized === "china" ||
    normalized === "cn" ||
    normalized.includes("china") ||
    normalized === "prc"
  );
}

function isChapter99(htsCode: string) {
  const digits = normalizeHtsCode(htsCode);
  return Boolean(digits?.startsWith("99"));
}

export function createDutiesService(options?: {
  database?: Database;
  sqlite?: DatabaseSync;
}) {
  const database = options?.database ?? defaultDb;
  const sqliteHandle = options?.sqlite ?? defaultSqlite;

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

  async function findReference(
    editionId: string,
    htsCode: string,
  ) {
    const normalized = normalizeHtsCode(htsCode);
    if (!normalized) return null;
    const rows = await database
      .select()
      .from(htsCodes)
      .where(
        and(
          eq(htsCodes.editionId, editionId),
          eq(htsCodes.normalizedCode, normalized),
        ),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async function latestEstimateForProduct(productId: string) {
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

  return {
    async getProductEstimate(productId: string) {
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
      if (!row) {
        throw new HttpError(404, "Product not found");
      }

      const latest = await latestEstimateForProduct(productId);
      return {
        data: latest ? mapEstimate(latest) : null,
        meta: {
          productId: row.product.id,
          shipmentId: row.shipment.id,
          productHtsCode: row.product.htsCode,
          originCountry: row.product.countryOfOrigin,
          currency: row.shipment.currency,
          disclaimer: DUTY_ESTIMATE_DISCLAIMER,
        },
      };
    },

    async createProductEstimate(
      productId: string,
      input: CreateDutyEstimateInput,
    ) {
      const parsed = createDutyEstimateSchema.parse(input);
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
      if (!row) {
        throw new HttpError(404, "Product not found");
      }

      const htsCode =
        parsed.htsCode?.trim() || row.product.htsCode?.trim() || "";
      if (!htsCode) {
        throw new HttpError(
          400,
          "HTS code is required for duty estimation",
        );
      }

      const customsValueMinor = toMinorUnits(parsed.customsValueMajor);
      if (customsValueMinor <= 0) {
        throw new HttpError(400, "Customs value must be greater than 0");
      }

      const edition = parsed.htsEditionId
        ? (
            await database
              .select()
              .from(htsEditions)
              .where(eq(htsEditions.id, parsed.htsEditionId))
              .limit(1)
          )[0] ?? null
        : await activeOrLatestEdition();

      if (!edition) {
        throw new HttpError(
          400,
          "HTS reference data is unavailable. Import an official USITC edition first.",
        );
      }

      const reference = await findReference(edition.id, htsCode);
      if (!reference) {
        throw new HttpError(
          400,
          `HTS code ${htsCode} was not found in edition ${edition.editionLabel}`,
        );
      }

      const notes: string[] = [];
      if (parsed.notes?.trim()) {
        notes.push(parsed.notes.trim());
      }

      const rate = parseDutyRateExpression(reference.generalRate);
      notes.push(rate.message);

      let baseDutyAmount: number | null = null;
      let formula: string | null = null;
      let calculationStatus:
        | DutyEstimate["calculationStatus"] = "requires_additional_information";

      if (rate.type === "free") {
        baseDutyAmount = 0;
        formula = "Base Duty = 0 (General rate Free)";
        calculationStatus = "partial_estimate";
      } else if (rate.type === "ad_valorem" && rate.rateBps != null) {
        baseDutyAmount = calculateAdValoremDutyMinor(
          customsValueMinor,
          rate.rateBps,
        );
        formula = `Base Duty = Customs Value × ${rate.raw}`;
        calculationStatus = "partial_estimate";
      } else if (
        rate.type === "specific" ||
        rate.type === "compound" ||
        rate.type === "special_conditional" ||
        rate.type === "unsupported"
      ) {
        notes.push("Manual Duty Review Required");
        calculationStatus = "requires_additional_information";
      } else {
        notes.push("Manual Duty Review Required");
        calculationStatus = "requires_additional_information";
      }

      let additionalDutyStatus = "incomplete";
      let additionalDutyAmount: number | null = null;
      let estimatedTotalDuty: number | null = null;

      if (isChapter99(htsCode)) {
        notes.push(
          "Chapter 99 provision detected. Additional tariff measures require separate authoritative review.",
        );
        calculationStatus = "requires_additional_duty_review";
        additionalDutyStatus = "chapter_99_review_required";
      }

      if (isChinaOrigin(parsed.originCountry)) {
        notes.push(
          "Country of origin indicates China. Section 301 / other additional measures may apply and are not auto-calculated.",
        );
        calculationStatus = "requires_additional_duty_review";
        additionalDutyStatus = "additional_measures_review_required";
      } else {
        notes.push(
          "Additional duties (Chapter 99, Section 301/232, special programs, AD/CVD) were not determined automatically.",
        );
      }

      if (
        baseDutyAmount != null &&
        additionalDutyStatus === "incomplete" &&
        !isChinaOrigin(parsed.originCountry) &&
        !isChapter99(htsCode)
      ) {
        // Still incomplete for additional duties — never present base as final total.
        estimatedTotalDuty = null;
        calculationStatus =
          rate.type === "free" || rate.type === "ad_valorem"
            ? "ready_for_review"
            : calculationStatus;
        notes.push(
          "Base-duty estimate only. Do not treat as final total import duty.",
        );
      }

      const existing = await latestEstimateForProduct(productId);
      if (
        existing &&
        !existing.isStale &&
        existing.htsCode === reference.htsCode &&
        existing.htsEditionId === edition.id &&
        existing.originCountry === parsed.originCountry.trim() &&
        existing.customsValue === customsValueMinor &&
        existing.currency === parsed.currency &&
        (existing.entryDate ?? null) === (parsed.entryDate ?? null) &&
        existing.calculationStatus !== "approved_estimate"
      ) {
        return { data: mapEstimate(existing) };
      }

      const id = createId();
      const now = new Date();

      await runSqliteTransactionAsync(sqliteHandle, async () => {
        if (existing && !existing.isStale) {
          await database
            .update(dutyEstimates)
            .set({
              isStale: true,
              calculationStatus:
                existing.calculationStatus === "approved_estimate"
                  ? "stale"
                  : existing.calculationStatus,
              supersededById: id,
              updatedAt: now,
            })
            .where(eq(dutyEstimates.id, existing.id));
        }

        await database.insert(dutyEstimates).values({
          id,
          shipmentId: row.product.shipmentId,
          productId: row.product.id,
          htsCode: reference.htsCode,
          htsEditionId: edition.id,
          htsEditionLabel: edition.editionLabel,
          originCountry: parsed.originCountry.trim(),
          customsValue: customsValueMinor,
          currency: parsed.currency,
          entryDate: parsed.entryDate ?? null,
          generalRateRaw: reference.generalRate,
          rateType: rate.type,
          baseDutyAmount,
          additionalDutyAmount,
          estimatedTotalDuty,
          calculationStatus,
          calculationNotesJson: JSON.stringify(notes),
          formula,
          additionalDutyStatus,
          reviewNotes: null,
          overrideReason: null,
          isStale: false,
          supersededById: null,
          createdAt: now,
          updatedAt: now,
        });
      });

      const created = await database
        .select()
        .from(dutyEstimates)
        .where(eq(dutyEstimates.id, id))
        .limit(1);
      return { data: mapEstimate(created[0]!) };
    },

    async reviewEstimate(estimateId: string, input: ReviewDutyEstimateInput) {
      const parsed = reviewDutyEstimateSchema.parse(input);
      const rows = await database
        .select()
        .from(dutyEstimates)
        .where(eq(dutyEstimates.id, estimateId))
        .limit(1);
      const existing = rows[0];
      if (!existing) {
        throw new HttpError(404, "Duty estimate not found");
      }
      if (existing.isStale) {
        throw new HttpError(400, "Cannot review a stale duty estimate");
      }

      if (
        parsed.manualBaseDutyMajor != null &&
        !parsed.overrideReason?.trim()
      ) {
        throw new HttpError(
          400,
          "Manual base-duty overrides require an override reason/reference",
        );
      }

      const now = new Date();
      const nextStatus =
        parsed.calculationStatus ??
        (parsed.manualBaseDutyMajor != null
          ? "reviewed"
          : existing.calculationStatus);

      let baseDutyAmount = existing.baseDutyAmount;
      if (parsed.manualBaseDutyMajor != null) {
        baseDutyAmount = toMinorUnits(parsed.manualBaseDutyMajor);
      }

      await database
        .update(dutyEstimates)
        .set({
          calculationStatus: nextStatus,
          reviewNotes:
            parsed.reviewNotes !== undefined
              ? parsed.reviewNotes
              : existing.reviewNotes,
          overrideReason:
            parsed.overrideReason !== undefined
              ? parsed.overrideReason
              : existing.overrideReason,
          baseDutyAmount,
          // Manual override still does not invent a final total when additional duties are incomplete.
          estimatedTotalDuty:
            existing.additionalDutyStatus === "complete" &&
            baseDutyAmount != null &&
            existing.additionalDutyAmount != null
              ? baseDutyAmount + existing.additionalDutyAmount
              : null,
          updatedAt: now,
        })
        .where(eq(dutyEstimates.id, estimateId));

      const updated = await database
        .select()
        .from(dutyEstimates)
        .where(eq(dutyEstimates.id, estimateId))
        .limit(1);
      return { data: mapEstimate(updated[0]!) };
    },

    async getShipmentSummary(shipmentId: string): Promise<{
      data: DutyShipmentSummary;
    }> {
      const shipmentRows = await database
        .select()
        .from(shipments)
        .where(eq(shipments.id, shipmentId))
        .limit(1);
      const shipment = shipmentRows[0];
      if (!shipment) {
        throw new HttpError(404, "Shipment not found");
      }

      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.shipmentId, shipmentId))
        .orderBy(products.sku);

      const estimates: DutyEstimate[] = [];
      let totalCustomsValue = 0;
      let estimatedBaseDuty = 0;
      let hasBase = false;
      let itemsRequiringDutyReview = 0;
      let unresolvedAdditionalMeasures = 0;
      let potentialAdcvdExposure = 0;
      let verifiedAdditionalMeasures = 0;

      for (const product of productRows) {
        const latest = await latestEstimateForProduct(product.id);
        if (!latest) {
          itemsRequiringDutyReview += 1;
        } else {
          const mapped = mapEstimate(latest);
          estimates.push(mapped);
          totalCustomsValue += mapped.customsValue;
          if (mapped.baseDutyAmount != null) {
            estimatedBaseDuty += mapped.baseDutyAmount;
            hasBase = true;
          }
          if (
            mapped.calculationStatus !== "approved_estimate" &&
            mapped.calculationStatus !== "reviewed"
          ) {
            itemsRequiringDutyReview += 1;
          }
        }

        const tariffReviews = await database
          .select()
          .from(productTariffReviews)
          .where(
            and(
              eq(productTariffReviews.productId, product.id),
              isNull(productTariffReviews.supersededById),
            ),
          );
        for (const review of tariffReviews) {
          if (review.applicabilityStatus === "applicable_verified") {
            verifiedAdditionalMeasures += 1;
          } else if (
            review.applicabilityStatus !== "not_applicable_verified"
          ) {
            unresolvedAdditionalMeasures += 1;
          }
        }

        const adcvdReviews = await database
          .select()
          .from(productAdcvdReviews)
          .where(
            and(
              eq(productAdcvdReviews.productId, product.id),
              isNull(productAdcvdReviews.supersededById),
            ),
          );
        if (
          adcvdReviews.some(
            (review) =>
              review.scopeReviewStatus === "potential_exposure" ||
              review.scopeReviewStatus === "requires_manual_review" ||
              review.scopeReviewStatus === "insufficient_information" ||
              review.scopeReviewStatus === "in_scope_confirmed",
          )
        ) {
          potentialAdcvdExposure += 1;
        }
      }

      const unresolved =
        unresolvedAdditionalMeasures > 0 ||
        potentialAdcvdExposure > 0 ||
        itemsRequiringDutyReview > 0 ||
        estimates.some(
          (item) =>
            item.additionalDutyStatus !== "complete" ||
            item.estimatedTotalDuty == null,
        );

      const allApproved =
        estimates.length > 0 &&
        estimates.every(
          (item) =>
            item.calculationStatus === "approved_estimate" &&
            item.additionalDutyStatus === "complete" &&
            item.estimatedTotalDuty != null,
        ) &&
        unresolvedAdditionalMeasures === 0 &&
        potentialAdcvdExposure === 0;

      return {
        data: {
          totalCustomsValue,
          estimatedBaseDuty: hasBase ? estimatedBaseDuty : null,
          // Never invent verified additional duty amounts from unverified reviews.
          identifiedAdditionalDuties: null,
          verifiedAdditionalDuties: null,
          unresolvedAdditionalMeasures,
          potentialAdcvdExposure,
          partialEstimatedDutyTotal: hasBase ? estimatedBaseDuty : null,
          estimateLabel: unresolved
            ? "Partial Estimate — Additional Review Required"
            : allApproved
              ? "Verified Estimate"
              : "Partial Estimate",
          itemsRequiringDutyReview,
          calculationCompleteness: allApproved
            ? "complete"
            : estimates.length > 0
              ? "partial"
              : "unavailable",
          currency: shipment.currency,
          estimates,
          disclaimer: DUTY_ESTIMATE_DISCLAIMER,
        },
      };
    },
  };
}

export const dutiesService = createDutiesService();
