import {
  productClassificationAttributesSchema,
  productMaterialProfileSchema,
  updateComplianceWarningSchema,
  updateProductMaterialProfileSchema,
  type ProductComplianceWarning,
  type ProductMaterialProfile,
  type ShipmentComplianceSummary,
} from "@clearentry/shared";
import { and, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  documents,
  productClassificationAttributes,
  productComplianceWarnings,
  productEnrichedProfiles,
  productMaterialProfiles,
  products,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import {
  evaluateProductCompliance,
  type ComplianceWarningDraft,
} from "./evaluate-product-compliance";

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
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function mapWarning(
  row: typeof productComplianceWarnings.$inferSelect,
  product?: { sku: string; description: string } | null,
): ProductComplianceWarning {
  return {
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    warningType: row.warningType as ProductComplianceWarning["warningType"],
    fingerprint: row.fingerprint,
    title: row.title,
    explanation: row.explanation,
    evidenceType: row.evidenceType as ProductComplianceWarning["evidenceType"],
    status: row.status as ProductComplianceWarning["status"],
    category: row.category,
    metalStatus: row.metalStatus as ProductComplianceWarning["metalStatus"],
    fdaCategory: row.fdaCategory as ProductComplianceWarning["fdaCategory"],
    usmcaStatus: row.usmcaStatus as ProductComplianceWarning["usmcaStatus"],
    missingInformation: parseJsonArray(row.missingInformationJson),
    sourceReferences: parseJsonArray(row.sourceReferencesJson),
    details: parseJsonObject(row.detailsJson),
    htsCode: row.htsCode,
    reviewNotes: row.reviewNotes,
    ruleVersion: row.ruleVersion,
    outdated: Boolean(row.outdated),
    generatedAt: toIso(row.generatedAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    resolvedAt: toIso(row.resolvedAt),
    productSku: product?.sku,
    productDescription: product?.description,
  };
}

function mapMaterialProfile(
  row: typeof productMaterialProfiles.$inferSelect,
): ProductMaterialProfile {
  return productMaterialProfileSchema.parse({
    materialComposition: row.materialComposition,
    containsSteel: row.containsSteel,
    containsAluminum: row.containsAluminum,
    containsCopper: row.containsCopper,
    containsOtherMetal: row.containsOtherMetal,
    steelPercentage: row.steelPercentage,
    aluminumPercentage: row.aluminumPercentage,
    copperPercentage: row.copperPercentage,
    materialCompositionVerified: Boolean(row.materialCompositionVerified),
    materialEvidenceSource: row.materialEvidenceSource,
    metalWeight: row.metalWeight,
    totalProductWeight: row.totalProductWeight,
    applicableMetalValue: row.applicableMetalValue,
    countryOfMeltAndPour: row.countryOfMeltAndPour,
    countryOfSmeltAndCast: row.countryOfSmeltAndCast,
  });
}

export function createProductComplianceScreeningService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  async function loadAttributes(productId: string) {
    const rows = await database
      .select()
      .from(productClassificationAttributes)
      .where(eq(productClassificationAttributes.productId, productId))
      .limit(1);
    if (!rows[0]) return {};
    return productClassificationAttributesSchema.parse(
      parseJsonObject(rows[0].attributesJson),
    );
  }

  async function loadMaterialProfile(productId: string) {
    const rows = await database
      .select()
      .from(productMaterialProfiles)
      .where(eq(productMaterialProfiles.productId, productId))
      .limit(1);
    return rows[0] ? mapMaterialProfile(rows[0]) : null;
  }

  async function loadConfirmedEnrichedHints(productId: string) {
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

  async function shipmentDocumentFlags(shipmentId: string) {
    const rows = await database
      .select({ documentType: documents.documentType })
      .from(documents)
      .where(eq(documents.shipmentId, shipmentId));
    return {
      hasUsmcaCertificateDocument: rows.some(
        (row) =>
          row.documentType === "usmca_certificate_of_origin" ||
          row.documentType === "certificate_of_origin",
      ),
      hasTaxCertificateDocument: rows.some(
        (row) => row.documentType === "tax_certificate",
      ),
    };
  }

  async function persistDrafts(
    productId: string,
    drafts: ComplianceWarningDraft[],
  ) {
    const now = new Date();
    const existing = await database
      .select()
      .from(productComplianceWarnings)
      .where(eq(productComplianceWarnings.productId, productId));

    const draftKeys = new Set(
      drafts.map((draft) => `${draft.warningType}:${draft.fingerprint}`),
    );

    for (const row of existing) {
      const key = `${row.warningType}:${row.fingerprint}`;
      const protectedStatus =
        row.status === "resolved" ||
        row.status === "not_applicable" ||
        row.status === "under_review";
      if (!draftKeys.has(key) && !protectedStatus && !row.outdated) {
        await database
          .update(productComplianceWarnings)
          .set({ outdated: true, updatedAt: now })
          .where(eq(productComplianceWarnings.id, row.id));
      }
    }

    for (const draft of drafts) {
      const match = existing.find(
        (row) =>
          row.warningType === draft.warningType &&
          row.fingerprint === draft.fingerprint,
      );
      if (match) {
        if (
          match.status === "resolved" ||
          match.status === "not_applicable"
        ) {
          // Preserve human-reviewed decisions; refresh explanation only if still open.
          continue;
        }
        await database
          .update(productComplianceWarnings)
          .set({
            title: draft.title,
            explanation: draft.explanation,
            evidenceType: draft.evidenceType,
            category: draft.category,
            metalStatus: draft.metalStatus,
            fdaCategory: draft.fdaCategory,
            usmcaStatus: draft.usmcaStatus,
            missingInformationJson: JSON.stringify(draft.missingInformation),
            sourceReferencesJson: JSON.stringify(draft.sourceReferences),
            detailsJson: JSON.stringify(draft.details),
            htsCode: draft.htsCode,
            ruleVersion: draft.ruleVersion,
            outdated: false,
            updatedAt: now,
          })
          .where(eq(productComplianceWarnings.id, match.id));
        continue;
      }

      await database.insert(productComplianceWarnings).values({
        id: createId(),
        productId: draft.productId,
        shipmentId: draft.shipmentId,
        warningType: draft.warningType,
        fingerprint: draft.fingerprint,
        title: draft.title,
        explanation: draft.explanation,
        evidenceType: draft.evidenceType,
        status: draft.status,
        category: draft.category,
        metalStatus: draft.metalStatus,
        fdaCategory: draft.fdaCategory,
        usmcaStatus: draft.usmcaStatus,
        missingInformationJson: JSON.stringify(draft.missingInformation),
        sourceReferencesJson: JSON.stringify(draft.sourceReferences),
        detailsJson: JSON.stringify(draft.details),
        htsCode: draft.htsCode,
        ruleVersion: draft.ruleVersion,
        outdated: false,
        generatedAt: now,
        updatedAt: now,
      });
    }
  }

  async function screenProduct(productId: string) {
    const rows = await database
      .select({ product: products })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    const product = rows[0]?.product;
    if (!product) throw new HttpError(404, "Product not found");

    const [attributes, materialProfile, enrichedHints, docFlags] =
      await Promise.all([
        loadAttributes(productId),
        loadMaterialProfile(productId),
        loadConfirmedEnrichedHints(productId),
        shipmentDocumentFlags(product.shipmentId),
      ]);

    const drafts = evaluateProductCompliance({
      productId: product.id,
      shipmentId: product.shipmentId,
      sku: product.sku,
      description: product.description,
      productName: product.productName,
      htsCode: product.htsCode,
      countryOfOrigin: product.countryOfOrigin,
      attributes: {
        ...enrichedHints,
        ...attributes,
        // Prefer stored attributes over provisional enriched blanks.
        productType:
          attributes.productType ??
          enrichedHints.productType ??
          product.productName ??
          null,
        material: attributes.material ?? enrichedHints.material ?? null,
        technicalSpecs:
          attributes.technicalSpecs ?? enrichedHints.technicalSpecs ?? null,
        intendedUse:
          attributes.intendedUse ?? enrichedHints.intendedUse ?? null,
      },
      materialProfile,
      hasUsmcaCertificateDocument: docFlags.hasUsmcaCertificateDocument,
      hasTaxCertificateDocument: docFlags.hasTaxCertificateDocument,
    });

    await persistDrafts(productId, drafts);

    const warnings = await database
      .select()
      .from(productComplianceWarnings)
      .where(
        and(
          eq(productComplianceWarnings.productId, productId),
          eq(productComplianceWarnings.outdated, false),
        ),
      );

    return {
      data: warnings.map((row) =>
        mapWarning(row, {
          sku: product.sku,
          description: product.description,
        }),
      ),
      meta: {
        draftCount: drafts.length,
        ruleVersion: drafts[0]?.ruleVersion ?? "local-v1",
      },
    };
  }

  return {
    screenProduct,

    async screenShipment(shipmentId: string) {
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

      const all: ProductComplianceWarning[] = [];
      for (const product of productRows) {
        const result = await screenProduct(product.id);
        all.push(...result.data);
      }

      return {
        data: all,
        meta: {
          productsScreened: productRows.length,
          warningCount: all.length,
        },
      };
    },

    async listForProduct(productId: string) {
      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);
      if (!productRows[0]) throw new HttpError(404, "Product not found");
      const rows = await database
        .select()
        .from(productComplianceWarnings)
        .where(eq(productComplianceWarnings.productId, productId));
      return {
        data: rows.map((row) =>
          mapWarning(row, {
            sku: productRows[0]!.sku,
            description: productRows[0]!.description,
          }),
        ),
      };
    },

    async getShipmentSummary(shipmentId: string): Promise<{
      data: ShipmentComplianceSummary;
    }> {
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
      const productMap = new Map(productRows.map((row) => [row.id, row]));

      const warningRows = await database
        .select()
        .from(productComplianceWarnings)
        .where(
          and(
            eq(productComplianceWarnings.shipmentId, shipmentId),
            eq(productComplianceWarnings.outdated, false),
          ),
        );

      const warnings = warningRows.map((row) => {
        const product = productMap.get(row.productId);
        return mapWarning(
          row,
          product
            ? { sku: product.sku, description: product.description }
            : null,
        );
      });

      const unresolved = warnings.filter(
        (warning) =>
          warning.status !== "resolved" &&
          warning.status !== "not_applicable",
      );

      return {
        data: {
          productsScreened: productRows.length,
          metalWorksheetWarnings: unresolved.filter(
            (warning) => warning.warningType === "metal_worksheet",
          ).length,
          fdaWarnings: unresolved.filter(
            (warning) => warning.warningType === "fda_review",
          ).length,
          usmcaReviews: unresolved.filter(
            (warning) => warning.warningType === "usmca_origin",
          ).length,
          unresolvedWarnings: unresolved.length,
          warnings,
        },
      };
    },

    async updateWarning(warningId: string, rawInput: unknown) {
      const input = parseOrThrow(
        updateComplianceWarningSchema.safeParse(rawInput),
      );
      const rows = await database
        .select()
        .from(productComplianceWarnings)
        .where(eq(productComplianceWarnings.id, warningId))
        .limit(1);
      const existing = rows[0];
      if (!existing) throw new HttpError(404, "Compliance warning not found");

      if (
        (input.status === "resolved" || input.status === "not_applicable") &&
        !input.reviewNotes?.trim() &&
        !existing.reviewNotes?.trim()
      ) {
        throw new HttpError(
          400,
          "Supporting notes are required when resolving a compliance warning",
          { field: "reviewNotes" },
        );
      }

      const now = new Date();
      const nextStatus = input.status ?? existing.status;
      await database
        .update(productComplianceWarnings)
        .set({
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.reviewNotes !== undefined
            ? { reviewNotes: input.reviewNotes }
            : {}),
          ...(input.usmcaStatus !== undefined
            ? { usmcaStatus: input.usmcaStatus }
            : {}),
          ...(input.metalStatus !== undefined
            ? { metalStatus: input.metalStatus }
            : {}),
          resolvedAt:
            nextStatus === "resolved" || nextStatus === "not_applicable"
              ? now
              : existing.resolvedAt,
          updatedAt: now,
        })
        .where(eq(productComplianceWarnings.id, warningId));

      const updated = await database
        .select()
        .from(productComplianceWarnings)
        .where(eq(productComplianceWarnings.id, warningId))
        .limit(1);
      return { data: mapWarning(updated[0]!) };
    },

    async getMaterialProfile(productId: string) {
      const productRows = await database
        .select({ id: products.id })
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);
      if (!productRows[0]) throw new HttpError(404, "Product not found");
      const profile = await loadMaterialProfile(productId);
      return { data: profile };
    },

    async upsertMaterialProfile(productId: string, rawInput: unknown) {
      const input = parseOrThrow(
        updateProductMaterialProfileSchema.safeParse(rawInput),
      );
      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);
      if (!productRows[0]) throw new HttpError(404, "Product not found");

      const now = new Date();
      const existing = await database
        .select()
        .from(productMaterialProfiles)
        .where(eq(productMaterialProfiles.productId, productId))
        .limit(1);

      const payload = {
        materialComposition: input.materialComposition ?? null,
        containsSteel: input.containsSteel ?? null,
        containsAluminum: input.containsAluminum ?? null,
        containsCopper: input.containsCopper ?? null,
        containsOtherMetal: input.containsOtherMetal ?? null,
        steelPercentage: input.steelPercentage ?? null,
        aluminumPercentage: input.aluminumPercentage ?? null,
        copperPercentage: input.copperPercentage ?? null,
        materialCompositionVerified:
          input.materialCompositionVerified ?? false,
        materialEvidenceSource: input.materialEvidenceSource ?? null,
        metalWeight: input.metalWeight ?? null,
        totalProductWeight: input.totalProductWeight ?? null,
        applicableMetalValue: input.applicableMetalValue ?? null,
        countryOfMeltAndPour: input.countryOfMeltAndPour ?? null,
        countryOfSmeltAndCast: input.countryOfSmeltAndCast ?? null,
        updatedAt: now,
      };

      if (existing[0]) {
        await database
          .update(productMaterialProfiles)
          .set({
            ...payload,
            materialComposition:
              input.materialComposition !== undefined
                ? input.materialComposition
                : existing[0].materialComposition,
            containsSteel:
              input.containsSteel !== undefined
                ? input.containsSteel
                : existing[0].containsSteel,
            containsAluminum:
              input.containsAluminum !== undefined
                ? input.containsAluminum
                : existing[0].containsAluminum,
            containsCopper:
              input.containsCopper !== undefined
                ? input.containsCopper
                : existing[0].containsCopper,
            containsOtherMetal:
              input.containsOtherMetal !== undefined
                ? input.containsOtherMetal
                : existing[0].containsOtherMetal,
            steelPercentage:
              input.steelPercentage !== undefined
                ? input.steelPercentage
                : existing[0].steelPercentage,
            aluminumPercentage:
              input.aluminumPercentage !== undefined
                ? input.aluminumPercentage
                : existing[0].aluminumPercentage,
            copperPercentage:
              input.copperPercentage !== undefined
                ? input.copperPercentage
                : existing[0].copperPercentage,
            materialCompositionVerified:
              input.materialCompositionVerified !== undefined
                ? input.materialCompositionVerified
                : existing[0].materialCompositionVerified,
            materialEvidenceSource:
              input.materialEvidenceSource !== undefined
                ? input.materialEvidenceSource
                : existing[0].materialEvidenceSource,
            metalWeight:
              input.metalWeight !== undefined
                ? input.metalWeight
                : existing[0].metalWeight,
            totalProductWeight:
              input.totalProductWeight !== undefined
                ? input.totalProductWeight
                : existing[0].totalProductWeight,
            applicableMetalValue:
              input.applicableMetalValue !== undefined
                ? input.applicableMetalValue
                : existing[0].applicableMetalValue,
            countryOfMeltAndPour:
              input.countryOfMeltAndPour !== undefined
                ? input.countryOfMeltAndPour
                : existing[0].countryOfMeltAndPour,
            countryOfSmeltAndCast:
              input.countryOfSmeltAndCast !== undefined
                ? input.countryOfSmeltAndCast
                : existing[0].countryOfSmeltAndCast,
          })
          .where(eq(productMaterialProfiles.productId, productId));
      } else {
        await database.insert(productMaterialProfiles).values({
          productId,
          ...payload,
        });
      }

      await screenProduct(productId);
      const profile = await loadMaterialProfile(productId);
      return { data: profile };
    },

    async listRequiredDocuments(shipmentId: string) {
      const summary = await this.getShipmentSummary(shipmentId);
      const unresolved = summary.data.warnings.filter(
        (warning) =>
          warning.status !== "resolved" &&
          warning.status !== "not_applicable",
      );
      const required: Array<{
        documentType: string;
        reason: string;
        warningIds: string[];
      }> = [];

      const metalIds = unresolved
        .filter((warning) => warning.warningType === "metal_worksheet")
        .map((warning) => warning.id);
      if (metalIds.length > 0) {
        required.push({
          documentType: "metal_content_worksheet",
          reason: "Metal worksheet / composition support may be needed",
          warningIds: metalIds,
        });
      }
      const fdaIds = unresolved
        .filter((warning) => warning.warningType === "fda_review")
        .map((warning) => warning.id);
      if (fdaIds.length > 0) {
        required.push({
          documentType: "fda_supporting_documentation",
          reason: "FDA supporting documentation may be needed",
          warningIds: fdaIds,
        });
      }
      const usmcaIds = unresolved
        .filter((warning) => warning.warningType === "usmca_origin")
        .map((warning) => warning.id);
      if (usmcaIds.length > 0) {
        required.push({
          documentType: "usmca_certificate_of_origin",
          reason:
            "USMCA Certification of Origin may be needed if preferential treatment is claimed (separate from tax certificates)",
          warningIds: usmcaIds,
        });
      }

      return { data: required };
    },

    async screenProductsByIds(productIds: string[]) {
      if (productIds.length === 0) return;
      const unique = [...new Set(productIds)];
      for (const productId of unique) {
        try {
          await screenProduct(productId);
        } catch {
          // Best-effort for bulk import hooks.
        }
      }
    },
  };
}

export const productComplianceScreeningService =
  createProductComplianceScreeningService();
