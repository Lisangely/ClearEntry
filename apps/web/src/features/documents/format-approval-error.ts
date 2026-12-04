import { ApiError } from "@/services/api";

/** Prefer backend validation issues when present; otherwise the error message. */
export function formatApprovalError(
  err: unknown,
  fallback = "Unable to approve document",
): string {
  if (
    err instanceof ApiError &&
    err.details &&
    typeof err.details === "object" &&
    "issues" in err.details &&
    Array.isArray((err.details as { issues?: unknown }).issues)
  ) {
    const issues = (err.details as { issues: string[] }).issues.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
    if (issues.length > 0) return issues.join(" · ");
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}
