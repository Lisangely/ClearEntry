import { z } from "zod";

export const AUDIT_ENTITY_TYPES = [
  "company",
  "shipment",
  "product",
  "document",
  "extraction",
  "comparison",
  "hts_review",
  "duty_estimate",
  "tariff_review",
  "adcvd_review",
  "compliance_report",
] as const;
export const auditEntityTypeSchema = z.enum(AUDIT_ENTITY_TYPES);
export type AuditEntityType = z.infer<typeof auditEntityTypeSchema>;

export const AUDIT_ACTIONS = [
  "created",
  "updated",
  "deleted",
  "status_changed",
  "uploaded",
  "reviewed",
  "approved",
  "rejected",
  "resolved",
  "calculated",
  "generated",
  "confirmed",
] as const;
export const auditActionSchema = z.enum(AUDIT_ACTIONS);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditHistoryQuerySchema = z.object({
  entityType: auditEntityTypeSchema.optional(),
  action: auditActionSchema.optional(),
  from: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(100),
});
export type AuditHistoryQuery = z.infer<typeof auditHistoryQuerySchema>;

export interface AuditEvent {
  id: string;
  entityType: AuditEntityType;
  entityId: string;
  shipmentId: string | null;
  action: AuditAction;
  summary: string;
  actorId: string | null;
  previousValues: Record<string, unknown> | null;
  newValues: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuditHistoryResponse {
  data: AuditEvent[];
}
