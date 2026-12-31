import {
  CHAPTER98_RETURNED_GOODS_BASE,
  RETURNED_GOODS_RULE_VERSION,
  normalizeHtsCode,
  type Chapter98ApprovalMethod,
  type Chapter98ClassificationRecord,
  type Chapter98EligibilityStatus,
  type Chapter98ValidationStatus,
  type ReturnedGoodsStatus,
} from "@clearentry/shared";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { getAppPostgresPool, isPostgresProvider } from "../../database/postgres/pool";
import {
  chapter98ClassificationHistory,
  chapter98CompanyReferences,
  htsCodes,
  products,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import {
  mapRegularHtsToChapter98,
  type Chapter98CatalogLine,
} from "./chapter98-suffix-mapping";
import { evaluateReturnedGoodsEligibility } from "./returned-goods-eligibility";
import { getActiveHtsEditionPostgres } from "./hts.postgres";
import { htsEditions } from "../../database/schema";

type ProductReturnedRow = {
  id: string;
  shipmentId: string;
  sku: string;
  productName: string | null;
  description: string;
  htsCode: string | null;
  documentHtsCode: string | null;
  sourceTariffCode: string | null;
  countryOfOrigin: string;
  isReturnedGoods: boolean | number | null;
  documentChapter98HtsCode: string | null;
  chapter98HtsCode: string | null;
  chapter98ValidationStatus: string | null;
  returnedGoodsStatus: string | null;
  returnReason: string | null;
  originalExportDate: string | null;
  returnDate: string | null;
  countryOfExport: string | null;
  returnedGoodsEvidenceJson: string | null;
  chapter98EligibilityStatus: string | null;
  chapter98ReviewNotes: string | null;
  chapter98ApprovalMethod: string | null;
  chapter98HtsEdition: string | null;
  chapter98MappingJson: string | null;
};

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

function parseMapping(raw: string | null | undefined): {
  officialDescription?: string | null;
  mappingEvidence?: string | null;
  alternatives?: Chapter98ClassificationRecord["alternatives"];
  unresolvedRequirements?: string[];
  editionId?: string | null;
} {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as ReturnType<typeof parseMapping>;
  } catch {
    return {};
  }
}

function regularHtsOf(product: ProductReturnedRow): string | null {
  return (
    product.htsCode?.trim() ||
    product.documentHtsCode?.trim() ||
    product.sourceTariffCode?.trim() ||
    null
  );
}

function isReturnedProduct(
  product: ProductReturnedRow,
  shipmentContainsReturned: boolean,
): boolean {
  if (product.isReturnedGoods === true || product.isReturnedGoods === 1) return true;
  if (product.isReturnedGoods === false || product.isReturnedGoods === 0) return false;
  return shipmentContainsReturned && product.returnedGoodsStatus != null
    ? product.returnedGoodsStatus !== "not_returned"
    : false;
}

function editionLabelOf(
  edition: { editionLabel?: string | null } | null | undefined,
): string | null {
  return edition?.editionLabel ?? null;
}

async function loadActiveEdition(database: Database) {
  if (isPostgresProvider()) {
    return getActiveHtsEditionPostgres();
  }
  const rows = await database
    .select()
    .from(htsEditions)
    .where(eq(htsEditions.isActive, true))
    .orderBy(desc(htsEditions.importedAt))
    .limit(1);
  return rows[0] ?? null;
}

async function loadChapter98Catalog(
  editionId: string,
  database: Database,
): Promise<Chapter98CatalogLine[]> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{
      hts_code: string;
      normalized_code: string;
      description: string;
      statistical_suffix: string | null;
      classification_level: string;
      indent: number | null;
    }>(
      `SELECT hts_code, normalized_code, description, statistical_suffix,
              classification_level, indent
       FROM hts_codes
       WHERE edition_id = $1 AND normalized_code LIKE '98010010%'
       ORDER BY normalized_code ASC`,
      [editionId],
    );
    return result.rows.map((row) => ({
      htsCode: row.hts_code,
      normalizedCode: row.normalized_code,
      description: row.description,
      statisticalSuffix: row.statistical_suffix,
      classificationLevel: row.classification_level,
      indent: row.indent,
    }));
  }
  const rows = await database
    .select()
    .from(htsCodes)
    .where(eq(htsCodes.editionId, editionId));
  return rows
    .filter((row) => row.normalizedCode.startsWith("98010010"))
    .map((row) => ({
      htsCode: row.htsCode,
      normalizedCode: row.normalizedCode,
      description: row.description,
      statisticalSuffix: row.statisticalSuffix,
      classificationLevel: row.classificationLevel,
      indent: row.indent,
    }));
}

async function catalogHasCode(
  editionId: string,
  code: string,
  database: Database,
): Promise<Chapter98CatalogLine | null> {
  const normalized = (normalizeHtsCode(code) ?? code).replace(/\D/g, "");
  const lines = await loadChapter98Catalog(editionId, database);
  return lines.find((line) => line.normalizedCode === normalized) ?? null;
}

