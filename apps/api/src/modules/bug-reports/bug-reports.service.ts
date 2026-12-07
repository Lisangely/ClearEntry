import { desc, eq } from "drizzle-orm";
import type {
  BugReport,
  BugReportStatus,
  CreateBugReportInput,
  UpdateBugReportInput,
} from "@clearentry/shared";
import { createBugReportSchema } from "@clearentry/shared";
import { env } from "../../config";
import { db as defaultDb, type Database } from "../../database/client";
import { bugReports } from "../../database/schema";
import { createId } from "../../database/ids";
import { createPostgresPool } from "../../database/postgres/client";
import { HttpError } from "../../lib/http-error";
import { scrubSecrets } from "../../lib/scrub-secrets";

function toEpochMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) return asNumber;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now();
}

function mapRow(row: Record<string, unknown>): BugReport {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description),
    pageUrl: row.page_url == null ? null : String(row.page_url),
    userAgent: row.user_agent == null ? null : String(row.user_agent),
    reporterEmail:
      row.reporter_email == null ? null : String(row.reporter_email),
    reporterUserId:
      row.reporter_user_id == null ? null : String(row.reporter_user_id),
    appBuildId: row.app_build_id == null ? null : String(row.app_build_id),
    status: String(row.status) as BugReportStatus,
    adminNotes: row.admin_notes == null ? null : String(row.admin_notes),
    createdAt: toEpochMs(row.created_at),
    updatedAt: toEpochMs(row.updated_at),
  };
}

function mapSqlite(row: typeof bugReports.$inferSelect): BugReport {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    pageUrl: row.pageUrl,
    userAgent: row.userAgent,
    reporterEmail: row.reporterEmail,
    reporterUserId: row.reporterUserId,
    appBuildId: row.appBuildId,
    status: row.status as BugReportStatus,
    adminNotes: row.adminNotes,
    createdAt: toEpochMs(row.createdAt),
    updatedAt: toEpochMs(row.updatedAt),
  };
}

function validateCreate(input: CreateBugReportInput) {
  const title = scrubSecrets(input.title.trim());
  const description = scrubSecrets(input.description.trim());
  if (
    title.length < createBugReportSchema.titleMin ||
    title.length > createBugReportSchema.titleMax
  ) {
    throw new HttpError(400, "Title length is invalid");
  }
  if (
    description.length < createBugReportSchema.descriptionMin ||
    description.length > createBugReportSchema.descriptionMax
  ) {
    throw new HttpError(400, "Description length is invalid");
  }
  return {
    title,
    description,
    pageUrl: input.pageUrl?.trim() ? scrubSecrets(input.pageUrl.trim()) : null,
    userAgent: input.userAgent?.trim()
      ? input.userAgent.trim().slice(0, 500)
      : null,
    reporterEmail: input.reporterEmail?.trim()
      ? scrubSecrets(input.reporterEmail.trim()).slice(0, 200)
      : null,
    appBuildId: input.appBuildId?.trim()
      ? input.appBuildId.trim().slice(0, 120)
      : null,
  };
}

const ALLOWED_STATUSES: BugReportStatus[] = [
  "open",
  "triaged",
  "in_progress",
  "resolved",
  "wont_fix",
];

