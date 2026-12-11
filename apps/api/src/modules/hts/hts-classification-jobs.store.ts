import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../../database/client";
import { db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { getAppPostgresPool, isPostgresProvider } from "../../database/postgres/pool";
import { htsClassificationJobs } from "../../database/schema/hts-classification-jobs";

export type ClassificationJobStatus = "pending" | "checking" | "completed" | "failed";

export interface ClassificationJob {
  id: string;
  productId: string;
  shipmentId: string;
  status: ClassificationJobStatus;
  attempts: number;
  lastError: string | null;
  forceReclassify: boolean;
  createdAt: Date;
  updatedAt: Date;
}

type PgJobRow = {
  id: string;
  product_id: string;
  shipment_id: string;
  status: string;
  attempts: number | string;
  last_error: string | null;
  force_reclassify: number | string;
  created_at: number | string;
  updated_at: number | string;
};

function fromPg(row: PgJobRow): ClassificationJob {
  return {
    id: row.id,
    productId: row.product_id,
    shipmentId: row.shipment_id,
    status: row.status as ClassificationJobStatus,
    attempts: Number(row.attempts),
    lastError: row.last_error,
    forceReclassify: Number(row.force_reclassify) === 1,
    createdAt: new Date(Number(row.created_at)),
    updatedAt: new Date(Number(row.updated_at)),
  };
}

function fromSqlite(
  row: typeof htsClassificationJobs.$inferSelect,
): ClassificationJob {
  return {
    id: row.id,
    productId: row.productId,
    shipmentId: row.shipmentId,
    status: row.status as ClassificationJobStatus,
    attempts: row.attempts,
    lastError: row.lastError,
    forceReclassify: Boolean(row.forceReclassify),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function findActiveJobForProduct(
  productId: string,
  database: Database = defaultDb,
): Promise<ClassificationJob | null> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<PgJobRow>(
      `SELECT * FROM hts_classification_jobs
       WHERE product_id = $1 AND status IN ('pending', 'checking')
       ORDER BY created_at DESC
       LIMIT 1`,
      [productId],
    );
    return result.rows[0] ? fromPg(result.rows[0]) : null;
  }
  const rows = await database
    .select()
    .from(htsClassificationJobs)
    .where(
      and(
        eq(htsClassificationJobs.productId, productId),
        inArray(htsClassificationJobs.status, ["pending", "checking"]),
      ),
    );
  return rows[0] ? fromSqlite(rows[0]) : null;
}

export async function insertClassificationJob(
  input: {
    productId: string;
    shipmentId: string;
    forceReclassify?: boolean;
  },
  database: Database = defaultDb,
): Promise<ClassificationJob> {
  const now = new Date();
  const job: ClassificationJob = {
    id: createId(),
    productId: input.productId,
    shipmentId: input.shipmentId,
    status: "pending",
    attempts: 0,
    lastError: null,
    forceReclassify: Boolean(input.forceReclassify),
    createdAt: now,
    updatedAt: now,
  };
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    await pool.query(
      `INSERT INTO hts_classification_jobs (
         id, product_id, shipment_id, status, attempts, last_error,
         force_reclassify, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        job.id,
        job.productId,
        job.shipmentId,
        job.status,
        job.attempts,
        job.lastError,
        job.forceReclassify ? 1 : 0,
        job.createdAt.getTime(),
        job.updatedAt.getTime(),
      ],
    );
    return job;
  }
  await database.insert(htsClassificationJobs).values({
    id: job.id,
    productId: job.productId,
    shipmentId: job.shipmentId,
    status: job.status,
    attempts: job.attempts,
    lastError: job.lastError,
    forceReclassify: job.forceReclassify,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  });
  return job;
}

export async function updateClassificationJob(
  id: string,
  patch: {
    status?: ClassificationJobStatus;
    attempts?: number;
    lastError?: string | null;
    forceReclassify?: boolean;
  },
  database: Database = defaultDb,
) {
  const now = new Date();
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    await pool.query(
      `UPDATE hts_classification_jobs
       SET status = COALESCE($2, status),
           attempts = COALESCE($3, attempts),
           last_error = CASE WHEN $4::int = 1 THEN $5 ELSE last_error END,
           force_reclassify = COALESCE($6, force_reclassify),
           updated_at = $7
       WHERE id = $1`,
      [
        id,
        patch.status ?? null,
        patch.attempts ?? null,
        patch.lastError !== undefined ? 1 : 0,
        patch.lastError ?? null,
        patch.forceReclassify === undefined ? null : patch.forceReclassify ? 1 : 0,
        now.getTime(),
      ],
    );
    return;
  }
  await database
    .update(htsClassificationJobs)
    .set({
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.attempts !== undefined ? { attempts: patch.attempts } : {}),
      ...(patch.lastError !== undefined ? { lastError: patch.lastError } : {}),
      ...(patch.forceReclassify !== undefined
        ? { forceReclassify: patch.forceReclassify }
        : {}),
      updatedAt: now,
    })
    .where(eq(htsClassificationJobs.id, id));
}

export async function listClassificationJobsByStatuses(
  statuses: ClassificationJobStatus[],
  database: Database = defaultDb,
): Promise<ClassificationJob[]> {
  if (statuses.length === 0) return [];
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<PgJobRow>(
      `SELECT * FROM hts_classification_jobs WHERE status = ANY($1::text[])`,
      [statuses],
    );
    return result.rows.map(fromPg);
  }
  const rows = await database
    .select()
    .from(htsClassificationJobs)
    .where(inArray(htsClassificationJobs.status, statuses));
  return rows.map(fromSqlite);
}

export async function listClassificationJobsForShipment(
  shipmentId: string,
  database: Database = defaultDb,
): Promise<ClassificationJob[]> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<PgJobRow>(
      `SELECT * FROM hts_classification_jobs WHERE shipment_id = $1`,
      [shipmentId],
    );
    return result.rows.map(fromPg);
  }
  const rows = await database
    .select()
    .from(htsClassificationJobs)
    .where(eq(htsClassificationJobs.shipmentId, shipmentId));
  return rows.map(fromSqlite);
}

export async function getClassificationJob(
  id: string,
  database: Database = defaultDb,
): Promise<ClassificationJob | null> {
  if (isPostgresProvider()) {
    const pool = getAppPostgresPool();
    const result = await pool.query<PgJobRow>(
      `SELECT * FROM hts_classification_jobs WHERE id = $1 LIMIT 1`,
      [id],
    );
    return result.rows[0] ? fromPg(result.rows[0]) : null;
  }
  const rows = await database
    .select()
    .from(htsClassificationJobs)
    .where(eq(htsClassificationJobs.id, id))
    .limit(1);
  return rows[0] ? fromSqlite(rows[0]) : null;
}
