import { createHash } from "node:crypto";
import {
  ADCVD_DISCLAIMER,
  importAdcvdCasesBatchSchema,
  reviewProductAdcvdSchema,
  type ImportAdcvdCasesBatchInput,
  type ProductAdcvdPayload,
  type ProductAdcvdReview,
  type ReviewProductAdcvdInput,
  type AdcvdCase,
} from "@clearentry/shared";
import { and, desc, eq, isNull } from "drizzle-orm";
import { env } from "../../config";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  adcvdCases,
  productAdcvdReviews,
  products,
  shipments,
} from "../../database/schema";
import { isPostgresProvider } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import {
  countPotentialAdcvdForShipmentPostgres,
  evaluateProductAdcvdPostgres,
  importAdcvdCasesPostgres,
  listAdcvdCasesPostgres,
  reviewProductAdcvdPostgres,
} from "./adcvd-review.postgres";
import {
  countryMatchesScope,
  descriptionsOverlap,
  htsMatchesScope,
} from "./measure-evaluation";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function caseChecksum(input: {
  caseNumber: string;
  caseType: string;
  country: string;
  productDescription: string;
  scopeText: string;
  sourceUrl: string;
}) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function mapCase(row: typeof adcvdCases.$inferSelect): AdcvdCase {
  return {
    id: row.id,
    caseNumber: row.caseNumber,
    caseType: row.caseType as AdcvdCase["caseType"],
    country: row.country,
    productDescription: row.productDescription,
    scopeText: row.scopeText,
    orderStatus: row.orderStatus as AdcvdCase["orderStatus"],
    effectiveDate: row.effectiveDate,
    htsReferences: row.htsReferences,
    sourceUrl: row.sourceUrl,
    sourceDocument: row.sourceDocument,
    cashDepositNotes: row.cashDepositNotes,
    sourceVerifiedAt: toIso(row.sourceVerifiedAt),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

function mapReview(
  row: typeof productAdcvdReviews.$inferSelect,
  adcvdCase?: typeof adcvdCases.$inferSelect,
): ProductAdcvdReview {
  return {
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    adcvdCaseId: row.adcvdCaseId,
    producer: row.producer,
    exporter: row.exporter,
    manufacturer: row.manufacturer,
    scopeReviewStatus:
      row.scopeReviewStatus as ProductAdcvdReview["scopeReviewStatus"],
    reviewNotes: row.reviewNotes,
    supportingEvidence: row.supportingEvidence,
    entryDate: row.entryDate,
    reviewVersion: row.reviewVersion,
    reviewedAt: toIso(row.reviewedAt),
    isStale: Boolean(row.isStale),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    adcvdCase: adcvdCase ? mapCase(adcvdCase) : undefined,
  };
}

export function createAdCvdReviewService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  async function latestReviewForCase(productId: string, caseId: string) {
    const rows = await database
      .select({
        review: productAdcvdReviews,
        adcvdCase: adcvdCases,
      })
      .from(productAdcvdReviews)
      .innerJoin(
        adcvdCases,
        eq(adcvdCases.id, productAdcvdReviews.adcvdCaseId),
      )
      .where(
        and(
          eq(productAdcvdReviews.productId, productId),
          eq(productAdcvdReviews.adcvdCaseId, caseId),
          isNull(productAdcvdReviews.supersededById),
        ),
      )
      .orderBy(desc(productAdcvdReviews.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async function evaluateProductSqlite(productId: string): Promise<{
    data: ProductAdcvdPayload;
  }> {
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

    const missingInformation: string[] = [];
    const warnings: string[] = [
      "Potential AD/CVD Exposure — Manual Review Required when scope cannot be confirmed.",
      "Absence of a stored case is not proof that no AD/CVD order applies.",
    ];

    if (!row.product.htsCode?.trim()) {
      missingInformation.push("HTS classification");
    }
    if (!row.product.countryOfOrigin?.trim()) {
      missingInformation.push("Country of origin");
    }
    missingInformation.push("Producer name");
    missingInformation.push("Exporter name");

    const cases = await database.select().from(adcvdCases);
    const potentialCases = [];

    for (const caseRow of cases) {
      const matchReasons: string[] = [];
      const countryMatch = countryMatchesScope(
        row.product.countryOfOrigin,
        caseRow.country,
      );
      const htsMatch = htsMatchesScope(
        row.product.htsCode,
        caseRow.htsReferences,
      );
      const descriptionMatch = descriptionsOverlap(
        row.product.description,
        `${caseRow.productDescription} ${caseRow.scopeText}`,
      );

      if (countryMatch === true) {
        matchReasons.push("Country of origin overlaps the case country.");
      }
      if (htsMatch === true) {
        matchReasons.push(
          "Product HTS overlaps HTS references listed on the case record. HTS overlap does not determine scope.",
        );
      }
      if (descriptionMatch) {
        matchReasons.push(
          "Product description loosely overlaps case/scope wording and requires manual scope review.",
        );
      }

      if (matchReasons.length === 0) {
        continue;
      }

      const latest = await latestReviewForCase(productId, caseRow.id);
      const scopeReviewStatus = latest
        ? (latest.review
            .scopeReviewStatus as ProductAdcvdReview["scopeReviewStatus"])
        : "potential_exposure";

      potentialCases.push({
        adcvdCase: mapCase(caseRow),
        matchReasons,
        scopeReviewStatus,
        latestReview: latest
          ? mapReview(latest.review, latest.adcvdCase)
          : null,
        message:
          "Potential AD/CVD Exposure — Manual Review Required. Written scope controls applicability.",
      });
    }

    if (cases.length === 0) {
      warnings.push(
        "No manually verified AD/CVD case records are stored. Research official sources before concluding.",
      );
    }

    for (const item of potentialCases) {
      if (
        item.matchReasons.every((reason) => reason.includes("HTS overlaps"))
      ) {
        item.scopeReviewStatus =
          item.scopeReviewStatus === "potential_exposure"
            ? "requires_manual_review"
            : item.scopeReviewStatus;
        item.message =
          "HTS reference overlap only. Scope review required; not subject solely because of HTS.";
      }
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
        potentialCases,
        missingInformation,
        warnings,
        disclaimer: ADCVD_DISCLAIMER,
      },
    };
  }

  return {
    async listCases(filters?: { country?: string; q?: string }) {
      if (isPostgresProvider()) {
        return listAdcvdCasesPostgres(filters);
      }
      const rows = await database
        .select()
        .from(adcvdCases)
        .orderBy(desc(adcvdCases.updatedAt));
      let filtered = rows;
      if (filters?.country?.trim()) {
        const country = filters.country.trim().toLowerCase();
        filtered = filtered.filter((row) =>
          row.country.toLowerCase().includes(country),
        );
      }
      if (filters?.q?.trim()) {
        const q = filters.q.trim().toLowerCase();
        filtered = filtered.filter(
          (row) =>
            row.caseNumber.toLowerCase().includes(q) ||
            row.productDescription.toLowerCase().includes(q) ||
            row.scopeText.toLowerCase().includes(q),
        );
      }
      return { data: filtered.map(mapCase) };
    },

    async importCases(input: ImportAdcvdCasesBatchInput) {
      if (isPostgresProvider()) {
        return importAdcvdCasesPostgres(input);
      }
      const parsed = importAdcvdCasesBatchSchema.parse(input);
      if (parsed.importToken !== env.htsImportToken) {
        throw new HttpError(
          403,
          "AD/CVD case import requires the local import token.",
        );
      }

      const now = new Date();
      let imported = 0;
      let updated = 0;
      const ids: string[] = [];

      for (const item of parsed.cases) {
        const checksum = caseChecksum({
          caseNumber: item.caseNumber,
          caseType: item.caseType,
          country: item.country,
          productDescription: item.productDescription,
          scopeText: item.scopeText,
          sourceUrl: item.sourceUrl,
        });
        const existing = await database
          .select()
          .from(adcvdCases)
          .where(eq(adcvdCases.caseNumber, item.caseNumber))
          .limit(1);

        if (existing[0]) {
          if (existing[0].contentChecksum === checksum) {
            ids.push(existing[0].id);
            continue;
          }
          await database
            .update(adcvdCases)
            .set({
              caseType: item.caseType,
              country: item.country,
              productDescription: item.productDescription,
              scopeText: item.scopeText,
              orderStatus: item.orderStatus,
              effectiveDate: item.effectiveDate ?? null,
              htsReferences: item.htsReferences ?? null,
              sourceUrl: item.sourceUrl,
              sourceDocument: item.sourceDocument ?? null,
              cashDepositNotes: item.cashDepositNotes ?? null,
              contentChecksum: checksum,
              sourceVerifiedAt: now,
              updatedAt: now,
            })
            .where(eq(adcvdCases.id, existing[0].id));
          ids.push(existing[0].id);
          updated += 1;
          continue;
        }

        const id = createId();
        await database.insert(adcvdCases).values({
          id,
          caseNumber: item.caseNumber,
          caseType: item.caseType,
          country: item.country,
          productDescription: item.productDescription,
          scopeText: item.scopeText,
          orderStatus: item.orderStatus,
          effectiveDate: item.effectiveDate ?? null,
          htsReferences: item.htsReferences ?? null,
          sourceUrl: item.sourceUrl,
          sourceDocument: item.sourceDocument ?? null,
          cashDepositNotes: item.cashDepositNotes ?? null,
          contentChecksum: checksum,
          sourceVerifiedAt: now,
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

    async evaluateProduct(productId: string) {
      if (isPostgresProvider()) {
        return evaluateProductAdcvdPostgres(productId);
      }
      return evaluateProductSqlite(productId);
    },

    async reviewProduct(productId: string, input: ReviewProductAdcvdInput) {
      if (isPostgresProvider()) {
        return reviewProductAdcvdPostgres(productId, input);
      }
      const parsed = reviewProductAdcvdSchema.parse(input);
      const confirmed =
        parsed.scopeReviewStatus === "in_scope_confirmed" ||
        parsed.scopeReviewStatus === "out_of_scope_confirmed";
      if (confirmed && !parsed.supportingEvidence?.trim()) {
        throw new HttpError(
          400,
          "Confirmed AD/CVD scope decisions require supporting evidence/source reference",
        );
      }
      if (
        confirmed &&
        (!parsed.producer?.trim() || !parsed.exporter?.trim()) &&
        parsed.scopeReviewStatus === "in_scope_confirmed"
      ) {
        // Still allow confirmation, but require notes acknowledging unknown parties.
        if (!parsed.reviewNotes?.trim()) {
          throw new HttpError(
            400,
            "In-scope confirmation without producer/exporter requires review notes explaining the determination",
          );
        }
      }

      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);
      const product = productRows[0];
      if (!product) throw new HttpError(404, "Product not found");

      const caseRows = await database
        .select()
        .from(adcvdCases)
        .where(eq(adcvdCases.id, parsed.adcvdCaseId))
        .limit(1);
      if (!caseRows[0]) throw new HttpError(404, "AD/CVD case not found");

      const existing = await latestReviewForCase(productId, parsed.adcvdCaseId);
      const now = new Date();
      const id = createId();
      const version = existing ? existing.review.reviewVersion + 1 : 1;

      if (existing && !existing.review.isStale) {
        await database
          .update(productAdcvdReviews)
          .set({
            isStale: true,
            supersededById: id,
            updatedAt: now,
          })
          .where(eq(productAdcvdReviews.id, existing.review.id));
      }

      await database.insert(productAdcvdReviews).values({
        id,
        productId: product.id,
        shipmentId: product.shipmentId,
        adcvdCaseId: parsed.adcvdCaseId,
        producer: parsed.producer ?? null,
        exporter: parsed.exporter ?? null,
        manufacturer: parsed.manufacturer ?? null,
        scopeReviewStatus: parsed.scopeReviewStatus,
        reviewNotes: parsed.reviewNotes ?? null,
        supportingEvidence: parsed.supportingEvidence ?? null,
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
          review: productAdcvdReviews,
          adcvdCase: adcvdCases,
        })
        .from(productAdcvdReviews)
        .innerJoin(
          adcvdCases,
          eq(adcvdCases.id, productAdcvdReviews.adcvdCaseId),
        )
        .where(eq(productAdcvdReviews.id, id))
        .limit(1);

      return { data: mapReview(created[0]!.review, created[0]!.adcvdCase) };
    },

    async countPotentialForShipment(shipmentId: string) {
      if (isPostgresProvider()) {
        return countPotentialAdcvdForShipmentPostgres(shipmentId);
      }
      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.shipmentId, shipmentId));
      let potential = 0;
      for (const product of productRows) {
        const result = await evaluateProductSqlite(product.id);
        potential += result.data.potentialCases.length;
      }
      return potential;
    },
  };
}

export const adCvdReviewService = createAdCvdReviewService();