async function catalogHasRegularCode(
  editionId: string,
  code: string,
  database: Database,
): Promise<boolean> {
  const normalized = (normalizeHtsCode(code) ?? code).replace(/\D/g, "");
  if (normalized.length < 8) return false;
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{ n: string }>(
      `SELECT normalized_code AS n
         FROM hts_codes
        WHERE edition_id = $1
          AND (normalized_code = $2 OR normalized_code LIKE $3)
        LIMIT 1`,
      [editionId, normalized, `${normalized}%`],
    );
    return result.rows.length > 0;
  }
  const rows = await database
    .select({ normalizedCode: htsCodes.normalizedCode })
    .from(htsCodes)
    .where(eq(htsCodes.editionId, editionId));
  return rows.some(
    (row) =>
      row.normalizedCode === normalized ||
      row.normalizedCode.startsWith(normalized),
  );
}

async function loadProduct(
  productId: string,
  database: Database,
): Promise<ProductReturnedRow> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<Record<string, unknown>>(
      `SELECT * FROM products WHERE id = $1 LIMIT 1`,
      [productId],
    );
    const row = result.rows[0];
    if (!row) throw new HttpError(404, "Product not found");
    return {
      id: String(row.id),
      shipmentId: String(row.shipment_id),
      sku: String(row.sku),
      productName: (row.product_name as string | null) ?? null,
      description: String(row.description),
      htsCode: (row.hts_code as string | null) ?? null,
      documentHtsCode: (row.document_hts_code as string | null) ?? null,
      sourceTariffCode: (row.source_tariff_code as string | null) ?? null,
      countryOfOrigin: String(row.country_of_origin),
      isReturnedGoods: (row.is_returned_goods as number | null) ?? null,
      documentChapter98HtsCode:
        (row.document_chapter98_hts_code as string | null) ?? null,
      chapter98HtsCode: (row.chapter98_hts_code as string | null) ?? null,
      chapter98ValidationStatus:
        (row.chapter98_validation_status as string | null) ?? null,
      returnedGoodsStatus: (row.returned_goods_status as string | null) ?? null,
      returnReason: (row.return_reason as string | null) ?? null,
      originalExportDate: (row.original_export_date as string | null) ?? null,
      returnDate: (row.return_date as string | null) ?? null,
      countryOfExport: (row.country_of_export as string | null) ?? null,
      returnedGoodsEvidenceJson:
        (row.returned_goods_evidence_json as string | null) ?? null,
      chapter98EligibilityStatus:
        (row.chapter98_eligibility_status as string | null) ?? null,
      chapter98ReviewNotes: (row.chapter98_review_notes as string | null) ?? null,
      chapter98ApprovalMethod:
        (row.chapter98_approval_method as string | null) ?? null,
      chapter98HtsEdition: (row.chapter98_hts_edition as string | null) ?? null,
      chapter98MappingJson: (row.chapter98_mapping_json as string | null) ?? null,
    };
  }
  const rows = await database
    .select()
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new HttpError(404, "Product not found");
  return {
    id: row.id,
    shipmentId: row.shipmentId,
    sku: row.sku,
    productName: row.productName,
    description: row.description,
    htsCode: row.htsCode,
    documentHtsCode: row.documentHtsCode,
    sourceTariffCode: row.sourceTariffCode,
    countryOfOrigin: row.countryOfOrigin,
    isReturnedGoods: row.isReturnedGoods,
    documentChapter98HtsCode: row.documentChapter98HtsCode,
    chapter98HtsCode: row.chapter98HtsCode,
    chapter98ValidationStatus: row.chapter98ValidationStatus,
    returnedGoodsStatus: row.returnedGoodsStatus,
    returnReason: row.returnReason,
    originalExportDate: row.originalExportDate,
    returnDate: row.returnDate,
    countryOfExport: row.countryOfExport,
    returnedGoodsEvidenceJson: row.returnedGoodsEvidenceJson,
    chapter98EligibilityStatus: row.chapter98EligibilityStatus,
    chapter98ReviewNotes: row.chapter98ReviewNotes,
    chapter98ApprovalMethod: row.chapter98ApprovalMethod,
    chapter98HtsEdition: row.chapter98HtsEdition,
    chapter98MappingJson: row.chapter98MappingJson,
  };
}

async function shipmentReturnedFlag(
  shipmentId: string,
  database: Database,
): Promise<{ contains: boolean; companyId: string | null }> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{
      contains_returned_goods: number | null;
      company_id: string;
    }>(
      `SELECT contains_returned_goods, company_id FROM shipments WHERE id = $1 LIMIT 1`,
      [shipmentId],
    );
    const row = result.rows[0];
    return {
      contains: Boolean(row?.contains_returned_goods),
      companyId: row?.company_id ?? null,
    };
  }
  const rows = await database
    .select()
    .from(shipments)
    .where(eq(shipments.id, shipmentId))
    .limit(1);
  return {
    contains: Boolean(rows[0]?.containsReturnedGoods),
    companyId: rows[0]?.companyId ?? null,
  };
}

