import type {
  LearningBackfillApplyRefused,
  LearningBackfillApplyResult,
  LearningBackfillCandidateCounts,
  LearningBackfillPreviewResult,
} from "@clearentry/shared";
import { RUNTIME_APPROVAL_LEARNING_LABEL } from "@clearentry/shared";
import { desc, eq } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import {
  getAppPostgresPool,
  isPostgresProvider,
} from "../../database/postgres/pool";
import {
  documentExtractions,
  htsAutoApprovals,
  htsClassificationReviews,
  htsCodes,
  htsRecommendationCandidates,
  htsRecommendationRuns,
  products,
  shipments,
} from "../../database/schema";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import { createContinuousLearningService } from "./continuous-learning.service";
import {
  computeLayoutFingerprintHash,
  documentKindFromExtraction,
} from "./layout-fingerprint";
import { createLayoutFingerprintService } from "./layout-fingerprint.service";

type ReviewCandidateRow = {
  productId: string;
  shipmentId: string;
  selectedHtsCode: string | null;
  originalHtsCode: string | null;
  productName: string | null;
  description: string;
  sku: string;
  countryOfOrigin: string;
  documentHtsCode: string | null;
  productHtsCode: string | null;
};

type AutoCandidateRow = {
  productId: string;
  shipmentId: string;
  originalHtsCode: string | null;
  recommendedHtsCode: string | null;
  recommendationRunId: string | null;
  ruleVersion: string | null;
  productName: string | null;
  description: string;
  sku: string;
  countryOfOrigin: string;
};

type ProductHtsRow = {
  productId: string;
  shipmentId: string;
  htsCode: string;
  productName: string | null;
  description: string;
  sku: string;
  countryOfOrigin: string;
  documentHtsCode: string | null;
};

type ExtractionRow = {
  id: string;
  shipmentId: string;
  documentId: string;
  extractionKind: string;
  linesJson: string;
  originalInvoiceJson: string;
  resultJson: string;
  importedProductIdsJson: string;
};

function emptyTotals(): LearningBackfillApplyResult["totals"] {
  return {
    eventsRecorded: 0,
    eventsSkipped: 0,
    clientRefsPromoted: 0,
    clientRefsSkipped: 0,
    layoutFingerprintsUpserted: 0,
    layoutFingerprintsSkipped: 0,
    rejectedScopesRecorded: 0,
    conflicts: 0,
  };
}

function productDisplayName(row: {
  productName: string | null;
  description: string;
  sku: string;
}): string {
  return row.productName?.trim() || row.description.trim() || row.sku;
}

function parseLayoutSnapshot(resultJson: string): {
  headers: string[];
  fieldIndexes: Partial<Record<string, number>>;
} | null {
  try {
    const parsed = JSON.parse(resultJson) as {
      layoutSnapshot?: {
        headers?: string[];
        fieldIndexes?: Partial<Record<string, number>>;
      };
    };
    const headers = parsed.layoutSnapshot?.headers;
    const fieldIndexes = parsed.layoutSnapshot?.fieldIndexes;
    if (!headers?.length || !fieldIndexes) return null;
    return { headers, fieldIndexes };
  } catch {
    return null;
  }
}

function extractionCorrected(row: ExtractionRow): boolean {
  try {
    const original = JSON.parse(row.originalInvoiceJson) as { lines?: unknown };
    return JSON.stringify(original.lines ?? []) !== row.linesJson;
  } catch {
    return false;
  }
}

