import {
  profileToClassificationAttributes,
  productClassificationAttributesSchema,
  updateProductClassificationProfileSchema,
  type ProductClassificationProfileInput,
  type UpdateProductClassificationProfileInput,
} from "@clearentry/shared";
import { eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import {
  classificationEvidence,
  productClassificationAttributes,
  productClassificationProfiles,
  products,
} from "../../database/schema";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import { understandProduct } from "./product-understanding";
import {
  getClassificationProfilePostgres,
  insertClassificationEvidencePostgres,
  listClassificationEvidencePostgres,
  loadProductPostgres,
  upsertClassificationProfilePostgres,
} from "./hts-satellites.postgres";
import {
  loadClassificationAttributesPostgres,
  saveClassificationAttributesPostgres,
} from "./hts-recommendation.postgres";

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

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function asBool(value: number | string | boolean | null | undefined) {
  if (typeof value === "boolean") return value;
  if (value == null) return null;
  return Number(value) === 1;
}

export function createClassificationProfileService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  async function loadProduct(productId: string) {
    if (isPostgresProvider()) {
      return loadProductPostgres(productId);
    }
    const rows = await database
      .select()
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!rows[0]) throw new HttpError(404, "Product not found");
    return rows[0];
  }

  return {
    async getProfile(productId: string) {
      const product = await loadProduct(productId);

      let profile: {
        productType: string | null;
        primaryFunction: string | null;
        intendedUse: string | null;
        material: string | null;
        construction: string | null;
        composition: string | null;
        capacity: string | null;
        dimensions: string | null;
        weight: string | null;
        technicalSpecs: string | null;
        powerRating: string | null;
        isCompleteUnit: boolean | null;
        articleRole: string | null;
        verifiedAttributesJson: string;
        notes: string | null;
        updatedAt: Date | null;
      } | null = null;

      let attributes: Record<string, unknown> = {};

      if (isPostgresProvider()) {
        const pgProfile = await getClassificationProfilePostgres(productId);
        if (pgProfile) {
          profile = {
            productType: pgProfile.product_type,
            primaryFunction: pgProfile.primary_function,
            intendedUse: pgProfile.intended_use,
            material: pgProfile.material,
            construction: pgProfile.construction,
            composition: pgProfile.composition,
            capacity: pgProfile.capacity,
            dimensions: pgProfile.dimensions,
            weight: pgProfile.weight,
            technicalSpecs: pgProfile.technical_specs,
            powerRating: pgProfile.power_rating,
            isCompleteUnit: asBool(pgProfile.is_complete_unit),
            articleRole: pgProfile.article_role,
            verifiedAttributesJson: pgProfile.verified_attributes_json,
            notes: pgProfile.notes,
            updatedAt: new Date(Number(pgProfile.updated_at)),
          };
        }
        attributes = await loadClassificationAttributesPostgres(productId);
      } else {
        const profileRows = await database
          .select()
          .from(productClassificationProfiles)
          .where(eq(productClassificationProfiles.productId, productId))
          .limit(1);
        const attrRows = await database
          .select()
          .from(productClassificationAttributes)
          .where(eq(productClassificationAttributes.productId, productId))
          .limit(1);

        if (attrRows[0]) {
          try {
            attributes = productClassificationAttributesSchema.parse(
              JSON.parse(attrRows[0].attributesJson),
            );
          } catch {
            attributes = {};
          }
        }
        if (profileRows[0]) {
          profile = {
            productType: profileRows[0].productType,
            primaryFunction: profileRows[0].primaryFunction,
            intendedUse: profileRows[0].intendedUse,
            material: profileRows[0].material,
            construction: profileRows[0].construction,
            composition: profileRows[0].composition,
            capacity: profileRows[0].capacity,
            dimensions: profileRows[0].dimensions,
            weight: profileRows[0].weight,
            technicalSpecs: profileRows[0].technicalSpecs,
            powerRating: profileRows[0].powerRating,
            isCompleteUnit: profileRows[0].isCompleteUnit,
            articleRole: profileRows[0].articleRole,
            verifiedAttributesJson: profileRows[0].verifiedAttributesJson,
            notes: profileRows[0].notes,
            updatedAt: profileRows[0].updatedAt,
          };
        }
      }

      const profileView: ProductClassificationProfileInput & {
        verifiedAttributeKeys: string[];
        updatedAt: string | null;
      } = {
        productType: profile?.productType ?? null,
        primaryFunction: profile?.primaryFunction ?? null,
        intendedUse: profile?.intendedUse ?? null,
        material: profile?.material ?? null,
        construction: profile?.construction ?? null,
        composition: profile?.composition ?? null,
        capacity: profile?.capacity ?? null,
        dimensions: profile?.dimensions ?? null,
        weight: profile?.weight ?? null,
        technicalSpecs: profile?.technicalSpecs ?? null,
        powerRating: profile?.powerRating ?? null,
        isCompleteUnit: profile?.isCompleteUnit ?? null,
        articleRole:
          (profile?.articleRole as ProductClassificationProfileInput["articleRole"]) ??
          null,
        notes: profile?.notes ?? null,
        verifiedAttributeKeys: parseJsonArray(profile?.verifiedAttributesJson),
        updatedAt: profile?.updatedAt ? toIso(profile.updatedAt) : null,
      };

      const understanding = understandProduct({
        description: product.description,
        attributes: {
          ...attributes,
          productType:
            profileView.productType ??
            (attributes as { productType?: string | null }).productType,
          material:
            profileView.material ??
            (attributes as { material?: string | null }).material,
          intendedUse:
            profileView.intendedUse ??
            (attributes as { intendedUse?: string | null }).intendedUse,
          technicalSpecs:
            profileView.technicalSpecs ??
            (attributes as { technicalSpecs?: string | null }).technicalSpecs,
        },
      });

      return {
        data: {
          productId,
          originalDescription: product.description,
          profile: profileView,
          attributes,
          understanding: {
            mainProductType: understanding.mainProductType,
            primaryFunction: understanding.primaryFunction,
            intendedUse: understanding.intendedUse,
            targetObject: understanding.targetObject,
            explicitMaterial: understanding.explicitMaterial,
            inferredMaterialPossibilities:
              understanding.inferredMaterialPossibilities,
            categories: understanding.categories,
            missingCriticalInformation:
              understanding.missingCriticalInformation,
            ambiguities: understanding.ambiguities,
            explicitFacts: understanding.explicitFacts,
            inferredPossibilities: understanding.inferredPossibilities,
          },
        },
      };
    },

    async updateProfile(
      productId: string,
      rawInput: UpdateProductClassificationProfileInput,
    ) {
      await loadProduct(productId);
      const input = parseOrThrow(
        updateProductClassificationProfileSchema.safeParse(rawInput),
      );
      const now = new Date();

      if (isPostgresProvider()) {
        const existing = await getClassificationProfilePostgres(productId);
        const verified =
          input.verifiedAttributeKeys ??
          parseJsonArray(existing?.verified_attributes_json);
        const values = {
          productType: input.productType ?? existing?.product_type ?? null,
          primaryFunction:
            input.primaryFunction ?? existing?.primary_function ?? null,
          intendedUse: input.intendedUse ?? existing?.intended_use ?? null,
          material: input.material ?? existing?.material ?? null,
          construction: input.construction ?? existing?.construction ?? null,
          composition: input.composition ?? existing?.composition ?? null,
          capacity: input.capacity ?? existing?.capacity ?? null,
          dimensions: input.dimensions ?? existing?.dimensions ?? null,
          weight: input.weight ?? existing?.weight ?? null,
          technicalSpecs:
            input.technicalSpecs ?? existing?.technical_specs ?? null,
          powerRating: input.powerRating ?? existing?.power_rating ?? null,
          isCompleteUnit:
            input.isCompleteUnit ?? asBool(existing?.is_complete_unit),
          articleRole: input.articleRole ?? existing?.article_role ?? null,
          verifiedAttributesJson: JSON.stringify(verified),
          notes: input.notes ?? existing?.notes ?? null,
          updatedAt: now,
        };
        await upsertClassificationProfilePostgres({
          productId,
          ...values,
        });
        if (input.mergeWithAttributes !== false) {
          const attrs = profileToClassificationAttributes(values);
          await saveClassificationAttributesPostgres(productId, attrs);
        }
        return this.getProfile(productId);
      }

      const existing = await database
        .select()
        .from(productClassificationProfiles)
        .where(eq(productClassificationProfiles.productId, productId))
        .limit(1);

      const verified = input.verifiedAttributeKeys ?? parseJsonArray(
        existing[0]?.verifiedAttributesJson,
      );

      const values = {
        productType: input.productType ?? existing[0]?.productType ?? null,
        primaryFunction:
          input.primaryFunction ?? existing[0]?.primaryFunction ?? null,
        intendedUse: input.intendedUse ?? existing[0]?.intendedUse ?? null,
        material: input.material ?? existing[0]?.material ?? null,
        construction: input.construction ?? existing[0]?.construction ?? null,
        composition: input.composition ?? existing[0]?.composition ?? null,
        capacity: input.capacity ?? existing[0]?.capacity ?? null,
        dimensions: input.dimensions ?? existing[0]?.dimensions ?? null,
        weight: input.weight ?? existing[0]?.weight ?? null,
        technicalSpecs:
          input.technicalSpecs ?? existing[0]?.technicalSpecs ?? null,
        powerRating: input.powerRating ?? existing[0]?.powerRating ?? null,
        isCompleteUnit:
          input.isCompleteUnit ?? existing[0]?.isCompleteUnit ?? null,
        articleRole: input.articleRole ?? existing[0]?.articleRole ?? null,
        verifiedAttributesJson: JSON.stringify(verified),
        notes: input.notes ?? existing[0]?.notes ?? null,
        updatedAt: now,
      };

      if (existing[0]) {
        await database
          .update(productClassificationProfiles)
          .set(values)
          .where(eq(productClassificationProfiles.productId, productId));
      } else {
        await database.insert(productClassificationProfiles).values({
          productId,
          ...values,
        });
      }

      if (input.mergeWithAttributes !== false) {
        const attrs = profileToClassificationAttributes(values);
        const attrExisting = await database
          .select()
          .from(productClassificationAttributes)
          .where(eq(productClassificationAttributes.productId, productId))
          .limit(1);
        if (attrExisting[0]) {
          let previous = {};
          try {
            previous = JSON.parse(attrExisting[0].attributesJson) as object;
          } catch {
            previous = {};
          }
          await database
            .update(productClassificationAttributes)
            .set({
              attributesJson: JSON.stringify({ ...previous, ...attrs }),
              updatedAt: now,
            })
            .where(eq(productClassificationAttributes.productId, productId));
        } else {
          await database.insert(productClassificationAttributes).values({
            productId,
            attributesJson: JSON.stringify(attrs),
            updatedAt: now,
          });
        }
      }

      return this.getProfile(productId);
    },

    async listEvidence(productId: string) {
      await loadProduct(productId);
      if (isPostgresProvider()) {
        const rows = await listClassificationEvidencePostgres(productId);
        return {
          data: rows.map((row) => ({
            id: row.id,
            productId: row.productId,
            recommendationRunId: row.recommendationRunId,
            evidenceType: row.evidenceType,
            sourceReference: row.sourceReference,
            supportingFacts: row.supportingFacts,
            conflictingFacts: row.conflictingFacts,
            reviewStatus: row.reviewStatus,
            payload: (() => {
              try {
                return JSON.parse(row.payloadJson) as unknown;
              } catch {
                return {};
              }
            })(),
            createdAt: toIso(row.createdAt),
          })),
        };
      }
      const rows = await database
        .select()
        .from(classificationEvidence)
        .where(eq(classificationEvidence.productId, productId));
      return {
        data: rows.map((row) => ({
          id: row.id,
          productId: row.productId,
          recommendationRunId: row.recommendationRunId,
          evidenceType: row.evidenceType,
          sourceReference: row.sourceReference,
          supportingFacts: parseJsonArray(row.supportingFactsJson),
          conflictingFacts: parseJsonArray(row.conflictingFactsJson),
          reviewStatus: row.reviewStatus,
          payload: (() => {
            try {
              return JSON.parse(row.payloadJson) as unknown;
            } catch {
              return {};
            }
          })(),
          createdAt: toIso(row.createdAt),
        })),
      };
    },

    async recordEvidence(input: {
      productId: string;
      recommendationRunId?: string | null;
      evidenceType: string;
      sourceReference?: string | null;
      supportingFacts?: string[];
      conflictingFacts?: string[];
      payload?: Record<string, unknown>;
    }) {
      const id = createId();
      const payload = {
        id,
        productId: input.productId,
        recommendationRunId: input.recommendationRunId ?? null,
        evidenceType: input.evidenceType,
        sourceReference: input.sourceReference ?? null,
        supportingFactsJson: JSON.stringify(input.supportingFacts ?? []),
        conflictingFactsJson: JSON.stringify(input.conflictingFacts ?? []),
        payloadJson: JSON.stringify(input.payload ?? {}),
        createdAt: new Date(),
      };
      if (isPostgresProvider()) {
        await insertClassificationEvidencePostgres(payload);
        return id;
      }
      await database.insert(classificationEvidence).values({
        ...payload,
        reviewStatus: "suggested",
      });
      return id;
    },
  };
}

export const classificationProfileService =
  createClassificationProfileService();
