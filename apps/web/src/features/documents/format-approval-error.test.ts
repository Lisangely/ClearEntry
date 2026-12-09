import { describe, expect, it } from "vitest";
import { ApiError } from "@/services/api";
import { formatApprovalError } from "./format-approval-error";

describe("formatApprovalError", () => {
  it("prefers backend validation issues when present", () => {
    const err = new ApiError(400, "Blocking validation errors", {
      issues: ["Line 1 missing origin", "Total mismatch"],
    });
    expect(formatApprovalError(err)).toBe(
      "Line 1 missing origin · Total mismatch",
    );
  });

  it("falls back to the error message", () => {
    expect(formatApprovalError(new ApiError(500, "Server down"))).toBe(
      "Server down",
    );
    expect(formatApprovalError(new Error("boom"), "fallback")).toBe("boom");
    expect(formatApprovalError({}, "fallback")).toBe("fallback");
  });

  it("explains Failed to fetch / Free proxy drops", () => {
    expect(formatApprovalError(new TypeError("Failed to fetch"))).toMatch(
      /Connection dropped during approval/i,
    );
    expect(formatApprovalError(new ApiError(502, "Bad Gateway"))).toMatch(
      /Free beta service may have restarted/i,
    );
  });
});
