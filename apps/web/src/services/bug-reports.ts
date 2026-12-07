import type {
  BugReport,
  BugReportListResponse,
  CreateBugReportInput,
  UpdateBugReportInput,
} from "@clearentry/shared";

async function readError(response: Response) {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error || `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

export async function createBugReport(
  input: CreateBugReportInput,
): Promise<BugReport> {
  const response = await fetch("/api/bug-reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as { data: BugReport };
  return body.data;
}

export async function listBugReports(): Promise<BugReport[]> {
  const response = await fetch("/api/bug-reports");
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as BugReportListResponse;
  return body.data;
}

export async function updateBugReport(
  id: string,
  input: UpdateBugReportInput,
): Promise<BugReport> {
  const response = await fetch(`/api/bug-reports/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    throw new Error(await readError(response));
  }
  const body = (await response.json()) as { data: BugReport };
  return body.data;
}
