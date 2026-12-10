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
import { isPostgresProvider } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import {
  evaluateProductCompliance,
  type ComplianceWarningDraft,
} from "./evaluate-product-compliance";
import * as productCompliancePg from "./product-compliance.postgres";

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
    if (isPostgresProvider()) {
      return productCompliancePg.loadAttributesPostgres(productId);
    }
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
    if (isPostgresProvider()) {
      return productCompliancePg.loadMaterialProfilePostgres(productId);
    }
    const rows = await database
      .select()
      .from(productMaterialProfiles)
      .where(eq(productMaterialProfiles.productId, productId))
      .limit(1);
    return rows[0] ? mapMaterialProfile(rows[0]) : null;
  }

  async function loadConfirmedEnrichedHints(productId: string) {
    if (isPostgresProvider()) {
      return productCompliancePg.loadConfirmedEnrichedHintsPostgres(productId);
    }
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
    if (isPostgresProvider()) {
      return productCompliancePg.shipmentDocumentFlagsPostgres(shipmentId);
    }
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
    if (isPostgresProvider()) {
      await productCompliancePg.persistDraftsPostgres(productId, drafts);
      return;
    }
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
    type ScreeningProduct = {
      id: string;
      shipmentId: string;
      sku: string;
      description: string;
      productName: string | null;
      htsCode: string | null;
      countryOfOrigin: string;
    };

    let screeningProduct: ScreeningProduct;
    if (isPostgresProvider()) {
      const product =
        await productCompliancePg.findProductForScreeningPostgres(productId);
      if (!product) throw new HttpError(404, "Product not found");
      screeningProduct = {
        id: product.id,
        shipmentId: product.shipment_id,
        sku: product.sku,
        description: product.description,
        productName: product.product_name,
        htsCode: product.hts_code,
        countryOfOrigin: product.country_of_origin,
      };
    } else {
      const product = (
        await database
          .select({ product: products })
          .from(products)
          .where(eq(products.id, productId))
          .limit(1)
      )[0]?.product;
      if (!product) throw new HttpError(404, "Product not found");
      screeningProduct = {
        id: product.id,
        shipmentId: product.shipmentId,
        sku: product.sku,
        description: product.description,
        productName: product.productName,
        htsCode: product.htsCode,
        countryOfOrigin: product.countryOfOrigin,
      };
    }

    const [attributes, materialProfile, enrichedHints, docFlags] =
      await Promise.all([
        loadAttributes(productId),
        loadMaterialProfile(productId),
        loadConfirmedEnrichedHints(productId),
        shipmentDocumentFlags(screeningProduct.shipmentId),
      ]);

    const drafts = evaluateProductCompliance({
      productId: screeningProduct.id,
      shipmentId: screeningProduct.shipmentId,
      sku: screeningProduct.sku,
      description: screeningProduct.description,
      productName: screeningProduct.productName,
      htsCode: screeningProduct.htsCode,
      countryOfOrigin: screeningProduct.countryOfOrigin,
      attributes: {
        ...enrichedHints,
        ...attributes,
        // Prefer stored attributes over provisional enriched blanks.
        productType:
          attributes.productType ??
          enrichedHints.productType ??
          screeningProduct.productName ??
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

    if (isPostgresProvider()) {
      const warnings = await productCompliancePg.listWarningsForProductPostgres(
        productId,
        { excludeOutdated: true },
      );
      return {
        data: warnings.map((row) =>
          productCompliancePg.mapWarningRow(row, {
            sku: screeningProduct.sku,
            description: screeningProduct.description,
          }),
        ),
        meta: {
          draftCount: drafts.length,
          ruleVersion: drafts[0]?.ruleVersion ?? "local-v1",
        },
      };
    }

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
          sku: screeningProduct.sku,
          description: screeningProduct.description,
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
      const shipmentOk = isPostgresProvider()
        ? await productCompliancePg.shipmentExistsPostgres(shipmentId)
        : Boolean(
            (
              await database
                .select({ id: shipments.id })
                .from(shipments)
                .where(eq(shipments.id, shipmentId))
                .limit(1)
            )[0],
          );
      if (!shipmentOk) throw new HttpError(404, "Shipment not found");

      const productRows = isPostgresProvider()
        ? await productCompliancePg.listProductsForShipmentPostgres(shipmentId)
        : await database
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
      if (isPostgresProvider()) {
        const product =
          await productCompliancePg.requireProductPostgres(productId);
        const rows =
          await productCompliancePg.listWarningsForProductPostgres(productId);
        return {
          data: rows.map((row) =>
            productCompliancePg.mapWarningRow(row, {
              sku: product.sku,
              description: product.description,
            }),
          ),
        };
      }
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
      const shipmentOk = isPostgresProvider()
        ? await productCompliancePg.shipmentExistsPostgres(shipmentId)
        : Boolean(
            (
              await database
                .select({ id: shipments.id })
                .from(shipments)
                .where(eq(shipments.id, shipmentId))
                .limit(1)
            )[0],
          );
      if (!shipmentOk) throw new HttpError(404, "Shipment not found");

      const productRows = isPostgresProvider()
        ? await productCompliancePg.listProductsForShipmentPostgres(shipmentId)
        : await database
            .select()
            .from(products)
            .where(eq(products.shipmentId, shipmentId));

      let warnings: ProductComplianceWarning[];
      if (isPostgresProvider()) {
        const pgProducts =
          productRows as productCompliancePg.ScreeningProductRow[];
        const warningRows =
          await productCompliancePg.listWarningsForShipmentPostgres(
            shipmentId,
            true,
          );
        warnings = warningRows.map((row) => {
          const product = pgProducts.find((item) => item.id === row.product_id);
          return productCompliancePg.mapWarningRow(
            row,
            product
              ? { sku: product.sku, description: product.description }
              : null,
          );
        });
      } else {
        const sqliteProducts = productRows as Array<
          typeof products.$inferSelect
        >;
        const productMap = new Map(
          sqliteProducts.map((row) => [row.id, row]),
        );
        const warningRows = await database
          .select()
          .from(productComplianceWarnings)
          .where(
            and(
              eq(productComplianceWarnings.shipmentId, shipmentId),
              eq(productComplianceWarnings.outdated, false),
            ),
          );
        warnings = warningRows.map((row) => {
          const product = productMap.get(row.productId);
          return mapWarning(
            row,
            product
              ? { sku: product.sku, description: product.description }
              : null,
          );
        });
      }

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
      if (isPostgresProvider()) {
        const existing =
          await productCompliancePg.findWarningByIdPostgres(warningId);
        if (!existing) throw new HttpError(404, "Compliance warning not found");
        if (
          (input.status === "resolved" || input.status === "not_applicable") &&
          !input.reviewNotes?.trim() &&
          !existing.review_notes?.trim()
        ) {
          throw new HttpError(
            400,
            "Supporting notes are required when resolving a compliance warning",
            { field: "reviewNotes" },
          );
        }
        const now = new Date();
        const nextStatus = input.status ?? existing.status;
        await productCompliancePg.updateWarningPostgres(warningId, {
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
              : existing.resolved_at
                ? new Date(Number(existing.resolved_at))
                : null,
        });
        const updated =
          await productCompliancePg.findWarningByIdPostgres(warningId);
        return { data: productCompliancePg.mapWarningRow(updated!) };
      }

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
      if (isPostgresProvider()) {
        await productCompliancePg.requireProductPostgres(productId);
      } else {
        const productRows = await database
          .select({ id: products.id })
          .from(products)
          .where(eq(products.id, productId))
          .limit(1);
        if (!productRows[0]) throw new HttpError(404, "Product not found");
      }
      const profile = await loadMaterialProfile(productId);
      return { data: profile };
    },

    async upsertMaterialProfile(productId: string, rawInput: unknown) {
      const input = parseOrThrow(
        updateProductMaterialProfileSchema.safeParse(rawInput),
      );
      if (isPostgresProvider()) {
        await productCompliancePg.requireProductPostgres(productId);
      } else {
        const productRows = await database
          .select()
          .from(products)
          .where(eq(products.id, productId))
          .limit(1);
        if (!productRows[0]) throw new HttpError(404, "Product not found");
      }

      const existingSqlite = isPostgresProvider()
        ? null
        : (
            await database
              .select()
              .from(productMaterialProfiles)
              .where(eq(productMaterialProfiles.productId, productId))
              .limit(1)
          )[0];
      const existingPg = isPostgresProvider()
        ? await productCompliancePg.findMaterialProfileRowPostgres(productId)
        : null;

      const merged = {
        materialComposition:
          input.materialComposition !== undefined
            ? input.materialComposition
            : (existingSqlite?.materialComposition ??
              existingPg?.material_composition ??
              null),
        containsSteel:
          input.containsSteel !== undefined
            ? input.containsSteel
            : (existingSqlite?.containsSteel ??
              (existingPg?.contains_steel == null
                ? null
                : Boolean(Number(existingPg.contains_steel)))),
        containsAluminum:
          input.containsAluminum !== undefined
            ? input.containsAluminum
            : (existingSqlite?.containsAluminum ??
              (existingPg?.contains_aluminum == null
                ? null
                : Boolean(Number(existingPg.contains_aluminum)))),
        containsCopper:
          input.containsCopper !== undefined
            ? input.containsCopper
            : (existingSqlite?.containsCopper ??
              (existingPg?.contains_copper == null
                ? null
                : Boolean(Number(existingPg.contains_copper)))),
        containsOtherMetal:
          input.containsOtherMetal !== undefined
            ? input.containsOtherMetal
            : (existingSqlite?.containsOtherMetal ??
              (existingPg?.contains_other_metal == null
                ? null
                : Boolean(Number(existingPg.contains_other_metal)))),
        steelPercentage:
          input.steelPercentage !== undefined
            ? input.steelPercentage
            : (existingSqlite?.steelPercentage ??
              existingPg?.steel_percentage ??
              null),
        aluminumPercentage:
          input.aluminumPercentage !== undefined
            ? input.aluminumPercentage
            : (existingSqlite?.aluminumPercentage ??
              existingPg?.aluminum_percentage ??
              null),
        copperPercentage:
          input.copperPercentage !== undefined
            ? input.copperPercentage
            : (existingSqlite?.copperPercentage ??
              existingPg?.copper_percentage ??
              null),
        materialCompositionVerified:
          input.materialCompositionVerified !== undefined
            ? input.materialCompositionVerified
            : (existingSqlite?.materialCompositionVerified ??
              Boolean(Number(existingPg?.material_composition_verified ?? 0))),
        materialEvidenceSource:
          input.materialEvidenceSource !== undefined
            ? input.materialEvidenceSource
            : (existingSqlite?.materialEvidenceSource ??
              existingPg?.material_evidence_source ??
              null),
        metalWeight:
          input.metalWeight !== undefined
            ? input.metalWeight
            : (existingSqlite?.metalWeight ?? existingPg?.metal_weight ?? null),
        totalProductWeight:
          input.totalProductWeight !== undefined
            ? input.totalProductWeight
            : (existingSqlite?.totalProductWeight ??
              existingPg?.total_product_weight ??
              null),
        applicableMetalValue:
          input.applicableMetalValue !== undefined
            ? input.applicableMetalValue
            : (existingSqlite?.applicableMetalValue ??
              existingPg?.applicable_metal_value ??
              null),
        countryOfMeltAndPour:
          input.countryOfMeltAndPour !== undefined
            ? input.countryOfMeltAndPour
            : (existingSqlite?.countryOfMeltAndPour ??
              existingPg?.country_of_melt_and_pour ??
              null),
        countryOfSmeltAndCast:
          input.countryOfSmeltAndCast !== undefined
            ? input.countryOfSmeltAndCast
            : (existingSqlite?.countryOfSmeltAndCast ??
              existingPg?.country_of_smelt_and_cast ??
              null),
      };

      if (isPostgresProvider()) {
        await productCompliancePg.upsertMaterialProfilePostgres(
          productId,
          merged,
          Boolean(existingPg),
        );
      } else {
        const now = new Date();
        if (existingSqlite) {
          await database
            .update(productMaterialProfiles)
            .set({ ...merged, updatedAt: now })
            .where(eq(productMaterialProfiles.productId, productId));
        } else {
          await database.insert(productMaterialProfiles).values({
            productId,
            ...merged,
            updatedAt: now,
          });
        }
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
