import { ApiError } from "@/services/api";

function isNetworkFailure(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("failed to fetch") ||
    normalized.includes("networkerror") ||
    normalized.includes("load failed") ||
    normalized.includes("network request failed")
  );
}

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

  if (err instanceof ApiError) {
    if (err.status === 502 || err.status === 503 || err.status === 504) {
      return `Approval interrupted (${err.status}). The Free beta service may have restarted under memory pressure — wait for health to recover, then retry Approve.`;
    }
    if (err.message.trim()) return err.message;
  }

  if (err instanceof TypeError && isNetworkFailure(err.message)) {
    return "Connection dropped during approval (Failed to fetch). On Free beta this usually means the API restarted or timed out — wait a few seconds and retry Approve.";
  }

  if (err instanceof Error && err.message.trim()) {
    if (isNetworkFailure(err.message)) {
      return "Connection dropped during approval (Failed to fetch). On Free beta this usually means the API restarted or timed out — wait a few seconds and retry Approve.";
    }
    return err.message;
  }
  if (typeof err === "string" && err.trim()) return err;
  return fallback;
}