function importedLineCount(row: ExtractionRow): number {
  try {
    const ids = JSON.parse(row.importedProductIdsJson) as unknown;
    return Array.isArray(ids) ? ids.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Historical learning backfill: preview (read-only) and apply (additive).
 * Apply never mutates shipments/products; legally_verified stays false.
 */
export function createLearningBackfillService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;
  const learning = createContinuousLearningService({ database });
  const layouts = createLayoutFingerprintService({ database });
  const clientRefs = createClientHtsReferencesService({ database });

  async function loadCandidateCounts(
    companyId: string,
  ): Promise<LearningBackfillCandidateCounts> {
    let confirmedReviews = 0;
    let autoApprovedOutcomes = 0;
    let productsWithWorkingHts = 0;
    let layoutFingerprintsFromExtractions = 0;

    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const reviews = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM hts_classification_reviews r
         INNER JOIN shipments s ON s.id = r.shipment_id
         WHERE s.company_id = $1 AND r.review_status = 'confirmed'`,
        [companyId],
      );
      confirmedReviews = Number(reviews.rows[0]?.count ?? 0);

      const autos = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM hts_auto_approvals a
         INNER JOIN shipments s ON s.id = a.shipment_id
         WHERE s.company_id = $1 AND a.validation_status = 'auto_approved'`,
        [companyId],
      );
      autoApprovedOutcomes = Number(autos.rows[0]?.count ?? 0);

      const withHts = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM products p
         INNER JOIN shipments s ON s.id = p.shipment_id
         WHERE s.company_id = $1
           AND p.hts_code IS NOT NULL
           AND TRIM(p.hts_code) <> ''`,
        [companyId],
      );
      productsWithWorkingHts = Number(withHts.rows[0]?.count ?? 0);

      const extractions = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM document_extractions e
         INNER JOIN shipments s ON s.id = e.shipment_id
         WHERE s.company_id = $1 AND e.status = 'approved'`,
        [companyId],
      );
      layoutFingerprintsFromExtractions = Number(
        extractions.rows[0]?.count ?? 0,
      );
    } else {
      const shipmentRows = await database
        .select({ id: shipments.id })
        .from(shipments)
        .where(eq(shipments.companyId, companyId));
      const shipmentIds = new Set(shipmentRows.map((row) => row.id));

      const reviews = await database.select().from(htsClassificationReviews);
      confirmedReviews = reviews.filter(
        (row) =>
          shipmentIds.has(row.shipmentId) && row.reviewStatus === "confirmed",
      ).length;

      const autos = await database.select().from(htsAutoApprovals);
      autoApprovedOutcomes = autos.filter(
        (row) =>
          shipmentIds.has(row.shipmentId) &&
          row.validationStatus === "auto_approved",
      ).length;

      const productRows = await database.select().from(products);
      productsWithWorkingHts = productRows.filter(
        (row) =>
          shipmentIds.has(row.shipmentId) && Boolean(row.htsCode?.trim()),
      ).length;

      const extractionRows = await database
        .select()
        .from(documentExtractions)
        .where(eq(documentExtractions.status, "approved"));
      layoutFingerprintsFromExtractions = extractionRows.filter((row) =>
        shipmentIds.has(row.shipmentId),
      ).length;
    }

    return {
      confirmedReviews,
      autoApprovedOutcomes,
      productsWithWorkingHts,
      rejectedScopeRows: confirmedReviews,
      layoutFingerprintsFromExtractions,
    };
  }

  async function loadConfirmedReviews(
    companyId: string,
  ): Promise<ReviewCandidateRow[]> {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{
        product_id: string;
        shipment_id: string;
        selected_hts_code: string | null;
        original_hts_code: string | null;
        product_name: string | null;
        description: string;
        sku: string;
        country_of_origin: string;
        document_hts_code: string | null;
        product_hts_code: string | null;
      }>(
        `SELECT r.product_id, r.shipment_id, r.selected_hts_code, r.original_hts_code,
                p.product_name, p.description, p.sku, p.country_of_origin,
                p.document_hts_code, p.hts_code AS product_hts_code
         FROM hts_classification_reviews r
         INNER JOIN products p ON p.id = r.product_id
         INNER JOIN shipments s ON s.id = r.shipment_id
         WHERE s.company_id = $1 AND r.review_status = 'confirmed'`,
        [companyId],
      );
      return result.rows.map((row) => ({
        productId: row.product_id,
        shipmentId: row.shipment_id,
        selectedHtsCode: row.selected_hts_code,
        originalHtsCode: row.original_hts_code,
        productName: row.product_name,
        description: row.description,
        sku: row.sku,
        countryOfOrigin: row.country_of_origin,
        documentHtsCode: row.document_hts_code,
        productHtsCode: row.product_hts_code,
      }));
    }

    const shipmentRows = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.companyId, companyId));
    const shipmentIds = new Set(shipmentRows.map((row) => row.id));
    const reviews = await database
      .select()
      .from(htsClassificationReviews)
      .where(eq(htsClassificationReviews.reviewStatus, "confirmed"));
    const out: ReviewCandidateRow[] = [];
    for (const review of reviews) {
      if (!shipmentIds.has(review.shipmentId)) continue;
      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, review.productId))
        .limit(1);
      const product = productRows[0];
      if (!product) continue;
      out.push({
        productId: review.productId,
        shipmentId: review.shipmentId,
        selectedHtsCode: review.selectedHtsCode,
        originalHtsCode: review.originalHtsCode,
        productName: product.productName,
        description: product.description,
        sku: product.sku,
        countryOfOrigin: product.countryOfOrigin,
        documentHtsCode: product.documentHtsCode ?? null,
        productHtsCode: product.htsCode ?? null,
      });
    }
    return out;
  }

  async function loadRejectedHtsCodes(
    productId: string,
    selectedHts: string,
  ): Promise<{ recommendationRunId: string | null; rejected: string[] }> {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const run = await pool.query<{ id: string }>(
        `SELECT id FROM hts_recommendation_runs
         WHERE product_id = $1
         ORDER BY created_at DESC
         LIMIT 1`,
        [productId],
      );
      const runId = run.rows[0]?.id ?? null;
      if (!runId) return { recommendationRunId: null, rejected: [] };
      const candidates = await pool.query<{ hts_code: string }>(
        `SELECT c.hts_code
         FROM hts_recommendation_candidates rc
         INNER JOIN hts_codes c ON c.id = rc.hts_entry_id
         WHERE rc.recommendation_run_id = $1`,
        [runId],
      );
      const selectedDigits = selectedHts.replace(/\D/g, "");
      const rejected = candidates.rows
        .map((row) => row.hts_code)
        .filter((code) => code.replace(/\D/g, "") !== selectedDigits)
        .slice(0, 20);
      return { recommendationRunId: runId, rejected };
    }

    const runs = await database
      .select()
      .from(htsRecommendationRuns)
      .where(eq(htsRecommendationRuns.productId, productId))
      .orderBy(desc(htsRecommendationRuns.createdAt))
      .limit(1);
    const run = runs[0];
    if (!run) return { recommendationRunId: null, rejected: [] };
    const joined = await database
      .select({
        htsCode: htsCodes.htsCode,
      })
      .from(htsRecommendationCandidates)
      .innerJoin(
        htsCodes,
        eq(htsCodes.id, htsRecommendationCandidates.htsEntryId),
      )
      .where(eq(htsRecommendationCandidates.recommendationRunId, run.id));
    const selectedDigits = selectedHts.replace(/\D/g, "");
    const rejected = joined
      .map((row) => row.htsCode)
      .filter((code) => code.replace(/\D/g, "") !== selectedDigits)
      .slice(0, 20);
    return { recommendationRunId: run.id, rejected };
  }

  async function loadAutoApproved(
    companyId: string,
  ): Promise<AutoCandidateRow[]> {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{
        product_id: string;
        shipment_id: string;
        original_hts_code: string | null;
        recommended_hts_code: string | null;
        recommendation_run_id: string | null;
        rule_version: string | null;
        product_name: string | null;
        description: string;
        sku: string;
        country_of_origin: string;
      }>(
        `SELECT a.product_id, a.shipment_id, a.original_hts_code, a.recommended_hts_code,
                a.recommendation_run_id, a.rule_version,
                p.product_name, p.description, p.sku, p.country_of_origin
         FROM hts_auto_approvals a
         INNER JOIN products p ON p.id = a.product_id
         INNER JOIN shipments s ON s.id = a.shipment_id
         WHERE s.company_id = $1 AND a.validation_status = 'auto_approved'`,
        [companyId],
      );
      return result.rows.map((row) => ({
        productId: row.product_id,
        shipmentId: row.shipment_id,
        originalHtsCode: row.original_hts_code,
        recommendedHtsCode: row.recommended_hts_code,
        recommendationRunId: row.recommendation_run_id,
        ruleVersion: row.rule_version,
        productName: row.product_name,
        description: row.description,
        sku: row.sku,
        countryOfOrigin: row.country_of_origin,
      }));
    }

    const shipmentRows = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.companyId, companyId));
    const shipmentIds = new Set(shipmentRows.map((row) => row.id));
    const autos = await database
      .select()
      .from(htsAutoApprovals)
      .where(eq(htsAutoApprovals.validationStatus, "auto_approved"));
    const out: AutoCandidateRow[] = [];
    for (const auto of autos) {
      if (!shipmentIds.has(auto.shipmentId)) continue;
      const productRows = await database
        .select()
        .from(products)
        .where(eq(products.id, auto.productId))
        .limit(1);
      const product = productRows[0];
      if (!product) continue;
      out.push({
        productId: auto.productId,
        shipmentId: auto.shipmentId,
        originalHtsCode: auto.originalHtsCode,
        recommendedHtsCode: auto.recommendedHtsCode,
        recommendationRunId: auto.recommendationRunId,
        ruleVersion: auto.ruleVersion,
        productName: product.productName,
        description: product.description,
        sku: product.sku,
        countryOfOrigin: product.countryOfOrigin,
      });
    }
    return out;
  }

  async function loadProductsWithWorkingHts(
    companyId: string,
  ): Promise<ProductHtsRow[]> {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{
        product_id: string;
        shipment_id: string;
        hts_code: string;
        product_name: string | null;
        description: string;
        sku: string;
        country_of_origin: string;
        document_hts_code: string | null;
      }>(
        `SELECT p.id AS product_id, p.shipment_id, p.hts_code, p.product_name,
                p.description, p.sku, p.country_of_origin, p.document_hts_code
         FROM products p
         INNER JOIN shipments s ON s.id = p.shipment_id
         WHERE s.company_id = $1
           AND p.hts_code IS NOT NULL
           AND TRIM(p.hts_code) <> ''`,
        [companyId],
      );
      return result.rows.map((row) => ({
        productId: row.product_id,
        shipmentId: row.shipment_id,
        htsCode: row.hts_code,
        productName: row.product_name,
        description: row.description,
        sku: row.sku,
        countryOfOrigin: row.country_of_origin,
        documentHtsCode: row.document_hts_code,
      }));
    }

    const shipmentRows = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.companyId, companyId));
    const shipmentIds = new Set(shipmentRows.map((row) => row.id));
    const productRows = await database.select().from(products);
    return productRows
      .filter(
        (row) => shipmentIds.has(row.shipmentId) && Boolean(row.htsCode?.trim()),
      )
      .map((row) => ({
        productId: row.id,
        shipmentId: row.shipmentId,
        htsCode: row.htsCode!.trim(),
        productName: row.productName,
        description: row.description,
        sku: row.sku,
        countryOfOrigin: row.countryOfOrigin,
        documentHtsCode: row.documentHtsCode ?? null,
      }));
  }

  async function loadApprovedExtractions(
    companyId: string,
  ): Promise<ExtractionRow[]> {
    if (isPostgresProvider()) {
      const pool = getAppPostgresPool();
      const result = await pool.query<{
        id: string;
        shipment_id: string;
        document_id: string;
        extraction_kind: string;
        lines_json: string;
        original_invoice_json: string;
        result_json: string;
        imported_product_ids_json: string;
      }>(
        `SELECT e.id, e.shipment_id, e.document_id, e.extraction_kind,
                e.lines_json, e.original_invoice_json, e.result_json,
                e.imported_product_ids_json
         FROM document_extractions e
         INNER JOIN shipments s ON s.id = e.shipment_id
         WHERE s.company_id = $1 AND e.status = 'approved'`,
        [companyId],
      );
      return result.rows.map((row) => ({
        id: row.id,
        shipmentId: row.shipment_id,
        documentId: row.document_id,
        extractionKind: row.extraction_kind,
        linesJson: row.lines_json,
        originalInvoiceJson: row.original_invoice_json,
        resultJson: row.result_json,
        importedProductIdsJson: row.imported_product_ids_json,
      }));
    }

    const shipmentRows = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(eq(shipments.companyId, companyId));
    const shipmentIds = new Set(shipmentRows.map((row) => row.id));
    const rows = await database
      .select()
      .from(documentExtractions)
      .where(eq(documentExtractions.status, "approved"));
    return rows
      .filter((row) => shipmentIds.has(row.shipmentId))
      .map((row) => ({
        id: row.id,
        shipmentId: row.shipmentId,
        documentId: row.documentId,
        extractionKind: row.extractionKind,
        linesJson: row.linesJson,
        originalInvoiceJson: row.originalInvoiceJson,
        resultJson: row.resultJson,
        importedProductIdsJson: row.importedProductIdsJson,
      }));
  }

  return {
    async preview(companyId: string): Promise<LearningBackfillPreviewResult> {
      const candidates = await loadCandidateCounts(companyId);
      const wouldPromoteClientRefs = Math.max(
        candidates.confirmedReviews,
        Math.min(
          candidates.productsWithWorkingHts,
          candidates.confirmedReviews + candidates.productsWithWorkingHts,
        ),
      );
      const wouldRecordEvents =
        candidates.confirmedReviews +
        candidates.autoApprovedOutcomes +
        candidates.layoutFingerprintsFromExtractions;

      return {
        companyId,
        dryRun: true,
        candidates,
        wouldPromoteClientRefs,
        wouldRecordEvents,
        conflicts: 0,
        message:
          "Read-only preview. POST /api/learning/backfill/apply with confirmApply:true to write additive learning rows.",
      };
    },

    /**
     * Additive historical apply. Requires confirmApply=true from the route.
     * Never mutates shipments/products; client refs stay legally_verified=false.
     */
    async apply(
      companyId: string,
      options?: { confirmApply?: boolean },
    ): Promise<LearningBackfillApplyResult | LearningBackfillApplyRefused> {
      if (options?.confirmApply !== true) {
        return {
          applied: false,
          reason:
            "Live historical backfill apply requires confirmApply:true after explicit approval.",
        };
      }

      const candidates = await loadCandidateCounts(companyId);
      const totals = emptyTotals();
      const confirmedProductIds = new Set<string>();

      // 1) Manual confirms → events + promote + rejected scopes
      for (const review of await loadConfirmedReviews(companyId)) {
        const htsAfter =
          review.selectedHtsCode?.trim() ||
          review.productHtsCode?.trim() ||
          null;
        if (!htsAfter) {
          totals.conflicts += 1;
          continue;
        }
        confirmedProductIds.add(review.productId);
        const { recommendationRunId, rejected } = await loadRejectedHtsCodes(
          review.productId,
          htsAfter,
        );
        const confirmKey = `hts_manual_confirmed:${review.productId}:${htsAfter}:${recommendationRunId ?? "none"}`;
        const already = Boolean(
          await learning.findByIdempotencyKey(confirmKey),
        );
        const event = await learning.captureManualHtsConfirmation({
          companyId,
          shipmentId: review.shipmentId,
          productId: review.productId,
          productName: productDisplayName(review),
          countryOfOrigin: review.countryOfOrigin,
          productCode: null,
          documentHtsCode: review.documentHtsCode,
          htsBefore: review.originalHtsCode,
          htsAfter,
          recommendationRunId,
          rejectedHtsCodes: rejected,
        });
        if (!event) {
          totals.conflicts += 1;
          continue;
        }
        if (already) {
          totals.eventsSkipped += 1;
          totals.clientRefsSkipped += 1;
        } else {
          totals.eventsRecorded += 1;
          totals.clientRefsPromoted += 1;
          if (rejected.length > 0) {
            totals.rejectedScopesRecorded += 1;
            totals.eventsRecorded += 1;
          }
        }
      }

      // 2) Auto-approved → event only (no client-ref promote)
      for (const auto of await loadAutoApproved(companyId)) {
        if (!auto.originalHtsCode || !auto.recommendedHtsCode) {
          totals.conflicts += 1;
          continue;
        }
        const autoKey = `hts_auto_approved:${auto.productId}:${auto.recommendedHtsCode}:${auto.ruleVersion ?? "v"}`;
        const already = Boolean(await learning.findByIdempotencyKey(autoKey));
        const event = await learning.captureAutoApproved({
          companyId,
          shipmentId: auto.shipmentId,
          productId: auto.productId,
          productName: productDisplayName(auto),
          countryOfOrigin: auto.countryOfOrigin,
          productCode: null,
          originalHtsCode: auto.originalHtsCode,
          recommendedHtsCode: auto.recommendedHtsCode,
          recommendationRunId: auto.recommendationRunId,
          ruleVersion: auto.ruleVersion,
        });
        if (!event) {
          totals.conflicts += 1;
          continue;
        }
        if (already) totals.eventsSkipped += 1;
        else totals.eventsRecorded += 1;
      }

      // 3) Products with working HTS not covered by confirmed review → promote only
      for (const product of await loadProductsWithWorkingHts(companyId)) {
        if (confirmedProductIds.has(product.productId)) {
          totals.clientRefsSkipped += 1;
          continue;
        }
        const name = productDisplayName(product);
        if (!name || !product.htsCode) {
          totals.conflicts += 1;
          continue;
        }
        const existingMatch = await clientRefs.findBestMatch({
          companyId,
          productName: name,
          countryOfOrigin: product.countryOfOrigin,
        });
        const alreadySame =
          existingMatch?.referenceHtsCode?.replace(/\D/g, "") ===
          product.htsCode.replace(/\D/g, "");
        if (alreadySame) {
          totals.clientRefsSkipped += 1;
          continue;
        }
        const promoted = await learning.promoteToClientReference({
          companyId,
          productName: name,
          countryOfOrigin: product.countryOfOrigin,
          productCode: null,
          referenceHtsCode: product.htsCode,
          documentHtsCode: product.documentHtsCode,
          sourceLabel: RUNTIME_APPROVAL_LEARNING_LABEL,
          notes: "Historical working HTS backfill. Ranking aid only.",
        });
        if (promoted.promoted) totals.clientRefsPromoted += 1;
        else totals.clientRefsSkipped += 1;
      }

      // 4) Approved extractions → extraction events + layout fingerprints
      for (const extraction of await loadApprovedExtractions(companyId)) {
        const extractionKey = `extraction_approved:${extraction.id}`;
        const already = Boolean(
          await learning.findByIdempotencyKey(extractionKey),
        );
        const event = await learning.captureExtractionApproved({
          companyId,
          shipmentId: extraction.shipmentId,
          sourceDocumentId: extraction.documentId,
          sourceExtractionId: extraction.id,
          lineCount: importedLineCount(extraction),
          correctedLineCount: extractionCorrected(extraction) ? 1 : 0,
        });
        if (!event) {
          totals.conflicts += 1;
        } else if (already) {
          totals.eventsSkipped += 1;
        } else {
          totals.eventsRecorded += 1;
        }

        const snapshot = parseLayoutSnapshot(extraction.resultJson);
        if (!snapshot) {
          totals.layoutFingerprintsSkipped += 1;
          continue;
        }
        const fingerprintHash = computeLayoutFingerprintHash(snapshot.headers);
        const documentKind = documentKindFromExtraction(
          extraction.extractionKind,
        );
        const prior = await layouts.findEnabled({
          companyId,
          documentKind,
          fingerprintHash,
        });
        const upserted = await layouts.upsert({
          companyId,
          documentKind,
          headers: snapshot.headers,
          fieldIndexes: snapshot.fieldIndexes,
          trustCategory: extractionCorrected(extraction)
            ? "correction"
            : "observation",
          sourceExtractionId: extraction.id,
        });
        if (!upserted) {
          totals.layoutFingerprintsSkipped += 1;
          continue;
        }
        if (prior) totals.layoutFingerprintsSkipped += 1;
        else totals.layoutFingerprintsUpserted += 1;
      }

      return {
        companyId,
        dryRun: false,
        applied: true,
        candidates,
        totals,
        message:
          "Historical learning backfill applied. Additive only; shipments/products unchanged; client refs remain legally_verified=false.",
      };
    },

    /** Test helper: count confirmed reviews for a company. */
    async countConfirmedReviewsForCompany(companyId: string): Promise<number> {
      const preview = await this.preview(companyId);
      return preview.candidates.confirmedReviews;
    },
  };
}

export const learningBackfillService = createLearningBackfillService();
