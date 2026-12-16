import type {
  HtsAutoApprovalHistoryRecord,
  HtsAutoApprovalRecord,
  HtsAutoApprovalStatus,
} from "@clearentry/shared";
import { desc, eq } from "drizzle-orm";
import type { Pool } from "pg";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { getAppPostgresPool } from "../../database/postgres/pool";
import {
  htsAutoApprovalHistory,
  htsAutoApprovals,
} from "../../database/schema/hts-auto-approval";

export interface StoredAutoApproval {
  id: string;
  productId: string;
  shipmentId: string;
  originalHtsCode: string | null;
  recommendedHtsCode: string | null;
  alternativeHtsCode: string | null;
  validationStatus: HtsAutoApprovalStatus;
  approvalMethod: string | null;
  approvedAt: Date | null;
  confidence: number | null;
  ranking: number | null;
  editionId: string | null;
  editionLabel: string | null;
  explanation: string;
  evidence: string[];
  recommendationRunId: string | null;
  ruleVersion: string | null;
  manualApprovalPreserved: boolean;
  overridden: boolean;
  createdAt: Date;
  updatedAt: Date;
}

function parseEvidence(raw: string | null | undefined): string[] {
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

function toIso(value: Date | number | string | null | undefined): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const date = new Date(typeof value === "number" ? value : value);
  if (Number.isNaN(date.getTime())) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return new Date(numeric).toISOString();
    return null;
  }
  return date.toISOString();
}

export function mapAutoApproval(row: StoredAutoApproval): HtsAutoApprovalRecord {
  return {
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    originalHtsCode: row.originalHtsCode,
    recommendedHtsCode: row.recommendedHtsCode,
    alternativeHtsCode: row.alternativeHtsCode,
    validationStatus: row.validationStatus,
    approvalMethod: row.approvalMethod,
    approvedAt: toIso(row.approvedAt),
    confidence: row.confidence,
    ranking: row.ranking,
    editionId: row.editionId,
    editionLabel: row.editionLabel,
    explanation: row.explanation,
    evidence: row.evidence,
    recommendationRunId: row.recommendationRunId,
    ruleVersion: row.ruleVersion,
    manualApprovalPreserved: row.manualApprovalPreserved,
    overridden: row.overridden,
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
  };
}

function fromSqlite(
  row: typeof htsAutoApprovals.$inferSelect,
): StoredAutoApproval {
  return {
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    originalHtsCode: row.originalHtsCode,
    recommendedHtsCode: row.recommendedHtsCode,
    alternativeHtsCode: row.alternativeHtsCode,
    validationStatus: row.validationStatus as HtsAutoApprovalStatus,
    approvalMethod: row.approvalMethod,
    approvedAt: row.approvedAt ?? null,
    confidence: row.confidence,
    ranking: row.ranking,
    editionId: row.editionId,
    editionLabel: row.editionLabel,
    explanation: row.explanation,
    evidence: parseEvidence(row.evidenceJson),
    recommendationRunId: row.recommendationRunId,
    ruleVersion: row.ruleVersion ?? null,
    manualApprovalPreserved: Boolean(row.manualApprovalPreserved),
    overridden: Boolean(row.overridden),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type PgApprovalRow = {
  id: string;
  product_id: string;
  shipment_id: string;
  original_hts_code: string | null;
  recommended_hts_code: string | null;
  alternative_hts_code: string | null;
  validation_status: string;
  approval_method: string | null;
  approved_at: number | string | null;
  confidence: number | string | null;
  ranking: number | string | null;
  edition_id: string | null;
  edition_label: string | null;
  explanation: string;
  evidence_json: string;
  recommendation_run_id: string | null;
  rule_version?: string | null;
  manual_approval_preserved: number | string;
  overridden: number | string;
  created_at: number | string;
  updated_at: number | string;
};

function fromPg(row: PgApprovalRow): StoredAutoApproval {
  return {
    id: row.id,
    productId: row.product_id,
    shipmentId: row.shipment_id,
    originalHtsCode: row.original_hts_code,
    recommendedHtsCode: row.recommended_hts_code,
    alternativeHtsCode: row.alternative_hts_code,
    validationStatus: row.validation_status as HtsAutoApprovalStatus,
    approvalMethod: row.approval_method,
    approvedAt:
      row.approved_at == null ? null : new Date(Number(row.approved_at)),
    confidence: row.confidence == null ? null : Number(row.confidence),
    ranking: row.ranking == null ? null : Number(row.ranking),
    editionId: row.edition_id,
    editionLabel: row.edition_label,
    explanation: row.explanation,
    evidence: parseEvidence(row.evidence_json),
    recommendationRunId: row.recommendation_run_id,
    ruleVersion: row.rule_version ?? null,
    manualApprovalPreserved: Number(row.manual_approval_preserved) === 1,
    overridden: Number(row.overridden) === 1,
    createdAt: new Date(Number(row.created_at)),
    updatedAt: new Date(Number(row.updated_at)),
  };
}

export async function getAutoApprovalForProduct(
  productId: string,
  database: Database = defaultDb,
  pool?: Pool,
): Promise<StoredAutoApproval | null> {
  if (pool || isPostgresProvider()) {
    const client = pool ?? getAppPostgresPool();
    const result = await client.query<PgApprovalRow>(
      `SELECT * FROM hts_auto_approvals WHERE product_id = $1 LIMIT 1`,
      [productId],
    );
    return result.rows[0] ? fromPg(result.rows[0]) : null;
  }
  const rows = await database
    .select()
    .from(htsAutoApprovals)
    .where(eq(htsAutoApprovals.productId, productId))
    .limit(1);
  return rows[0] ? fromSqlite(rows[0]) : null;
}

export async function listAutoApprovalsForShipment(
  shipmentId: string,
  database: Database = defaultDb,
): Promise<StoredAutoApproval[]> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<PgApprovalRow>(
      `SELECT * FROM hts_auto_approvals WHERE shipment_id = $1`,
      [shipmentId],
    );
    return result.rows.map(fromPg);
  }
  const rows = await database
    .select()
    .from(htsAutoApprovals)
    .where(eq(htsAutoApprovals.shipmentId, shipmentId));
  return rows.map(fromSqlite);
}

