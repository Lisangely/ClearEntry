import type {
  ComplianceReportListResponse,
  ComplianceReportResponse,
  CreateComplianceReportInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function getShipmentComplianceReport(shipmentId: string) {
  const response = await apiRequest<ComplianceReportResponse>(
    `/api/shipments/${shipmentId}/compliance-report`,
  );
  return response.data;
}

export async function listShipmentComplianceReports(shipmentId: string) {
  return apiRequest<ComplianceReportListResponse>(
    `/api/shipments/${shipmentId}/compliance-reports`,
  );
}

export async function generateComplianceReport(
  shipmentId: string,
  input?: CreateComplianceReportInput,
) {
  const response = await apiRequest<ComplianceReportResponse>(
    `/api/shipments/${shipmentId}/compliance-reports`,
    {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    },
  );
  return response.data;
}

export function complianceReportPdfUrl(reportId: string) {
  return `/api/compliance-reports/${reportId}/pdf`;
}

export function complianceReportExcelUrl(reportId: string) {
  return `/api/compliance-reports/${reportId}/excel`;
}
