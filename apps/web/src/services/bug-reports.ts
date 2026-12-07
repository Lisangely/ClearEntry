import type {
  BugReport,
  BugReportListResponse,
  CreateBugReportInput,
  UpdateBugReportInput,
} from "@clearentry/shared";
import { apiRequest } from "@/services/api";

export async function createBugReport(
  input: CreateBugReportInput,
): Promise<BugReport> {
  const body = await apiRequest<{ data: BugReport }>("/api/bug-reports", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return body.data;
}

export async function listBugReports(): Promise<BugReport[]> {
  const body = await apiRequest<BugReportListResponse>("/api/bug-reports");
  return body.data;
}

export async function updateBugReport(
  id: string,
  input: UpdateBugReportInput,
): Promise<BugReport> {
  const body = await apiRequest<{ data: BugReport }>(`/api/bug-reports/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  return body.data;
}