export async function listAutoApprovalHistory(
  productId: string,
  database: Database = defaultDb,
): Promise<HtsAutoApprovalHistoryRecord[]> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{
      id: string;
      product_id: string;
      shipment_id: string;
      event_type: string;
      previous_status: string | null;
      new_status: string | null;
      snapshot_json: string;
      created_at: number | string;
    }>(
      `SELECT * FROM hts_auto_approval_history WHERE product_id = $1 ORDER BY created_at DESC`,
      [productId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      productId: row.product_id,
      shipmentId: row.shipment_id,
      eventType: row.event_type,
      previousStatus: row.previous_status,
      newStatus: row.new_status,
      snapshot: safeSnapshot(row.snapshot_json),
      createdAt: toIso(Number(row.created_at)) ?? new Date(0).toISOString(),
    }));
  }
  const rows = await database
    .select()
    .from(htsAutoApprovalHistory)
    .where(eq(htsAutoApprovalHistory.productId, productId))
    .orderBy(desc(htsAutoApprovalHistory.createdAt));
  return rows.map((row) => ({
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    eventType: row.eventType,
    previousStatus: row.previousStatus,
    newStatus: row.newStatus,
    snapshot: safeSnapshot(row.snapshotJson),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
  }));
}

function safeSnapshot(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function upsertAutoApproval(
  input: StoredAutoApproval,
  database: Database = defaultDb,
): Promise<StoredAutoApproval> {
  const existing = await getAutoApprovalForProduct(input.productId, database);
  const evidenceJson = JSON.stringify(input.evidence);
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    if (existing) {
      await pool.query(
        `UPDATE hts_auto_approvals SET
           original_hts_code = $2,
           recommended_hts_code = $3,
           alternative_hts_code = $4,
           validation_status = $5,
           approval_method = $6,
           approved_at = $7,
           confidence = $8,
           ranking = $9,
           edition_id = $10,
           edition_label = $11,
           explanation = $12,
           evidence_json = $13,
           recommendation_run_id = $14,
           rule_version = $15,
           manual_approval_preserved = $16,
           overridden = $17,
           updated_at = $18
         WHERE product_id = $1`,
        [
          input.productId,
          input.originalHtsCode,
          input.recommendedHtsCode,
          input.alternativeHtsCode,
          input.validationStatus,
          input.approvalMethod,
          input.approvedAt ? input.approvedAt.getTime() : null,
          input.confidence,
          input.ranking,
          input.editionId,
          input.editionLabel,
          input.explanation,
          evidenceJson,
          input.recommendationRunId,
          input.ruleVersion,
          input.manualApprovalPreserved ? 1 : 0,
          input.overridden ? 1 : 0,
          input.updatedAt.getTime(),
        ],
      );
      return (await getAutoApprovalForProduct(input.productId, database))!;
    }
    await pool.query(
      `INSERT INTO hts_auto_approvals (
         id, product_id, shipment_id, original_hts_code, recommended_hts_code,
         alternative_hts_code, validation_status, approval_method, approved_at,
         confidence, ranking, edition_id, edition_label, explanation, evidence_json,
         recommendation_run_id, rule_version, manual_approval_preserved, overridden,
         created_at, updated_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21
       )
       ON CONFLICT (product_id) DO NOTHING`,
      [
        input.id,
        input.productId,
        input.shipmentId,
        input.originalHtsCode,
        input.recommendedHtsCode,
        input.alternativeHtsCode,
        input.validationStatus,
        input.approvalMethod,
        input.approvedAt ? input.approvedAt.getTime() : null,
        input.confidence,
        input.ranking,
        input.editionId,
        input.editionLabel,
        input.explanation,
        evidenceJson,
        input.recommendationRunId,
        input.ruleVersion,
        input.manualApprovalPreserved ? 1 : 0,
        input.overridden ? 1 : 0,
        input.createdAt.getTime(),
        input.updatedAt.getTime(),
      ],
    );
    return (await getAutoApprovalForProduct(input.productId, database))!;
  }

  if (existing) {
    await database
      .update(htsAutoApprovals)
      .set({
        originalHtsCode: input.originalHtsCode,
        recommendedHtsCode: input.recommendedHtsCode,
        alternativeHtsCode: input.alternativeHtsCode,
        validationStatus: input.validationStatus,
        approvalMethod: input.approvalMethod,
        approvedAt: input.approvedAt,
        confidence: input.confidence,
        ranking: input.ranking,
        editionId: input.editionId,
        editionLabel: input.editionLabel,
        explanation: input.explanation,
        evidenceJson,
        recommendationRunId: input.recommendationRunId,
        ruleVersion: input.ruleVersion,
        manualApprovalPreserved: input.manualApprovalPreserved,
        overridden: input.overridden,
        updatedAt: input.updatedAt,
      })
      .where(eq(htsAutoApprovals.productId, input.productId));
    return (await getAutoApprovalForProduct(input.productId, database))!;
  }

  await database.insert(htsAutoApprovals).values({
    id: input.id,
    productId: input.productId,
    shipmentId: input.shipmentId,
    originalHtsCode: input.originalHtsCode,
    recommendedHtsCode: input.recommendedHtsCode,
    alternativeHtsCode: input.alternativeHtsCode,
    validationStatus: input.validationStatus,
    approvalMethod: input.approvalMethod,
    approvedAt: input.approvedAt,
    confidence: input.confidence,
    ranking: input.ranking,
    editionId: input.editionId,
    editionLabel: input.editionLabel,
    explanation: input.explanation,
    evidenceJson,
    recommendationRunId: input.recommendationRunId,
    ruleVersion: input.ruleVersion,
    manualApprovalPreserved: input.manualApprovalPreserved,
    overridden: input.overridden,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  });
  return (await getAutoApprovalForProduct(input.productId, database))!;
}