function toRecord(
  product: ProductReturnedRow,
): Chapter98ClassificationRecord {
  const mapping = parseMapping(product.chapter98MappingJson);
  return {
    productId: product.id,
    shipmentId: product.shipmentId,
    regularHtsCode: regularHtsOf(product),
    chapter98HtsCode: product.chapter98HtsCode,
    chapter98ValidationStatus:
      (product.chapter98ValidationStatus as Chapter98ValidationStatus) ??
      "not_applicable",
    chapter98EligibilityStatus:
      (product.chapter98EligibilityStatus as Chapter98EligibilityStatus) ??
      "not_applicable",
    returnedGoodsStatus:
      (product.returnedGoodsStatus as ReturnedGoodsStatus) ?? "not_returned",
    returnReason: product.returnReason,
    originalExportDate: product.originalExportDate,
    returnDate: product.returnDate,
    countryOfOrigin: product.countryOfOrigin,
    countryOfExport: product.countryOfExport,
    returnedGoodsEvidence: parseJsonArray(product.returnedGoodsEvidenceJson),
    chapter98ReviewNotes: product.chapter98ReviewNotes,
    chapter98ApprovalMethod:
      (product.chapter98ApprovalMethod as Chapter98ApprovalMethod) ?? "none",
    chapter98HtsEdition: product.chapter98HtsEdition,
    chapter98EditionId: mapping.editionId ?? null,
    officialDescription: mapping.officialDescription ?? null,
    mappingEvidence: mapping.mappingEvidence ?? null,
    alternatives: mapping.alternatives ?? [],
    unresolvedRequirements: mapping.unresolvedRequirements ?? [],
    documentChapter98HtsCode: product.documentChapter98HtsCode,
    ruleVersion: RETURNED_GOODS_RULE_VERSION,
    updatedAt: new Date().toISOString(),
  };
}

async function persistProductChapter98(
  productId: string,
  patch: Record<string, unknown>,
  database: Database,
) {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    await pool.query(
      `UPDATE products SET
         is_returned_goods = COALESCE($2, is_returned_goods),
         chapter98_hts_code = $3,
         chapter98_validation_status = $4,
         returned_goods_status = $5,
         return_reason = COALESCE($6, return_reason),
         original_export_date = COALESCE($7, original_export_date),
         return_date = COALESCE($8, return_date),
         country_of_export = COALESCE($9, country_of_export),
         returned_goods_evidence_json = COALESCE($10, returned_goods_evidence_json),
         chapter98_eligibility_status = $11,
         chapter98_review_notes = COALESCE($12, chapter98_review_notes),
         chapter98_approval_method = $13,
         chapter98_hts_edition = $14,
         chapter98_mapping_json = $15,
         document_chapter98_hts_code = COALESCE($16, document_chapter98_hts_code),
         updated_at = $17
       WHERE id = $1`,
      [
        productId,
        patch.isReturnedGoods ?? null,
        patch.chapter98HtsCode ?? null,
        patch.chapter98ValidationStatus ?? null,
        patch.returnedGoodsStatus ?? null,
        patch.returnReason ?? null,
        patch.originalExportDate ?? null,
        patch.returnDate ?? null,
        patch.countryOfExport ?? null,
        patch.returnedGoodsEvidenceJson ?? null,
        patch.chapter98EligibilityStatus ?? null,
        patch.chapter98ReviewNotes ?? null,
        patch.chapter98ApprovalMethod ?? null,
        patch.chapter98HtsEdition ?? null,
        patch.chapter98MappingJson ?? null,
        patch.documentChapter98HtsCode ?? null,
        Date.now(),
      ],
    );
    return;
  }
  const next: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.isReturnedGoods !== undefined) {
    next.isReturnedGoods = Boolean(patch.isReturnedGoods);
  }
  if ("chapter98HtsCode" in patch) next.chapter98HtsCode = patch.chapter98HtsCode ?? null;
  if ("chapter98ValidationStatus" in patch) {
    next.chapter98ValidationStatus = patch.chapter98ValidationStatus ?? null;
  }
  if ("returnedGoodsStatus" in patch) {
    next.returnedGoodsStatus = patch.returnedGoodsStatus ?? null;
  }
  if (patch.returnReason !== undefined) next.returnReason = patch.returnReason;
  if (patch.originalExportDate !== undefined) {
    next.originalExportDate = patch.originalExportDate;
  }
  if (patch.returnDate !== undefined) next.returnDate = patch.returnDate;
  if (patch.countryOfExport !== undefined) next.countryOfExport = patch.countryOfExport;
  if (patch.returnedGoodsEvidenceJson !== undefined) {
    next.returnedGoodsEvidenceJson = patch.returnedGoodsEvidenceJson;
  }
  if ("chapter98EligibilityStatus" in patch) {
    next.chapter98EligibilityStatus = patch.chapter98EligibilityStatus ?? null;
  }
  if (patch.chapter98ReviewNotes !== undefined) {
    next.chapter98ReviewNotes = patch.chapter98ReviewNotes;
  }
  if ("chapter98ApprovalMethod" in patch) {
    next.chapter98ApprovalMethod = patch.chapter98ApprovalMethod ?? null;
  }
  if ("chapter98HtsEdition" in patch) {
    next.chapter98HtsEdition = patch.chapter98HtsEdition ?? null;
  }
  if ("chapter98MappingJson" in patch) {
    next.chapter98MappingJson = patch.chapter98MappingJson ?? null;
  }
  if (patch.documentChapter98HtsCode !== undefined) {
    next.documentChapter98HtsCode = patch.documentChapter98HtsCode;
  }
  await database.update(products).set(next).where(eq(products.id, productId));
}

