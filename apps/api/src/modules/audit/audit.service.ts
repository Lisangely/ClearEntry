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

export function createAuditService(options?: { database?: Database }) {
  const database = options?.database ?? defaultDb;

  return {
    async record(input: RecordAuditEventInput) {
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
  const service = createAuditService({ database });
  return service.record(input);
}
