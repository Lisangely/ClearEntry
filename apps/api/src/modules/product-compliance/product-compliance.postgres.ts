import {
  productClassificationAttributesSchema,
  productMaterialProfileSchema,
  type ProductComplianceWarning,
  type ProductMaterialProfile,
} from "@clearentry/shared";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import type { ComplianceWarningDraft } from "./evaluate-product-compliance";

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

function boolPg(value: number | string | boolean | null | undefined) {
  if (value == null) return false;
  if (typeof value === "boolean") return value;
  return Number(value) !== 0;
}

function toIso(value: number | string | Date | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return new Date(requireEpochMs(value)).toISOString();
}

type WarningRow = {
  id: string;
  product_id: string;
  shipment_id: string;
  warning_type: string;
  fingerprint: string;
  title: string;
  explanation: string;
  evidence_type: string;
  status: string;
  category: string | null;
  metal_status: string | null;
  fda_category: string | null;
  usmca_status: string | null;
  missing_information_json: string;
  source_references_json: string;
  details_json: string;
  hts_code: string | null;
  review_notes: string | null;
  rule_version: string;
  outdated: number | string | boolean;
  generated_at: number | string;
  updated_at: number | string;
  resolved_at: number | string | null;
};

export function mapWarningRow(
  row: WarningRow,
  product?: { sku: string; description: string } | null,
): ProductComplianceWarning {
  return {
    id: row.id,
    productId: row.product_id,
    shipmentId: row.shipment_id,
    warningType: row.warning_type as ProductComplianceWarning["warningType"],
    fingerprint: row.fingerprint,
    title: row.title,
    explanation: row.explanation,
    evidenceType: row.evidence_type as ProductComplianceWarning["evidenceType"],
    status: row.status as ProductComplianceWarning["status"],
    category: row.category,
    metalStatus: row.metal_status as ProductComplianceWarning["metalStatus"],
    fdaCategory: row.fda_category as ProductComplianceWarning["fdaCategory"],
    usmcaStatus: row.usmca_status as ProductComplianceWarning["usmcaStatus"],
    missingInformation: parseJsonArray(row.missing_information_json),
    sourceReferences: parseJsonArray(row.source_references_json),
    details: parseJsonObject(row.details_json),
    htsCode: row.hts_code,
    reviewNotes: row.review_notes,
    ruleVersion: row.rule_version,
    outdated: boolPg(row.outdated),
    generatedAt: toIso(row.generated_at) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updated_at) ?? new Date(0).toISOString(),
    resolvedAt: toIso(row.resolved_at),
    productSku: product?.sku,
    productDescription: product?.description,
  };
}

type MaterialRow = {
  product_id: string;
  material_composition: string | null;
  contains_steel: number | string | boolean | null;
  contains_aluminum: number | string | boolean | null;
  contains_copper: number | string | boolean | null;
  contains_other_metal: number | string | boolean | null;
  steel_percentage: number | null;
  aluminum_percentage: number | null;
  copper_percentage: number | null;
  material_composition_verified: number | string | boolean;
  material_evidence_source: string | null;
  metal_weight: number | null;
  total_product_weight: number | null;
  applicable_metal_value: number | null;
  country_of_melt_and_pour: string | null;
  country_of_smelt_and_cast: string | null;
};

function mapMaterialRow(row: MaterialRow): ProductMaterialProfile {
  return productMaterialProfileSchema.parse({
    materialComposition: row.material_composition,
    containsSteel:
      row.contains_steel == null ? null : boolPg(row.contains_steel),
    containsAluminum:
      row.contains_aluminum == null ? null : boolPg(row.contains_aluminum),
    containsCopper:
      row.contains_copper == null ? null : boolPg(row.contains_copper),
    containsOtherMetal:
      row.contains_other_metal == null ? null : boolPg(row.contains_other_metal),
    steelPercentage: row.steel_percentage,
    aluminumPercentage: row.aluminum_percentage,
    copperPercentage: row.copper_percentage,
    materialCompositionVerified: boolPg(row.material_composition_verified),
    materialEvidenceSource: row.material_evidence_source,
    metalWeight: row.metal_weight,
    totalProductWeight: row.total_product_weight,
    applicableMetalValue: row.applicable_metal_value,
    countryOfMeltAndPour: row.country_of_melt_and_pour,
    countryOfSmeltAndCast: row.country_of_smelt_and_cast,
  });
}