export function createBugReportsService(options?: { database?: Database }) {
  const sqliteDb = options?.database ?? defaultDb;

  async function create(
    input: CreateBugReportInput,
    reporterUserId: string | null,
  ): Promise<BugReport> {
    const cleaned = validateCreate(input);
    const id = createId();
    const now = Date.now();

    if (env.databaseProvider === "postgres") {
      if (!env.databaseUrl) {
        throw new HttpError(503, "Postgres is not configured");
      }
      const pool = createPostgresPool(env.databaseUrl);
      try {
        const result = await pool.query(
          `INSERT INTO bug_reports (
             id, title, description, page_url, user_agent, reporter_email,
             reporter_user_id, app_build_id, status, admin_notes, created_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',NULL,$9,$9)
           RETURNING *`,
          [
            id,
            cleaned.title,
            cleaned.description,
            cleaned.pageUrl,
            cleaned.userAgent,
            cleaned.reporterEmail,
            reporterUserId,
            cleaned.appBuildId,
            now,
          ],
        );
        return mapRow(result.rows[0] as Record<string, unknown>);
      } finally {
        await pool.end();
      }
    }

    await sqliteDb.insert(bugReports).values({
      id,
      title: cleaned.title,
      description: cleaned.description,
      pageUrl: cleaned.pageUrl,
      userAgent: cleaned.userAgent,
      reporterEmail: cleaned.reporterEmail,
      reporterUserId,
      appBuildId: cleaned.appBuildId,
      status: "open",
      adminNotes: null,
      createdAt: new Date(now),
      updatedAt: new Date(now),
    });

    const rows = await sqliteDb
      .select()
      .from(bugReports)
      .where(eq(bugReports.id, id))
      .limit(1);
    return mapSqlite(rows[0]!);
  }

  async function list(): Promise<BugReport[]> {
    if (env.databaseProvider === "postgres") {
      if (!env.databaseUrl) {
        throw new HttpError(503, "Postgres is not configured");
      }
      const pool = createPostgresPool(env.databaseUrl);
      try {
        const result = await pool.query(
          `SELECT * FROM bug_reports ORDER BY created_at DESC LIMIT 200`,
        );
        return result.rows.map((row) => mapRow(row as Record<string, unknown>));
      } finally {
        await pool.end();
      }
    }

    const rows = await sqliteDb
      .select()
      .from(bugReports)
      .orderBy(desc(bugReports.createdAt))
      .limit(200);
    return rows.map(mapSqlite);
  }

  async function update(
    id: string,
    input: UpdateBugReportInput,
  ): Promise<BugReport> {
    if (input.status && !ALLOWED_STATUSES.includes(input.status)) {
      throw new HttpError(400, "Invalid status");
    }
    const now = Date.now();
    const adminNotes =
      input.adminNotes === undefined
        ? undefined
        : input.adminNotes == null
          ? null
          : scrubSecrets(input.adminNotes).slice(0, 4000);

    if (env.databaseProvider === "postgres") {
      if (!env.databaseUrl) {
        throw new HttpError(503, "Postgres is not configured");
      }
      const pool = createPostgresPool(env.databaseUrl);
      try {
        const existing = await pool.query(
          `SELECT * FROM bug_reports WHERE id = $1 LIMIT 1`,
          [id],
        );
        if (!existing.rows[0]) {
          throw new HttpError(404, "Bug report not found");
        }
        const result = await pool.query(
          `UPDATE bug_reports
           SET status = COALESCE($2, status),
               admin_notes = CASE WHEN $3::boolean THEN $4 ELSE admin_notes END,
               updated_at = $5
           WHERE id = $1
           RETURNING *`,
          [
            id,
            input.status ?? null,
            adminNotes !== undefined,
            adminNotes ?? null,
            now,
          ],
        );
        return mapRow(result.rows[0] as Record<string, unknown>);
      } finally {
        await pool.end();
      }
    }

    const existing = await sqliteDb
      .select()
      .from(bugReports)
      .where(eq(bugReports.id, id))
      .limit(1);
    if (!existing[0]) {
      throw new HttpError(404, "Bug report not found");
    }

    await sqliteDb
      .update(bugReports)
      .set({
        ...(input.status ? { status: input.status } : {}),
        ...(adminNotes !== undefined ? { adminNotes } : {}),
        updatedAt: new Date(now),
      })
      .where(eq(bugReports.id, id));

    const rows = await sqliteDb
      .select()
      .from(bugReports)
      .where(eq(bugReports.id, id))
      .limit(1);
    return mapSqlite(rows[0]!);
  }

  return { create, list, update };
}

export const bugReportsService = createBugReportsService();