async function appendHistory(
  input: {
    productId: string;
    shipmentId: string;
    companyId: string | null;
    regularHtsCode: string | null;
    chapter98HtsCode: string | null;
    validationStatus: string | null;
    eligibilityStatus: string | null;
    approvalMethod: string | null;
    editionId: string | null;
    editionLabel: string | null;
    mappingJson: string | null;
    notes: string | null;
  },
  database: Database,
) {
  const now = Date.now();
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    await pool.query(
      `INSERT INTO chapter98_classification_history (
         id, product_id, shipment_id, company_id, regular_hts_code, chapter98_hts_code,
         validation_status, eligibility_status, approval_method, edition_id, edition_label,
         mapping_json, notes, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        createId(),
        input.productId,
        input.shipmentId,
        input.companyId,
        input.regularHtsCode,
        input.chapter98HtsCode,
        input.validationStatus,
        input.eligibilityStatus,
        input.approvalMethod,
        input.editionId,
        input.editionLabel,
        input.mappingJson,
        input.notes,
        now,
      ],
    );
    return;
  }
  await database.insert(chapter98ClassificationHistory).values({
    id: createId(),
    productId: input.productId,
    shipmentId: input.shipmentId,
    companyId: input.companyId,
    regularHtsCode: input.regularHtsCode,
    chapter98HtsCode: input.chapter98HtsCode,
    validationStatus: input.validationStatus,
    eligibilityStatus: input.eligibilityStatus,
    approvalMethod: input.approvalMethod,
    editionId: input.editionId,
    editionLabel: input.editionLabel,
    mappingJson: input.mappingJson,
    notes: input.notes,
    createdAt: new Date(now),
  });
}

export function createReturnedGoodsService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  async function classifyProduct(productId: string) {
    const product = await loadProduct(productId, database);
    const shipment = await shipmentReturnedFlag(product.shipmentId, database);
    const returned = isReturnedProduct(product, shipment.contains);
    if (!returned) {
      if (product.chapter98ApprovalMethod === "manual_approval") {
        return toRecord(product);
      }
      await persistProductChapter98(
        productId,
        {
          chapter98HtsCode: product.documentChapter98HtsCode,
          chapter98ValidationStatus: "not_applicable",
          returnedGoodsStatus: "not_returned",
          chapter98EligibilityStatus: "not_applicable",
          chapter98ApprovalMethod: "none",
          chapter98HtsEdition: product.chapter98HtsEdition,
          chapter98MappingJson: product.chapter98MappingJson,
        },
        database,
      );
      return toRecord(await loadProduct(productId, database));
    }

    if (product.chapter98ApprovalMethod === "manual_approval") {
      const edition = await loadActiveEdition(database);
      if (edition && product.chapter98HtsCode) {
        const stillValid = await catalogHasCode(
          edition.id,
          product.chapter98HtsCode,
          database,
        );
        if (!stillValid) {
          await persistProductChapter98(
            productId,
            {
              chapter98HtsCode: product.chapter98HtsCode,
              chapter98ValidationStatus: "not_in_edition",
              returnedGoodsStatus: product.returnedGoodsStatus,
              chapter98EligibilityStatus: "needs_review",
              chapter98ApprovalMethod: product.chapter98ApprovalMethod,
              chapter98HtsEdition: editionLabelOf(edition),
              chapter98MappingJson: product.chapter98MappingJson,
            },
            database,
          );
          return toRecord(await loadProduct(productId, database));
        }
      }
      return toRecord(product);
    }

    const edition = await loadActiveEdition(database);
    if (!edition) {
      await persistProductChapter98(
        productId,
        {
          isReturnedGoods: 1,
          chapter98ValidationStatus: "not_in_edition",
          returnedGoodsStatus: product.returnedGoodsStatus ?? "product_returned",
          chapter98EligibilityStatus: "validation_failed",
          chapter98ApprovalMethod: "none",
          chapter98MappingJson: JSON.stringify({
            unresolvedRequirements: ["No active HTS edition is available."],
          }),
        },
        database,
      );
      return toRecord(await loadProduct(productId, database));
    }

    const catalog = await loadChapter98Catalog(edition.id, database);
    const regular = regularHtsOf(product);
    const mapping = mapRegularHtsToChapter98({
      regularHtsCode: regular,
      returnReason: product.returnReason,
      returnedGoodsStatus: product.returnedGoodsStatus,
      catalogLines: catalog,
    });

    let proposed = mapping.proposed?.chapter98HtsCode ?? null;
    let validation: Chapter98ValidationStatus = "pending";
    let officialDescription = mapping.proposed?.officialDescription ?? null;
    let mappingEvidence = mapping.proposed?.mappingEvidence ?? null;
    let approvalMethod: Chapter98ApprovalMethod = "catalog_mapping";

    if (product.documentChapter98HtsCode) {
      const documented = await catalogHasCode(
        edition.id,
        product.documentChapter98HtsCode,
        database,
      );
      if (documented) {
        proposed = documented.htsCode;
        officialDescription = documented.description;
        mappingEvidence = "Document Chapter 98 HTS preserved and validated against the active edition.";
        approvalMethod = "document_extracted";
        validation = documented.normalizedCode.length === 10 ? "valid" : "incomplete";
      } else {
        validation = "invalid";
        proposed = product.documentChapter98HtsCode;
        mappingEvidence = "Document Chapter 98 HTS is not in the active official catalog.";
      }
    } else if (!regular || (normalizeHtsCode(regular) ?? "").replace(/\D/g, "").length < 8) {
      validation = "regular_hts_uncertain";
      proposed = null;
    } else if (!(await catalogHasRegularCode(edition.id, regular, database))) {
      validation = "regular_hts_uncertain";
      proposed = null;
      mapping.unresolved.push(
        "Regular HTS is not in the active official edition; Chapter 98 mapping is not finalized.",
      );
    } else if (mapping.alternatives.length > 1) {
      validation = "multiple_candidates";
    } else if (!proposed) {
      validation = "pending";
    } else {
      const found = await catalogHasCode(edition.id, proposed, database);
      validation = found ? "valid" : "not_in_edition";
      if (!found) proposed = null;
    }

    const historical = shipment.companyId
      ? await loadCompanyChapter98Reference({
          companyId: shipment.companyId,
          productCode: product.sku,
          productName: product.productName || product.description,
          regularHtsCode: regular,
          database,
        })
      : null;
    if (historical?.decision === "approved" && historical.chapter98HtsCode) {
      const historicalLine = await catalogHasCode(
        edition.id,
        historical.chapter98HtsCode,
        database,
      );
      if (!historicalLine) {
        mapping.unresolved.push(
          "A company historical Chapter 98 mapping exists, but that code is not in the active edition.",
        );
      } else if (!proposed) {
        proposed = historicalLine.htsCode;
        officialDescription = historicalLine.description;
        mappingEvidence =
          "Company historical Chapter 98 mapping rechecked against the active edition. Eligibility is re-evaluated for this transaction.";
        mapping.alternatives.push({
          chapter98HtsCode: historicalLine.htsCode,
          officialDescription: historicalLine.description,
          statisticalSuffix: historicalLine.statisticalSuffix,
          mappingEvidence:
            "Historical company reference; not independent verification of current eligibility.",
          indent: historicalLine.indent,
        });
      } else if (
        (normalizeHtsCode(proposed) ?? proposed).replace(/\D/g, "") !==
        historicalLine.normalizedCode
      ) {
        mapping.unresolved.push(
          "Current official mapping differs from a previously approved company Chapter 98 reference.",
        );
        mapping.alternatives.push({
          chapter98HtsCode: historicalLine.htsCode,
          officialDescription: historicalLine.description,
          statisticalSuffix: historicalLine.statisticalSuffix,
          mappingEvidence: "Previously approved company Chapter 98 reference.",
          indent: historicalLine.indent,
        });
        validation = "multiple_candidates";
      } else {
        mappingEvidence = `${mappingEvidence ?? ""} Historical company mapping matches the current official code and was rechecked.`.trim();
      }
    }
    if (proposed && (validation === "pending" || validation === "multiple_candidates")) {
      const found = await catalogHasCode(edition.id, proposed, database);
      if (found && validation === "pending") validation = "valid";
      if (!found) {
        validation = "not_in_edition";
        proposed = null;
      }
    }

    const reasonText = `${product.returnReason ?? ""} ${product.returnedGoodsStatus ?? ""}`;
    const evidence = parseJsonArray(product.returnedGoodsEvidenceJson);
    const eligibility = evaluateReturnedGoodsEligibility({
      isReturnedGoods: true,
      countryOfOrigin: product.countryOfOrigin,
      countryOfExport: product.countryOfExport,
      originalExportDate: product.originalExportDate,
      returnDate: product.returnDate,
      returnReason: product.returnReason,
      returnedGoodsStatus: product.returnedGoodsStatus,
      evidence,
      advancedInValueOrImproved: /advanced in value|improved in condition/i.test(
        reasonText,
      )
        ? true
        : null,
      repairedOrAlteredAbroad: /repair|alteration|processing/i.test(reasonText)
        ? true
        : null,
      chapter98CodeValid: validation === "valid",
      importerDeclarationPresent: evidence.some((item) =>
        /declaration/i.test(item),
      )
        ? true
        : null,
    });

    const mappingJson = JSON.stringify({
      officialDescription,
      mappingEvidence,
      alternatives: mapping.alternatives,
      unresolvedRequirements: [
        ...mapping.unresolved,
        ...eligibility.unresolvedRequirements,
      ],
      editionId: edition.id,
      regularHtsUsed: regular,
      ruleVersion: RETURNED_GOODS_RULE_VERSION,
      baseProvision: CHAPTER98_RETURNED_GOODS_BASE,
    });

    await persistProductChapter98(
      productId,
      {
        isReturnedGoods: 1,
        chapter98HtsCode: proposed,
        chapter98ValidationStatus: validation,
        returnedGoodsStatus: product.returnedGoodsStatus ?? "product_returned",
        chapter98EligibilityStatus: eligibility.status,
        chapter98ApprovalMethod: approvalMethod,
        chapter98HtsEdition: editionLabelOf(edition),
        chapter98MappingJson: mappingJson,
      },
      database,
    );

    await appendHistory(
      {
        productId,
        shipmentId: product.shipmentId,
        companyId: shipment.companyId,
        regularHtsCode: regular,
        chapter98HtsCode: proposed,
        validationStatus: validation,
        eligibilityStatus: eligibility.status,
        approvalMethod,
        editionId: edition.id,
        editionLabel: editionLabelOf(edition),
        mappingJson,
        notes: eligibility.explanation,
      },
      database,
    );

    return toRecord(await loadProduct(productId, database));
  }

  return {
    classifyProduct,

    async getForProduct(productId: string) {
      const product = await loadProduct(productId, database);
      const shipment = await shipmentReturnedFlag(product.shipmentId, database);
      const pending =
        product.chapter98ValidationStatus == null ||
        product.chapter98ValidationStatus === "pending";
      if (
        isReturnedProduct(product, shipment.contains) &&
        pending &&
        product.chapter98ApprovalMethod !== "manual_approval"
      ) {
        return { data: await classifyProduct(productId) };
      }
      return { data: toRecord(product) };
    },

    async updateReturnedGoods(
      productId: string,
      input: {
        isReturnedGoods?: boolean;
        returnReason?: string | null;
        originalExportDate?: string | null;
        returnDate?: string | null;
        countryOfExport?: string | null;
        evidence?: string[];
        returnedGoodsStatus?: string | null;
        documentChapter98HtsCode?: string | null;
      },
    ) {
      await persistProductChapter98(
        productId,
        {
          isReturnedGoods:
            input.isReturnedGoods === undefined
              ? undefined
              : input.isReturnedGoods
                ? 1
                : 0,
          returnReason: input.returnReason,
          originalExportDate: input.originalExportDate,
          returnDate: input.returnDate,
          countryOfExport: input.countryOfExport,
          returnedGoodsEvidenceJson:
            input.evidence === undefined
              ? undefined
              : JSON.stringify(input.evidence),
          returnedGoodsStatus: input.returnedGoodsStatus,
          documentChapter98HtsCode: input.documentChapter98HtsCode,
          chapter98HtsCode: null,
          chapter98ValidationStatus: "pending",
          chapter98EligibilityStatus: "needs_review",
          chapter98ApprovalMethod: "none",
        },
        database,
      );
      return { data: await classifyProduct(productId) };
    },

    async approve(productId: string, notes?: string | null) {
      const current = await classifyProduct(productId);
      if (current.chapter98ValidationStatus !== "valid") {
        throw new HttpError(
          400,
          "Chapter 98 code must be valid in the active edition before eligibility approval.",
        );
      }
      const product = await loadProduct(productId, database);
      const shipment = await shipmentReturnedFlag(product.shipmentId, database);
      await persistProductChapter98(
        productId,
        {
          chapter98HtsCode: current.chapter98HtsCode,
          chapter98ValidationStatus: current.chapter98ValidationStatus,
          returnedGoodsStatus: current.returnedGoodsStatus,
          chapter98EligibilityStatus: "eligible_approved",
          chapter98ApprovalMethod: "manual_approval",
          chapter98ReviewNotes: notes ?? current.chapter98ReviewNotes,
          chapter98HtsEdition: current.chapter98HtsEdition,
          chapter98MappingJson: product.chapter98MappingJson,
        },
        database,
      );
      if (shipment.companyId && current.regularHtsCode && current.chapter98HtsCode) {
        await saveCompanyReference({
          companyId: shipment.companyId,
          productName: product.productName || product.description,
          productCode: product.sku,
          regularHtsCode: current.regularHtsCode,
          chapter98HtsCode: current.chapter98HtsCode,
          editionLabel: current.chapter98HtsEdition,
          decision: "approved",
          evidence: current.returnedGoodsEvidence,
          database,
        });
      }
      return { data: toRecord(await loadProduct(productId, database)) };
    },

    async reject(productId: string, reason: string) {
      const product = await loadProduct(productId, database);
      const shipment = await shipmentReturnedFlag(product.shipmentId, database);
      await persistProductChapter98(
        productId,
        {
          chapter98HtsCode: product.chapter98HtsCode,
          chapter98ValidationStatus: product.chapter98ValidationStatus,
          returnedGoodsStatus: product.returnedGoodsStatus,
          chapter98EligibilityStatus: "not_eligible",
          chapter98ApprovalMethod: "manual_rejection",
          chapter98ReviewNotes: reason,
          chapter98HtsEdition: product.chapter98HtsEdition,
          chapter98MappingJson: product.chapter98MappingJson,
        },
        database,
      );
      if (
        shipment.companyId &&
        regularHtsOf(product) &&
        product.chapter98HtsCode
      ) {
        await saveCompanyReference({
          companyId: shipment.companyId,
          productName: product.productName || product.description,
          productCode: product.sku,
          regularHtsCode: regularHtsOf(product)!,
          chapter98HtsCode: product.chapter98HtsCode,
          editionLabel: product.chapter98HtsEdition,
          decision: "rejected",
          rejectionReason: reason,
          evidence: parseJsonArray(product.returnedGoodsEvidenceJson),
          database,
        });
      }
      return { data: toRecord(await loadProduct(productId, database)) };
    },

    async setShipmentReturnedGoods(shipmentId: string, contains: boolean) {
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        await pool.query(
          `UPDATE shipments SET contains_returned_goods = $2, updated_at = $3 WHERE id = $1`,
          [shipmentId, contains ? 1 : 0, Date.now()],
        );
      } else {
        await database
          .update(shipments)
          .set({
            containsReturnedGoods: contains,
            updatedAt: new Date(),
          })
          .where(eq(shipments.id, shipmentId));
      }
      return { data: { shipmentId, containsReturnedGoods: contains } };
    },

    async classifyShipmentReturnedGoods(shipmentId: string) {
      const shipment = await shipmentReturnedFlag(shipmentId, database);
      if (!shipment.contains) return { data: [] as Chapter98ClassificationRecord[] };
      let ids: string[] = [];
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const result = await pool.query<{ id: string }>(
          `SELECT id FROM products WHERE shipment_id = $1 AND is_returned_goods = 1`,
          [shipmentId],
        );
        ids = result.rows.map((row) => row.id);
      } else {
        const rows = await database
          .select({ id: products.id, flag: products.isReturnedGoods })
          .from(products)
          .where(eq(products.shipmentId, shipmentId));
        ids = rows.filter((row) => row.flag).map((row) => row.id);
      }
      const data: Chapter98ClassificationRecord[] = [];
      for (const id of ids) {
        data.push(await classifyProduct(id));
      }
      return { data };
    },
  };
}

async function loadCompanyChapter98Reference(input: {
  companyId: string;
  productCode: string;
  productName: string;
  regularHtsCode: string | null;
  database: Database;
}): Promise<{
  chapter98HtsCode: string;
  decision: string;
} | null> {
  const normalizedName = input.productName.trim().toLowerCase();
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{
      chapter98_hts_code: string;
      decision: string;
      regular_hts_code: string;
    }>(
      `SELECT chapter98_hts_code, decision, regular_hts_code
       FROM chapter98_company_references
       WHERE company_id = $1
         AND (product_code = $2 OR normalized_product_name = $3)
       ORDER BY updated_at DESC
       LIMIT 5`,
      [input.companyId, input.productCode, normalizedName],
    );
    const match = result.rows.find((row) => {
      if (!input.regularHtsCode) return true;
      return (
        (normalizeHtsCode(row.regular_hts_code) ?? row.regular_hts_code).replace(
          /\D/g,
          "",
        ) ===
        (normalizeHtsCode(input.regularHtsCode) ?? input.regularHtsCode).replace(
          /\D/g,
          "",
        )
      );
    });
    return match
      ? { chapter98HtsCode: match.chapter98_hts_code, decision: match.decision }
      : null;
  }
  const rows = await input.database
    .select()
    .from(chapter98CompanyReferences)
    .where(eq(chapter98CompanyReferences.companyId, input.companyId))
    .orderBy(desc(chapter98CompanyReferences.updatedAt));
  const match = rows.find((row) => {
    const sameProduct =
      row.productCode === input.productCode ||
      row.normalizedProductName === normalizedName;
    if (!sameProduct) return false;
    if (!input.regularHtsCode) return true;
    return (
      (normalizeHtsCode(row.regularHtsCode) ?? row.regularHtsCode).replace(
        /\D/g,
        "",
      ) ===
      (normalizeHtsCode(input.regularHtsCode) ?? input.regularHtsCode).replace(
        /\D/g,
        "",
      )
    );
  });
  return match
    ? { chapter98HtsCode: match.chapter98HtsCode, decision: match.decision }
    : null;
}

async function saveCompanyReference(input: {
  companyId: string;
  productName: string;
  productCode: string;
  regularHtsCode: string;
  chapter98HtsCode: string;
  editionLabel: string | null;
  decision: string;
  rejectionReason?: string;
  evidence: string[];
  database: Database;
}) {
  const now = Date.now();
  const normalized = input.productName.trim().toLowerCase();
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    await pool.query(
      `INSERT INTO chapter98_company_references (
         id, company_id, product_name, normalized_product_name, product_code,
         regular_hts_code, chapter98_hts_code, edition_label, decision,
         rejection_reason, evidence_json, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        createId(),
        input.companyId,
        input.productName,
        normalized,
        input.productCode,
        input.regularHtsCode,
        input.chapter98HtsCode,
        input.editionLabel,
        input.decision,
        input.rejectionReason ?? null,
        JSON.stringify(input.evidence),
        now,
        now,
      ],
    );
    return;
  }
  await input.database.insert(chapter98CompanyReferences).values({
    id: createId(),
    companyId: input.companyId,
    productName: input.productName,
    normalizedProductName: normalized,
    productCode: input.productCode,
    regularHtsCode: input.regularHtsCode,
    chapter98HtsCode: input.chapter98HtsCode,
    editionLabel: input.editionLabel,
    decision: input.decision,
    rejectionReason: input.rejectionReason ?? null,
    evidenceJson: JSON.stringify(input.evidence),
    createdAt: new Date(now),
    updatedAt: new Date(now),
  });
}

