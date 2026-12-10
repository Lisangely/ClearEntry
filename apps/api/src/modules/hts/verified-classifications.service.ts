import {
  createVerifiedClassificationSchema,
  normalizeClassificationDescription,
  searchVerifiedClassificationsSchema,
  verifiedClassificationStatusSchema,
  verifiedMatchLabelSchema,
  type CreateVerifiedClassificationInput,
  type SearchVerifiedClassificationsInput,
  type VerifiedMatchLabel,
} from "@clearentry/shared";
import { and, desc, eq, like, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { isPostgresProvider } from "../../database/postgres/pool";
import { env } from "../../config";
import { createId } from "../../database/ids";
import {
  htsCodes,
  htsEditions,
  products,
  shipments,
  verifiedClassificationVersions,
  verifiedClassifications,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import { getHtsEditionPostgres } from "./hts.postgres";
import { loadProductWithShipmentPostgres } from "./hts-recommendation.postgres";
import {
  getVerifiedClassificationPostgres,
  htsCodePresentInEditionPostgres,
  insertVerifiedClassificationPostgres,
  insertVerifiedClassificationVersionPostgres,
  listAllVerifiedClassificationsPostgres,
  listVerifiedClassificationVersionsPostgres,
  listVerifiedClassificationsForCompanyPostgres,
  searchVerifiedClassificationsPostgres,
  updateVerifiedClassificationStatusPostgres,
} from "./hts-satellites.postgres";

function fingerprint(input: {
  normalizedDescription: string;
  manufacturer?: string | null;
  manufacturerPartNumber?: string | null;
  sku?: string | null;
  material?: string | null;
  primaryFunction?: string | null;
}) {
  const raw = [
    input.normalizedDescription,
    (input.manufacturer ?? "").toLowerCase(),
    (input.manufacturerPartNumber ?? "").toLowerCase(),
    (input.sku ?? "").toLowerCase(),
    (input.material ?? "").toLowerCase(),
    (input.primaryFunction ?? "").toLowerCase(),
  ].join("|");
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

type VerifiedRowMapped = NonNullable<
  Awaited<ReturnType<typeof getVerifiedClassificationPostgres>>
>;

function mapRow(row: typeof verifiedClassifications.$inferSelect) {
  return mapRowFromPostgres({
    id: row.id,
    companyId: row.companyId,
    productId: row.productId,
    originalDescription: row.originalDescription,
    normalizedDescription: row.normalizedDescription,
    productFingerprint: row.productFingerprint,
    manufacturer: row.manufacturer,
    manufacturerPartNumber: row.manufacturerPartNumber,
    sku: row.sku,
    material: row.material,
    primaryFunction: row.primaryFunction,
    intendedUse: row.intendedUse,
    technicalCharacteristics: row.technicalCharacteristics,
    confirmedHtsCode: row.confirmedHtsCode,
    htsEditionId: row.htsEditionId,
    classificationExplanation: row.classificationExplanation,
    supportingEvidenceJson: row.supportingEvidenceJson,
    cbpRulingReferencesJson: row.cbpRulingReferencesJson,
    reviewerIdentifier: row.reviewerIdentifier,
    verificationStatus: row.verificationStatus,
    verifiedAt: row.verifiedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function mapRowFromPostgres(row: VerifiedRowMapped) {
  return {
    id: row.id,
    companyId: row.companyId,
    productId: row.productId,
    originalDescription: row.originalDescription,
    normalizedDescription: row.normalizedDescription,
    productFingerprint: row.productFingerprint,
    manufacturer: row.manufacturer,
    manufacturerPartNumber: row.manufacturerPartNumber,
    sku: row.sku,
    material: row.material,
    primaryFunction: row.primaryFunction,
    intendedUse: row.intendedUse,
    technicalCharacteristics: row.technicalCharacteristics,
    confirmedHtsCode: row.confirmedHtsCode,
    htsEditionId: row.htsEditionId,
    classificationExplanation: row.classificationExplanation,
    supportingEvidenceJson: row.supportingEvidenceJson,
    cbpRulingReferencesJson: row.cbpRulingReferencesJson,
    reviewerIdentifier: row.reviewerIdentifier,
    verificationStatus: verifiedClassificationStatusSchema.parse(
      row.verificationStatus,
    ),
    verifiedAt: toIso(row.verifiedAt),
    version: row.version,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

function tokenSet(value: string): Set<string> {
  return new Set(
    normalizeClassificationDescription(value)
      .split(" ")
      .filter((token) => token.length >= 3),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const token of a) if (b.has(token)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function compareToVerifiedRecord(input: {
  description: string;
  manufacturer?: string | null;
  manufacturerPartNumber?: string | null;
  sku?: string | null;
  material?: string | null;
  primaryFunction?: string | null;
  companyId?: string | null;
  record: ReturnType<typeof mapRow>;
}): {
  label: VerifiedMatchLabel;
  score: number;
  similarities: string[];
  differences: string[];
} {
  const similarities: string[] = [];
  const differences: string[] = [];
  let score = 0;

  if (
    input.manufacturerPartNumber &&
    input.record.manufacturerPartNumber &&
    input.manufacturerPartNumber.toLowerCase() ===
      input.record.manufacturerPartNumber.toLowerCase()
  ) {
    if (
      input.manufacturer &&
      input.record.manufacturer &&
      input.manufacturer.toLowerCase() === input.record.manufacturer.toLowerCase()
    ) {
      similarities.push("Exact manufacturer part number + manufacturer");
      score += 50;
    } else {
      differences.push(
        "Same MPN text but manufacturer differs or is missing — do not auto-reuse.",
      );
      score += 10;
    }
  }

  if (
    input.sku &&
    input.record.sku &&
    input.sku.toLowerCase() === input.record.sku.toLowerCase()
  ) {
    if (input.companyId && input.companyId === input.record.companyId) {
      similarities.push("Exact SKU within same company scope");
      score += 35;
    } else {
      differences.push(
        "Identical SKU across different company/manufacturer scope is not automatic equivalence.",
      );
    }
  }

  const descScore = jaccard(
    tokenSet(input.description),
    tokenSet(input.record.normalizedDescription),
  );
  if (descScore >= 0.7) {
    similarities.push("High description similarity");
    score += 25;
  } else if (descScore >= 0.4) {
    similarities.push("Partial description similarity");
    score += 12;
  }

  if (input.material && input.record.material) {
    if (
      input.material.toLowerCase().includes(input.record.material.toLowerCase()) ||
      input.record.material.toLowerCase().includes(input.material.toLowerCase())
    ) {
      similarities.push("Material overlap");
      score += 15;
    } else {
      differences.push(
        `Material differs (query: ${input.material}; verified: ${input.record.material}).`,
      );
      score -= 20;
    }
  }

  if (input.primaryFunction && input.record.primaryFunction) {
    const fnScore = jaccard(
      tokenSet(input.primaryFunction),
      tokenSet(input.record.primaryFunction),
    );
    if (fnScore >= 0.5) {
      similarities.push("Function overlap");
      score += 12;
    } else {
      differences.push("Primary function does not clearly align.");
      score -= 10;
    }
  }

  score = Math.max(0, Math.min(100, score));
  let label: VerifiedMatchLabel = "no_verified_match";
  if (score >= 70 && differences.length === 0) {
    label = "exact_verified_product_match";
  } else if (score >= 50) {
    label = "closely_comparable_verified_product";
  } else if (score >= 25) {
    label = "similar_product_requires_review";
  }

  return {
    label: verifiedMatchLabelSchema.parse(label),
    score,
    similarities,
    differences,
  };
}

export function createVerifiedClassificationsService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  return {
    async search(rawInput: SearchVerifiedClassificationsInput = {}) {
      const input = parseOrThrow(
        searchVerifiedClassificationsSchema.safeParse(rawInput),
      );

      if (isPostgresProvider()) {
        const rows = await searchVerifiedClassificationsPostgres({
          companyId: input.companyId,
          htsCode: input.htsCode,
          status: input.status,
          q: input.q,
          limit: input.limit ?? 25,
        });
        const data = rows.map(mapRowFromPostgres);
        return { data, meta: { count: data.length } };
      }

      const filters = [];
      if (input.companyId) {
        filters.push(eq(verifiedClassifications.companyId, input.companyId));
      }
      if (input.htsCode) {
        filters.push(
          like(verifiedClassifications.confirmedHtsCode, `${input.htsCode}%`),
        );
      }
      if (input.status) {
        filters.push(
          eq(verifiedClassifications.verificationStatus, input.status),
        );
      }
      if (input.q) {
        const pattern = `%${input.q.toLowerCase()}%`;
        filters.push(
          sql`(
            lower(${verifiedClassifications.originalDescription}) like ${pattern}
            or lower(${verifiedClassifications.normalizedDescription}) like ${pattern}
            or lower(coalesce(${verifiedClassifications.sku}, '')) like ${pattern}
            or lower(coalesce(${verifiedClassifications.manufacturer}, '')) like ${pattern}
            or lower(${verifiedClassifications.confirmedHtsCode}) like ${pattern}
          )`,
        );
      }

      const rows = await database
        .select()
        .from(verifiedClassifications)
        .where(filters.length ? and(...filters) : sql`1=1`)
        .orderBy(desc(verifiedClassifications.verifiedAt))
        .limit(input.limit ?? 25);

      return { data: rows.map(mapRow), meta: { count: rows.length } };
    },

    async getById(id: string) {
      if (isPostgresProvider()) {
        const record = await getVerifiedClassificationPostgres(id);
        if (!record) {
          throw new HttpError(404, "Verified classification not found");
        }
        const versions = await listVerifiedClassificationVersionsPostgres(id);
        return {
          data: {
            ...mapRowFromPostgres(record),
            versions: versions.map((v) => ({
              id: v.id,
              version: v.version,
              snapshotJson: v.snapshotJson,
              createdAt: toIso(v.createdAt),
            })),
          },
        };
      }

      const rows = await database
        .select()
        .from(verifiedClassifications)
        .where(eq(verifiedClassifications.id, id))
        .limit(1);
      if (!rows[0]) throw new HttpError(404, "Verified classification not found");
      const versions = await database
        .select()
        .from(verifiedClassificationVersions)
        .where(eq(verifiedClassificationVersions.verifiedClassificationId, id))
        .orderBy(desc(verifiedClassificationVersions.version));
      return {
        data: {
          ...mapRow(rows[0]),
          versions: versions.map((v) => ({
            id: v.id,
            version: v.version,
            snapshotJson: v.snapshotJson,
            createdAt: toIso(v.createdAt),
          })),
        },
      };
    },

    async createFromApproved(rawInput: CreateVerifiedClassificationInput) {
      const input = parseOrThrow(
        createVerifiedClassificationSchema.safeParse(rawInput),
      );
      if (input.importToken !== env.htsImportToken) {
        throw new HttpError(
          403,
          "Saving verified classifications requires the local import token.",
        );
      }

      const normalized =
        input.normalizedDescription?.trim() ||
        normalizeClassificationDescription(input.originalDescription);
      const fp = fingerprint({
        normalizedDescription: normalized,
        manufacturer: input.manufacturer,
        manufacturerPartNumber: input.manufacturerPartNumber,
        sku: input.sku,
        material: input.material,
        primaryFunction: input.primaryFunction,
      });

      const now = new Date();
      const id = createId();
      const insertInput = {
        id,
        companyId: input.companyId,
        productId: input.productId ?? null,
        originalDescription: input.originalDescription.trim(),
        normalizedDescription: normalized,
        productFingerprint: fp,
        manufacturer: input.manufacturer?.trim() || null,
        manufacturerPartNumber: input.manufacturerPartNumber?.trim() || null,
        sku: input.sku?.trim() || null,
        material: input.material?.trim() || null,
        primaryFunction: input.primaryFunction?.trim() || null,
        intendedUse: input.intendedUse?.trim() || null,
        technicalCharacteristics:
          input.technicalCharacteristics?.trim() || null,
        confirmedHtsCode: input.confirmedHtsCode.trim(),
        htsEditionId: input.htsEditionId ?? null,
        classificationExplanation:
          input.classificationExplanation?.trim() || null,
        supportingEvidenceJson: input.supportingEvidenceJson ?? "[]",
        cbpRulingReferencesJson: input.cbpRulingReferencesJson ?? "[]",
        reviewerIdentifier: input.reviewerIdentifier?.trim() || null,
        verificationStatus: "current_edition_reviewed" as const,
        verifiedAt: now,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };

      if (isPostgresProvider()) {
        await insertVerifiedClassificationPostgres(insertInput);
        const snapshot = mapRowFromPostgres({
          ...insertInput,
          verificationStatus: insertInput.verificationStatus,
        });
        await insertVerifiedClassificationVersionPostgres({
          id: createId(),
          verifiedClassificationId: id,
          version: 1,
          snapshotJson: JSON.stringify(snapshot),
          createdAt: now,
        });
        return this.getById(id);
      }

      await database.insert(verifiedClassifications).values(insertInput);
      await database.insert(verifiedClassificationVersions).values({
        id: createId(),
        verifiedClassificationId: id,
        version: 1,
        snapshotJson: JSON.stringify(
          mapRow(insertInput as typeof verifiedClassifications.$inferSelect),
        ),
        createdAt: now,
      });
      return this.getById(id);
    },

    async matchForProduct(input: {
      companyId: string;
      description: string;
      manufacturer?: string | null;
      manufacturerPartNumber?: string | null;
      sku?: string | null;
      material?: string | null;
      primaryFunction?: string | null;
      limit?: number;
    }) {
      const rows = isPostgresProvider()
        ? await listVerifiedClassificationsForCompanyPostgres(
            input.companyId,
            200,
          )
        : await database
            .select()
            .from(verifiedClassifications)
            .where(eq(verifiedClassifications.companyId, input.companyId))
            .orderBy(desc(verifiedClassifications.verifiedAt))
            .limit(200);

      const matches = rows
        .map((row) => {
          const mapped = isPostgresProvider()
            ? mapRowFromPostgres(row)
            : mapRow(row);
          const comparison = compareToVerifiedRecord({
            description: input.description,
            manufacturer: input.manufacturer,
            manufacturerPartNumber: input.manufacturerPartNumber,
            sku: input.sku,
            material: input.material,
            primaryFunction: input.primaryFunction,
            companyId: input.companyId,
            record: mapped,
          });
          return { record: mapped, ...comparison };
        })
        .filter((item) => item.label !== "no_verified_match")
        .sort((a, b) => b.score - a.score)
        .slice(0, input.limit ?? 8);

      return { data: matches };
    },

    async markEditionReviewRequired(editionId: string) {
      if (isPostgresProvider()) {
        const edition = await getHtsEditionPostgres(editionId);
        if (!edition) throw new HttpError(404, "HTS edition not found");

        const rows = await listAllVerifiedClassificationsPostgres();
        let marked = 0;
        const updatedAt = new Date();
        for (const row of rows) {
          if (row.htsEditionId === editionId) continue;
          const codeDigits = row.confirmedHtsCode.replace(/\D/g, "");
          const stillPresent = await htsCodePresentInEditionPostgres(
            editionId,
            codeDigits,
          );
          const status = stillPresent
            ? "new_edition_review_required"
            : "code_no_longer_present";
          await updateVerifiedClassificationStatusPostgres(
            row.id,
            status,
            updatedAt,
          );
          marked += 1;
        }
        return { data: { editionId, marked } };
      }

      const edition = await database
        .select()
        .from(htsEditions)
        .where(eq(htsEditions.id, editionId))
        .limit(1);
      if (!edition[0]) throw new HttpError(404, "HTS edition not found");

      const rows = await database.select().from(verifiedClassifications);
      let marked = 0;
      for (const row of rows) {
        if (row.htsEditionId === editionId) continue;
        const codeDigits = row.confirmedHtsCode.replace(/\D/g, "");
        const stillPresent = await database
          .select({ id: htsCodes.id })
          .from(htsCodes)
          .where(
            and(
              eq(htsCodes.editionId, editionId),
              like(htsCodes.normalizedCode, `${codeDigits}%`),
            ),
          )
          .limit(1);

        const status = stillPresent[0]
          ? "new_edition_review_required"
          : "code_no_longer_present";
        await database
          .update(verifiedClassifications)
          .set({
            verificationStatus: status,
            updatedAt: new Date(),
          })
          .where(eq(verifiedClassifications.id, row.id));
        marked += 1;
      }
      return { data: { editionId, marked } };
    },

    async createFromProductConfirmation(input: {
      productId: string;
      selectedHtsCode: string;
      recommendationRunId?: string | null;
      reviewerIdentifier?: string | null;
      explanation?: string | null;
      importToken: string;
    }) {
      if (input.importToken !== env.htsImportToken) {
        throw new HttpError(
          403,
          "Saving verified classifications requires the local import token.",
        );
      }
      let companyId: string;
      let productId: string;
      let description: string;
      let sku: string | null;

      if (isPostgresProvider()) {
        const loaded = await loadProductWithShipmentPostgres(input.productId);
        companyId = loaded.shipment.companyId;
        productId = loaded.product.id;
        description = loaded.product.description;
        sku = loaded.product.sku;
      } else {
        const productRows = await database
          .select({
            product: products,
            shipment: shipments,
          })
          .from(products)
          .innerJoin(shipments, eq(shipments.id, products.shipmentId))
          .where(eq(products.id, input.productId))
          .limit(1);
        const row = productRows[0];
        if (!row) throw new HttpError(404, "Product not found");
        companyId = row.shipment.companyId;
        productId = row.product.id;
        description = row.product.description;
        sku = row.product.sku;
      }

      return this.createFromApproved({
        companyId,
        productId,
        originalDescription: description,
        sku,
        confirmedHtsCode: input.selectedHtsCode,
        classificationExplanation:
          input.explanation ??
          "Saved from explicit human confirmation in ClearEntry review workflow.",
        reviewerIdentifier: input.reviewerIdentifier ?? null,
        supportingEvidenceJson: JSON.stringify([
          {
            type: "human_confirmation",
            recommendationRunId: input.recommendationRunId ?? null,
          },
        ]),
        importToken: input.importToken,
      });
    },
  };
}

export const verifiedClassificationsService =
  createVerifiedClassificationsService();
