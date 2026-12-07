import {
  auditHistoryQuerySchema,
  type AuditAction,
  type AuditEntityType,
  type AuditEvent,
  type AuditHistoryQuery,
} from "@clearentry/shared";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isPostgresProvider,
  requireEpochMs,
} from "../../database/postgres/pool";
import { auditEvents } from "../../database/schema";

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  return new Date(value).toISOString();
}

function parseJsonObject(
  value: string | null | undefined,
): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function mapEvent(row: typeof auditEvents.$inferSelect): AuditEvent {
  return {
    id: row.id,
    entityType: row.entityType as AuditEntityType,
    entityId: row.entityId,
    shipmentId: row.shipmentId,
    action: row.action as AuditAction,
    summary: row.summary,
    actorId: row.actorId,
    previousValues: parseJsonObject(row.previousValuesJson),
    newValues: parseJsonObject(row.newValuesJson),
    metadata: parseJsonObject(row.metadataJson),
    createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
  };
}

function mapPostgresEvent(row: Record<string, unknown>): AuditEvent {
  return {
    id: String(row.id),
    entityType: String(row.entity_type) as AuditEntityType,
    entityId: String(row.entity_id),
    shipmentId: row.shipment_id == null ? null : String(row.shipment_id),
    action: String(row.action) as AuditAction,
    summary: String(row.summary),
    actorId: row.actor_id == null ? null : String(row.actor_id),
    previousValues: parseJsonObject(
      row.previous_values_json == null
        ? null
        : String(row.previous_values_json),
    ),
    newValues: parseJsonObject(
      row.new_values_json == null ? null : String(row.new_values_json),
    ),
    metadata: parseJsonObject(
      row.metadata_json == null ? null : String(row.metadata_json),
    ),
    createdAt:
      toIso(requireEpochMs(row.created_at as number | string | null)) ??
      new Date(0).toISOString(),
  };
}

export interface RecordAuditEventInput {
  entityType: AuditEntityType;
  entityId: string;
  shipmentId?: string | null;
  action: AuditAction;
  summary: string;
  actorId?: string | null;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
}

async function recordPostgres(input: RecordAuditEventInput) {
  const id = createId();
  const now = Date.now();
  const pool = getAppPostgresPool();
  await pool.query(
    `INSERT INTO audit_events (
       id, entity_type, entity_id, shipment_id, action, summary, actor_id,
       previous_values_json, new_values_json, metadata_json, created_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      id,
      input.entityType,
      input.entityId,
      input.shipmentId ?? null,
      input.action,
      input.summary,
      input.actorId ?? null,
      input.previousValues ? JSON.stringify(input.previousValues) : null,
      input.newValues ? JSON.stringify(input.newValues) : null,
      input.metadata ? JSON.stringify(input.metadata) : null,
      now,
    ],
  );
  return { id };
}

async function listForShipmentPostgres(
  shipmentId: string,
  query?: AuditHistoryQuery,
) {
  const parsed = auditHistoryQuerySchema.parse(query ?? {});
  const filters = [`shipment_id = $1`];
  const params: unknown[] = [shipmentId];

  if (parsed.entityType) {
    params.push(parsed.entityType);
    filters.push(`entity_type = $${params.length}`);
  }
  if (parsed.action) {
    params.push(parsed.action);
    filters.push(`action = $${params.length}`);
  }
  if (parsed.from) {
    params.push(new Date(`${parsed.from}T00:00:00.000Z`).getTime());
    filters.push(`created_at >= $${params.length}`);
  }
  if (parsed.to) {
    params.push(new Date(`${parsed.to}T23:59:59.999Z`).getTime());
    filters.push(`created_at <= $${params.length}`);
  }

  params.push(parsed.limit);
  const pool = getAppPostgresPool();
  const result = await pool.query(
    `SELECT * FROM audit_events
     WHERE ${filters.join(" AND ")}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params,
  );
  return {
    data: result.rows.map((row) =>
      mapPostgresEvent(row as Record<string, unknown>),
    ),
  };
}

export function createAuditService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  return {
    async record(input: RecordAuditEventInput) {
      if (isPostgresProvider()) {
        return recordPostgres(input);
      }

      const id = createId();
      const now = new Date();
      await database.insert(auditEvents).values({
        id,
        entityType: input.entityType,
        entityId: input.entityId,
        shipmentId: input.shipmentId ?? null,
        action: input.action,
        summary: input.summary,
        actorId: input.actorId ?? null,
        previousValuesJson: input.previousValues
          ? JSON.stringify(input.previousValues)
          : null,
        newValuesJson: input.newValues ? JSON.stringify(input.newValues) : null,
        metadataJson: input.metadata ? JSON.stringify(input.metadata) : null,
        createdAt: now,
      });
      return { id };
    },

    async listForShipment(shipmentId: string, query?: AuditHistoryQuery) {
      if (isPostgresProvider()) {
        return listForShipmentPostgres(shipmentId, query);
      }

      const parsed = auditHistoryQuerySchema.parse(query ?? {});
      const filters = [eq(auditEvents.shipmentId, shipmentId)];

      if (parsed.entityType) {
        filters.push(eq(auditEvents.entityType, parsed.entityType));
      }
      if (parsed.action) {
        filters.push(eq(auditEvents.action, parsed.action));
      }
      if (parsed.from) {
        filters.push(
          gte(auditEvents.createdAt, new Date(`${parsed.from}T00:00:00.000Z`)),
        );
      }
      if (parsed.to) {
        filters.push(
          lte(auditEvents.createdAt, new Date(`${parsed.to}T23:59:59.999Z`)),
        );
      }

      const rows = await database
        .select()
        .from(auditEvents)
        .where(and(...filters))
        .orderBy(desc(auditEvents.createdAt))
        .limit(parsed.limit);

      return { data: rows.map(mapEvent) };
    },
  };
}

export const auditService = createAuditService();

/** Fire-and-forget safe audit helper used by other modules. */
export async function recordAuditEvent(
  input: RecordAuditEventInput,
  database?: Database,
) {
  if (isPostgresProvider()) {
    return recordPostgres(input);
  }
  const service = createAuditService({ database });
  return service.record(input);
}