export type ScreeningProductRow = {
  id: string;
  shipment_id: string;
  sku: string;
  description: string;
  product_name: string | null;
  hts_code: string | null;
  country_of_origin: string;
};

export async function findProductForScreeningPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ScreeningProductRow>(
    `SELECT id, shipment_id, sku, description, product_name, hts_code, country_of_origin
     FROM products WHERE id = $1 LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function listProductsForShipmentPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<ScreeningProductRow>(
    `SELECT id, shipment_id, sku, description, product_name, hts_code, country_of_origin
     FROM products WHERE shipment_id = $1`,
    [shipmentId],
  );
  return result.rows;
}

export async function shipmentExistsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ id: string }>(
    `SELECT id FROM shipments WHERE id = $1 LIMIT 1`,
    [shipmentId],
  );
  return Boolean(result.rows[0]);
}

export async function loadAttributesPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ attributes_json: string }>(
    `SELECT attributes_json FROM product_classification_attributes
     WHERE product_id = $1 LIMIT 1`,
    [productId],
  );
  const row = result.rows[0];
  if (!row) return {};
  return productClassificationAttributesSchema.parse(
    parseJsonObject(row.attributes_json),
  );
}

export async function loadMaterialProfilePostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<MaterialRow>(
    `SELECT * FROM product_material_profiles WHERE product_id = $1 LIMIT 1`,
    [productId],
  );
  return result.rows[0] ? mapMaterialRow(result.rows[0]) : null;
}

export async function loadConfirmedEnrichedHintsPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    product_type: string | null;
    material: string | null;
    technical_characteristics: string | null;
    intended_use: string | null;
  }>(
    `SELECT product_type, material, technical_characteristics, intended_use
     FROM product_enriched_profiles
     WHERE product_id = $1 AND status = 'confirmed'
     LIMIT 1`,
    [productId],
  );
  const row = result.rows[0];
  if (!row) return {};
  return {
    productType: row.product_type?.trim() || undefined,
    material: row.material?.trim() || undefined,
    technicalSpecs: row.technical_characteristics?.trim() || undefined,
    intendedUse: row.intended_use?.trim() || undefined,
  };
}

export async function shipmentDocumentFlagsPostgres(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ document_type: string }>(
    `SELECT document_type FROM documents WHERE shipment_id = $1`,
    [shipmentId],
  );
  return {
    hasUsmcaCertificateDocument: result.rows.some(
      (row) =>
        row.document_type === "usmca_certificate_of_origin" ||
        row.document_type === "certificate_of_origin",
    ),
    hasTaxCertificateDocument: result.rows.some(
      (row) => row.document_type === "tax_certificate",
    ),
  };
}

export async function listWarningsForProductPostgres(
  productId: string,
  options?: { excludeOutdated?: boolean },
) {
  const pool = getAppPostgresPool();
  const result = options?.excludeOutdated
    ? await pool.query<WarningRow>(
        `SELECT * FROM product_compliance_warnings
         WHERE product_id = $1 AND outdated = 0`,
        [productId],
      )
    : await pool.query<WarningRow>(
        `SELECT * FROM product_compliance_warnings WHERE product_id = $1`,
        [productId],
      );
  return result.rows;
}

export async function listWarningsForShipmentPostgres(
  shipmentId: string,
  excludeOutdated: boolean,
) {
  const pool = getAppPostgresPool();
  const result = excludeOutdated
    ? await pool.query<WarningRow>(
        `SELECT * FROM product_compliance_warnings
         WHERE shipment_id = $1 AND outdated = 0`,
        [shipmentId],
      )
    : await pool.query<WarningRow>(
        `SELECT * FROM product_compliance_warnings WHERE shipment_id = $1`,
        [shipmentId],
      );
  return result.rows;
}

export async function persistDraftsPostgres(
  productId: string,
  drafts: ComplianceWarningDraft[],
) {
  const pool = getAppPostgresPool();
  const now = Date.now();
  const existing = await listWarningsForProductPostgres(productId);

  const draftKeys = new Set(
    drafts.map((draft) => `${draft.warningType}:${draft.fingerprint}`),
  );

  for (const row of existing) {
    const key = `${row.warning_type}:${row.fingerprint}`;
    const protectedStatus =
      row.status === "resolved" ||
      row.status === "not_applicable" ||
      row.status === "under_review";
    if (!draftKeys.has(key) && !protectedStatus && !boolPg(row.outdated)) {
      await pool.query(
        `UPDATE product_compliance_warnings
         SET outdated = 1, updated_at = $2 WHERE id = $1`,
        [row.id, now],
      );
    }
  }

  for (const draft of drafts) {
    const match = existing.find(
      (row) =>
        row.warning_type === draft.warningType &&
        row.fingerprint === draft.fingerprint,
    );
    if (match) {
      if (match.status === "resolved" || match.status === "not_applicable") {
        continue;
      }
      await pool.query(
        `UPDATE product_compliance_warnings SET
          title = $2,
          explanation = $3,
          evidence_type = $4,
          category = $5,
          metal_status = $6,
          fda_category = $7,
          usmca_status = $8,
          missing_information_json = $9,
          source_references_json = $10,
          details_json = $11,
          hts_code = $12,
          rule_version = $13,
          outdated = 0,
          updated_at = $14
         WHERE id = $1`,
        [
          match.id,
          draft.title,
          draft.explanation,
          draft.evidenceType,
          draft.category,
          draft.metalStatus,
          draft.fdaCategory,
          draft.usmcaStatus,
          JSON.stringify(draft.missingInformation),
          JSON.stringify(draft.sourceReferences),
          JSON.stringify(draft.details),
          draft.htsCode,
          draft.ruleVersion,
          now,
        ],
      );
      continue;
    }

    await pool.query(
      `INSERT INTO product_compliance_warnings (
        id, product_id, shipment_id, warning_type, fingerprint, title, explanation,
        evidence_type, status, category, metal_status, fda_category, usmca_status,
        missing_information_json, source_references_json, details_json, hts_code,
        rule_version, outdated, generated_at, updated_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,0,$19,$19
      )`,
      [
        createId(),
        draft.productId,
        draft.shipmentId,
        draft.warningType,
        draft.fingerprint,
        draft.title,
        draft.explanation,
        draft.evidenceType,
        draft.status,
        draft.category,
        draft.metalStatus,
        draft.fdaCategory,
        draft.usmcaStatus,
        JSON.stringify(draft.missingInformation),
        JSON.stringify(draft.sourceReferences),
        JSON.stringify(draft.details),
        draft.htsCode,
        draft.ruleVersion,
        now,
      ],
    );
  }
}

export async function findWarningByIdPostgres(warningId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<WarningRow>(
    `SELECT * FROM product_compliance_warnings WHERE id = $1 LIMIT 1`,
    [warningId],
  );
  return result.rows[0] ?? null;
}

export async function updateWarningPostgres(
  warningId: string,
  patch: {
    status?: string;
    reviewNotes?: string | null;
    usmcaStatus?: string | null;
    metalStatus?: string | null;
    resolvedAt: Date | null;
  },
) {
  const pool = getAppPostgresPool();
  const sets: string[] = ["updated_at = $2"];
  const values: unknown[] = [warningId, Date.now()];
  let idx = 3;
  if (patch.status !== undefined) {
    sets.push(`status = $${idx}`);
    values.push(patch.status);
    idx += 1;
  }
  if (patch.reviewNotes !== undefined) {
    sets.push(`review_notes = $${idx}`);
    values.push(patch.reviewNotes);
    idx += 1;
  }
  if (patch.usmcaStatus !== undefined) {
    sets.push(`usmca_status = $${idx}`);
    values.push(patch.usmcaStatus);
    idx += 1;
  }
  if (patch.metalStatus !== undefined) {
    sets.push(`metal_status = $${idx}`);
    values.push(patch.metalStatus);
    idx += 1;
  }
  sets.push(`resolved_at = $${idx}`);
  values.push(patch.resolvedAt ? patch.resolvedAt.getTime() : null);

  await pool.query(
    `UPDATE product_compliance_warnings SET ${sets.join(", ")} WHERE id = $1`,
    values,
  );
}

type MaterialProfileWrite = {
  materialComposition: string | null;
  containsSteel: boolean | null;
  containsAluminum: boolean | null;
  containsCopper: boolean | null;
  containsOtherMetal: boolean | null;
  steelPercentage: number | null;
  aluminumPercentage: number | null;
  copperPercentage: number | null;
  materialCompositionVerified: boolean;
  materialEvidenceSource: string | null;
  metalWeight: number | null;
  totalProductWeight: number | null;
  applicableMetalValue: number | null;
  countryOfMeltAndPour: string | null;
  countryOfSmeltAndCast: string | null;
};

export async function upsertMaterialProfilePostgres(
  productId: string,
  payload: MaterialProfileWrite,
  hasExisting: boolean,
) {
  const pool = getAppPostgresPool();
  const now = Date.now();

  const boolOrNull = (value: boolean | null) =>
    value === null ? null : value ? 1 : 0;

  if (hasExisting) {
    await pool.query(
      `UPDATE product_material_profiles SET
        material_composition = $2,
        contains_steel = $3,
        contains_aluminum = $4,
        contains_copper = $5,
        contains_other_metal = $6,
        steel_percentage = $7,
        aluminum_percentage = $8,
        copper_percentage = $9,
        material_composition_verified = $10,
        material_evidence_source = $11,
        metal_weight = $12,
        total_product_weight = $13,
        applicable_metal_value = $14,
        country_of_melt_and_pour = $15,
        country_of_smelt_and_cast = $16,
        updated_at = $17
       WHERE product_id = $1`,
      [
        productId,
        payload.materialComposition,
        boolOrNull(payload.containsSteel),
        boolOrNull(payload.containsAluminum),
        boolOrNull(payload.containsCopper),
        boolOrNull(payload.containsOtherMetal),
        payload.steelPercentage,
        payload.aluminumPercentage,
        payload.copperPercentage,
        payload.materialCompositionVerified ? 1 : 0,
        payload.materialEvidenceSource,
        payload.metalWeight,
        payload.totalProductWeight,
        payload.applicableMetalValue,
        payload.countryOfMeltAndPour,
        payload.countryOfSmeltAndCast,
        now,
      ],
    );
    return;
  }

  await pool.query(
    `INSERT INTO product_material_profiles (
      product_id, material_composition, contains_steel, contains_aluminum,
      contains_copper, contains_other_metal, steel_percentage, aluminum_percentage,
      copper_percentage, material_composition_verified, material_evidence_source,
      metal_weight, total_product_weight, applicable_metal_value,
      country_of_melt_and_pour, country_of_smelt_and_cast, updated_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
    )`,
    [
      productId,
      payload.materialComposition,
      boolOrNull(payload.containsSteel),
      boolOrNull(payload.containsAluminum),
      boolOrNull(payload.containsCopper),
      boolOrNull(payload.containsOtherMetal),
      payload.steelPercentage,
      payload.aluminumPercentage,
      payload.copperPercentage,
      payload.materialCompositionVerified ? 1 : 0,
      payload.materialEvidenceSource,
      payload.metalWeight,
      payload.totalProductWeight,
      payload.applicableMetalValue,
      payload.countryOfMeltAndPour,
      payload.countryOfSmeltAndCast,
      now,
    ],
  );
}

export async function findMaterialProfileRowPostgres(productId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<MaterialRow>(
    `SELECT * FROM product_material_profiles WHERE product_id = $1 LIMIT 1`,
    [productId],
  );
  return result.rows[0] ?? null;
}

export async function requireProductPostgres(productId: string) {
  const product = await findProductForScreeningPostgres(productId);
  if (!product) throw new HttpError(404, "Product not found");
  return product;
}