import type { DashboardSummary, DashboardSummaryResponse } from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const response = await apiRequest<DashboardSummaryResponse>(
    "/api/dashboard/summary",
  );
  return response.data;
}
