export interface AppVersionInfo {
  /** Human-readable badge, e.g. "ClearEntry Beta — Build 2026.12.07". */
  label: string;
  /** Opaque build id used for soft-update comparisons. */
  buildId: string;
  /** ISO date (YYYY-MM-DD) of the build label. */
  buildDate: string;
  channel: "local" | "beta" | "production";
}

export const createBugReportSchema = {
  titleMin: 3,
  titleMax: 120,
  descriptionMin: 10,
  descriptionMax: 4000,
} as const;

export type BugReportStatus =
  | "open"
  | "triaged"
  | "in_progress"
  | "resolved"
  | "wont_fix";

export interface BugReport {
  id: string;
  title: string;
  description: string;
  pageUrl: string | null;
  userAgent: string | null;
  reporterEmail: string | null;
  reporterUserId: string | null;
  appBuildId: string | null;
  status: BugReportStatus;
  adminNotes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CreateBugReportInput {
  title: string;
  description: string;
  pageUrl?: string | null;
  userAgent?: string | null;
  reporterEmail?: string | null;
  appBuildId?: string | null;
}

export interface UpdateBugReportInput {
  status?: BugReportStatus;
  adminNotes?: string | null;
}

export interface BugReportListResponse {
  data: BugReport[];
}