export async function appendAutoApprovalHistory(
  input: {
    productId: string;
    shipmentId: string;
    eventType: string;
    previousStatus: string | null;
    newStatus: string | null;
    snapshot: Record<string, unknown>;
  },
  database: Database = defaultDb,
) {
  const id = createId();
  const createdAt = new Date();
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    await pool.query(
      `INSERT INTO hts_auto_approval_history (
         id, product_id, shipment_id, event_type, previous_status, new_status, snapshot_json, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        input.productId,
        input.shipmentId,
        input.eventType,
        input.previousStatus,
        input.newStatus,
        JSON.stringify(input.snapshot),
        createdAt.getTime(),
      ],
    );
    return;
  }
  await database.insert(htsAutoApprovalHistory).values({
    id,
    productId: input.productId,
    shipmentId: input.shipmentId,
    eventType: input.eventType,
    previousStatus: input.previousStatus,
    newStatus: input.newStatus,
    snapshotJson: JSON.stringify(input.snapshot),
    createdAt,
  });
}

export async function listAutoApprovedProductIds(
  database: Database = defaultDb,
): Promise<Array<{ productId: string; editionId: string | null }>> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<{
      product_id: string;
      edition_id: string | null;
    }>(
      `SELECT product_id, edition_id FROM hts_auto_approvals WHERE validation_status = 'auto_approved'`,
    );
    return result.rows.map((row) => ({
      productId: row.product_id,
      editionId: row.edition_id,
    }));
  }
  const rows = await database
    .select({
      productId: htsAutoApprovals.productId,
      editionId: htsAutoApprovals.editionId,
      status: htsAutoApprovals.validationStatus,
    })
    .from(htsAutoApprovals);
  return rows
    .filter((row) => row.status === "auto_approved")
    .map((row) => ({ productId: row.productId, editionId: row.editionId }));
}
