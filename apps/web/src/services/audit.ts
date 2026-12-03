import type { AuditHistoryQuery, AuditHistoryResponse } from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function getShipmentAuditHistory(
  shipmentId: string,
  query?: AuditHistoryQuery,
) {
  const params = new URLSearchParams();
  if (query?.entityType) params.set("entityType", query.entityType);
  if (query?.action) params.set("action", query.action);
  if (query?.from) params.set("from", query.from);
  if (query?.to) params.set("to", query.to);
  if (query?.limit) params.set("limit", String(query.limit));
  const suffix = params.toString() ? `?${params.toString()}` : "";
  const response = await apiRequest<AuditHistoryResponse>(
    `/api/shipments/${shipmentId}/audit-history${suffix}`,
  );
  return response.data;
}
