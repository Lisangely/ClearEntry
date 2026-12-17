import type { LearningBackfillPreviewResult } from "@clearentry/shared";
import { eq } from "drizzle-orm";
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
  products,
  shipments,
} from "../../database/schema";

/**
 * Read-only historical backfill preview. Never writes.
 * Live apply is intentionally refused until explicit user approval.
 */
export function createLearningBackfillService(options?: {
  database?: Database;
}) {
  const database = options?.database ?? defaultDb;

  return {
    async preview(companyId: string): Promise<LearningBackfillPreviewResult> {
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

      // Conservative estimate: one promote candidate per confirmed review +
      // products with working HTS that are not already covered by reviews.
      const wouldPromoteClientRefs = Math.max(
        confirmedReviews,
        Math.min(productsWithWorkingHts, confirmedReviews + productsWithWorkingHts),
      );
      const wouldRecordEvents =
        confirmedReviews +
        autoApprovedOutcomes +
        layoutFingerprintsFromExtractions;
      const rejectedScopeRows = confirmedReviews; // upper bound if each confirm rejected others

      return {
        companyId,
        dryRun: true,
        candidates: {
          confirmedReviews,
          autoApprovedOutcomes,
          productsWithWorkingHts,
          rejectedScopeRows,
          layoutFingerprintsFromExtractions,
        },
        wouldPromoteClientRefs,
        wouldRecordEvents,
        conflicts: 0,
        message:
          "Read-only preview only. Live backfill apply is disabled until explicit user/coordinator approval.",
      };
    },

    /**
     * Live apply is intentionally blocked. Call preview instead.
     */
    async apply(_companyId: string): Promise<{
      applied: false;
      reason: string;
    }> {
      return {
        applied: false,
        reason:
          "Live historical backfill apply requires explicit user approval. Use GET/POST preview only; do not enable apply without coordinator/user sign-off.",
      };
    },

    /** Test helper: count confirmed reviews for a company (sqlite path). */
    async countConfirmedReviewsForCompany(companyId: string): Promise<number> {
      if (isPostgresProvider()) {
        const preview = await this.preview(companyId);
        return preview.candidates.confirmedReviews;
      }
      const shipmentRows = await database
        .select({ id: shipments.id })
        .from(shipments)
        .where(eq(shipments.companyId, companyId));
      const ids = new Set(shipmentRows.map((row) => row.id));
      const reviews = await database
        .select()
        .from(htsClassificationReviews)
        .where(eq(htsClassificationReviews.reviewStatus, "confirmed"));
      return reviews.filter((row) => ids.has(row.shipmentId)).length;
    },
  };
}

export const learningBackfillService = createLearningBackfillService();