export async function applyExtractedChapter98Codes(
  shipmentId: string,
  extractionId: string,
  lines: Array<{ lineKey: string; chapter98HtsCode?: string | null }>,
  database: Database = defaultDb,
) {
  for (const line of lines) {
    const chapter98 = line.chapter98HtsCode?.trim();
    if (!chapter98) continue;
    try {
      if (isPostgresProvider()) {
        const pool = getAppPostgresPool();
        const found = await pool.query<{ id: string }>(
          `SELECT id FROM products
           WHERE shipment_id = $1 AND source_extraction_id = $2 AND source_line_key = $3
           LIMIT 1`,
          [shipmentId, extractionId, line.lineKey],
        );
        const productId = found.rows[0]?.id;
        if (!productId) continue;
        await pool.query(
          `UPDATE products
           SET document_chapter98_hts_code = $2,
               is_returned_goods = 1,
               returned_goods_status = COALESCE(returned_goods_status, 'product_returned'),
               updated_at = $3
           WHERE id = $1`,
          [productId, chapter98, Date.now()],
        );
        scheduleReturnedGoodsClassification(productId, database);
      } else {
        const rows = await database
          .select({ id: products.id })
          .from(products)
          .where(
            and(
              eq(products.shipmentId, shipmentId),
              eq(products.sourceExtractionId, extractionId),
              eq(products.sourceLineKey, line.lineKey),
            ),
          )
          .limit(1);
        const productId = rows[0]?.id;
        if (!productId) continue;
        await database
          .update(products)
          .set({
            documentChapter98HtsCode: chapter98,
            isReturnedGoods: true,
            returnedGoodsStatus: "product_returned",
            updatedAt: new Date(),
          })
          .where(eq(products.id, productId));
        scheduleReturnedGoodsClassification(productId, database);
      }
    } catch {
      // Import of regular HTS must succeed even if Chapter 98 persistence fails.
    }
  }
}

const pendingReturnedGoods = new Set<string>();

export function scheduleReturnedGoodsClassification(
  productId: string,
  database: Database = defaultDb,
) {
  if (pendingReturnedGoods.has(productId)) return;
  pendingReturnedGoods.add(productId);
  setTimeout(() => {
    void createReturnedGoodsService({ database })
      .classifyProduct(productId)
      .catch(() => undefined)
      .finally(() => pendingReturnedGoods.delete(productId));
  }, 0);
}

export const returnedGoodsService = createReturnedGoodsService();
