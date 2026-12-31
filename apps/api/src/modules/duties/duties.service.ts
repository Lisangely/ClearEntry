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
import { isPostgresProvider } from "../../database/postgres/pool";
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
import {
  findExactHtsCodePostgres,
  getActiveOrLatestHtsEditionPostgres,
  getHtsEditionPostgres,
} from "../hts/hts.postgres";
import {
  getDutyEstimateByIdPostgres,
  getLatestDutyEstimateForProductPostgres,
  getProductWithShipmentPostgres,
  insertDutyEstimateSupersedingPostgres,
  listAdcvdReviewsForProductPostgres,
  listProductsForShipmentPostgres,
  listTariffReviewsForProductPostgres,
  mapDutyEstimatePg,
  requireShipmentPostgres,
  updateDutyEstimatePostgres,
} from "./duties.postgres";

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
      if (isPostgresProvider()) {
        const row = await getProductWithShipmentPostgres(productId);
        if (!row) {
          throw new HttpError(404, "Product not found");
        }
        const latest = await getLatestDutyEstimateForProductPostgres(productId);
        return {
          data: latest ? mapDutyEstimatePg(latest) : null,
          meta: {
            productId: row.product.id,
            shipmentId: row.shipment.id,
            productHtsCode: row.product.htsCode,
            originCountry: row.product.countryOfOrigin,
            currency: row.shipment.currency,
            disclaimer: DUTY_ESTIMATE_DISCLAIMER,
          },
        };
      }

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

      let productRow: {
        id: string;
        shipmentId: string;
        htsCode: string | null;
        isReturnedGoods?: boolean | number | null;
        chapter98HtsCode?: string | null;
        chapter98EligibilityStatus?: string | null;
      };
      let shipmentId: string;

      if (isPostgresProvider()) {
        const joined = await getProductWithShipmentPostgres(productId);
        if (!joined) {
          throw new HttpError(404, "Product not found");
        }
        productRow = joined.product;
        shipmentId = joined.product.shipmentId;
      } else {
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
        productRow = row.product;
        shipmentId = row.product.shipmentId;
      }

      const htsCode =
        parsed.htsCode?.trim() || productRow.htsCode?.trim() || "";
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

      type EditionRef = { id: string; editionLabel: string };
      type HtsRef = { htsCode: string; generalRate: string | null };
      let edition: EditionRef | null;
      let reference: HtsRef | null;

      if (isPostgresProvider()) {
        edition = parsed.htsEditionId
          ? await getHtsEditionPostgres(parsed.htsEditionId)
          : await getActiveOrLatestHtsEditionPostgres();
        if (!edition) {
          throw new HttpError(
            400,
            "HTS reference data is unavailable. Import an official USITC edition first.",
          );
        }
        const normalized = normalizeHtsCode(htsCode);
        if (!normalized) {
          throw new HttpError(
            400,
            `HTS code ${htsCode} was not found in edition ${edition.editionLabel}`,
          );
        }
        const code = await findExactHtsCodePostgres(edition.id, normalized);
        reference = code
          ? { htsCode: code.htsCode, generalRate: code.generalRate }
          : null;
      } else {
        edition = parsed.htsEditionId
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

        reference = await findReference(edition.id, htsCode);
      }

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
      const returned =
        productRow.isReturnedGoods === true || productRow.isReturnedGoods === 1;
      if (returned) {
        notes.push(
          "Returned-goods / Chapter 98 treatment is conditional until eligibility is verified. Duty below is estimated from the regular HTS classification.",
        );
        if (productRow.chapter98HtsCode) {
          notes.push(
            `Proposed Chapter 98 code ${productRow.chapter98HtsCode} does not automatically eliminate duty, fees, or Chapter 99 obligations.`,
          );
        }
        if (productRow.chapter98EligibilityStatus !== "eligible_approved") {
          notes.push(
            "Chapter 98 eligibility is unresolved and requires manual review before any preferential treatment is applied.",
          );
        } else {
          notes.push(
            "Chapter 98 eligibility was approved by an authorized user. Confirm remaining fees and Chapter 99 measures separately; do not treat this estimate as a final duty determination.",
          );
        }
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

      type ExistingDutySnapshot = {
        id: string;
        isStale: boolean;
        htsCode: string;
        htsEditionId: string | null;
        originCountry: string;
        customsValue: number;
        currency: string;
        entryDate: string | null;
        calculationStatus: string;
        mapped: DutyEstimate;
      };

      let existingSnapshot: ExistingDutySnapshot | null = null;
      let sqliteExistingRow: typeof dutyEstimates.$inferSelect | null = null;

      if (isPostgresProvider()) {
        const pgExisting =
          await getLatestDutyEstimateForProductPostgres(productId);
        if (pgExisting) {
          existingSnapshot = {
            id: pgExisting.id,
            isStale: Boolean(Number(pgExisting.is_stale)),
            htsCode: pgExisting.hts_code,
            htsEditionId: pgExisting.hts_edition_id,
            originCountry: pgExisting.origin_country,
            customsValue: Number(pgExisting.customs_value),
            currency: pgExisting.currency,
            entryDate: pgExisting.entry_date,
            calculationStatus: pgExisting.calculation_status,
            mapped: mapDutyEstimatePg(pgExisting),
          };
        }
      } else {
        sqliteExistingRow = await latestEstimateForProduct(productId);
        if (sqliteExistingRow) {
          existingSnapshot = {
            id: sqliteExistingRow.id,
            isStale: Boolean(sqliteExistingRow.isStale),
            htsCode: sqliteExistingRow.htsCode,
            htsEditionId: sqliteExistingRow.htsEditionId,
            originCountry: sqliteExistingRow.originCountry,
            customsValue: sqliteExistingRow.customsValue,
            currency: sqliteExistingRow.currency,
            entryDate: sqliteExistingRow.entryDate,
            calculationStatus: sqliteExistingRow.calculationStatus,
            mapped: mapEstimate(sqliteExistingRow),
          };
        }
      }

      if (
        existingSnapshot &&
        !existingSnapshot.isStale &&
        existingSnapshot.htsCode === reference.htsCode &&
        existingSnapshot.htsEditionId === edition.id &&
        existingSnapshot.originCountry === parsed.originCountry.trim() &&
        existingSnapshot.customsValue === customsValueMinor &&
        existingSnapshot.currency === parsed.currency &&
        (existingSnapshot.entryDate ?? null) === (parsed.entryDate ?? null) &&
        existingSnapshot.calculationStatus !== "approved_estimate"
      ) {
        return { data: existingSnapshot.mapped };
      }

      const id = createId();
      const now = new Date();
      const nowMs = now.getTime();

      const estimateInsert = {
        id,
        shipmentId,
        productId: productRow.id,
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
      };

      if (isPostgresProvider()) {
        await insertDutyEstimateSupersedingPostgres({
          estimate: estimateInsert,
          supersedeId:
            existingSnapshot && !existingSnapshot.isStale
              ? existingSnapshot.id
              : null,
          nowMs,
        });
        const created = await getDutyEstimateByIdPostgres(id);
        return { data: mapDutyEstimatePg(created!) };
      }

      await runSqliteTransactionAsync(sqliteHandle, async () => {
        const sqliteExisting = sqliteExistingRow;
        if (sqliteExisting && !sqliteExisting.isStale) {
          await database
            .update(dutyEstimates)
            .set({
              isStale: true,
              calculationStatus:
                sqliteExisting.calculationStatus === "approved_estimate"
                  ? "stale"
                  : sqliteExisting.calculationStatus,
              supersededById: id,
              updatedAt: now,
            })
            .where(eq(dutyEstimates.id, sqliteExisting.id));
        }

        await database.insert(dutyEstimates).values({
          id,
          shipmentId: productRow.shipmentId,
          productId: productRow.id,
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

      if (isPostgresProvider()) {
        const existing = await getDutyEstimateByIdPostgres(estimateId);
        if (!existing) {
          throw new HttpError(404, "Duty estimate not found");
        }
        if (Boolean(Number(existing.is_stale))) {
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

        const nextStatus =
          parsed.calculationStatus ??
          (parsed.manualBaseDutyMajor != null
            ? "reviewed"
            : existing.calculation_status);

        let baseDutyAmount =
          existing.base_duty_amount == null
            ? null
            : Number(existing.base_duty_amount);
        if (parsed.manualBaseDutyMajor != null) {
          baseDutyAmount = toMinorUnits(parsed.manualBaseDutyMajor);
        }

        const additionalDutyAmount =
          existing.additional_duty_amount == null
            ? null
            : Number(existing.additional_duty_amount);

        const data = await updateDutyEstimatePostgres(estimateId, {
          calculationStatus: nextStatus,
          reviewNotes:
            parsed.reviewNotes !== undefined
              ? parsed.reviewNotes
              : existing.review_notes,
          overrideReason:
            parsed.overrideReason !== undefined
              ? parsed.overrideReason
              : existing.override_reason,
          baseDutyAmount,
          estimatedTotalDuty:
            existing.additional_duty_status === "complete" &&
            baseDutyAmount != null &&
            additionalDutyAmount != null
              ? baseDutyAmount + additionalDutyAmount
              : null,
          nowMs: Date.now(),
        });
        return { data };
      }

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
      if (isPostgresProvider()) {
        const shipment = await requireShipmentPostgres(shipmentId);
        const productRows = await listProductsForShipmentPostgres(shipmentId);

        const estimates: DutyEstimate[] = [];
        let totalCustomsValue = 0;
        let estimatedBaseDuty = 0;
        let hasBase = false;
        let itemsRequiringDutyReview = 0;
        let unresolvedAdditionalMeasures = 0;
        let potentialAdcvdExposure = 0;

        for (const product of productRows) {
          const latest = await getLatestDutyEstimateForProductPostgres(
            product.id,
          );
          if (!latest) {
            itemsRequiringDutyReview += 1;
          } else {
            const mapped = mapDutyEstimatePg(latest);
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

          const tariffReviews = await listTariffReviewsForProductPostgres(
            product.id,
          );
          for (const review of tariffReviews) {
            if (review.applicability_status === "applicable_verified") {
              // verified only — no invented amounts
            } else if (
              review.applicability_status !== "not_applicable_verified"
            ) {
              unresolvedAdditionalMeasures += 1;
            }
          }

          const adcvdReviews = await listAdcvdReviewsForProductPostgres(
            product.id,
          );
          if (
            adcvdReviews.some(
              (review) =>
                review.scope_review_status === "potential_exposure" ||
                review.scope_review_status === "requires_manual_review" ||
                review.scope_review_status === "insufficient_information" ||
                review.scope_review_status === "in_scope_confirmed",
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
      }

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
