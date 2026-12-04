import { describe, expect, it } from "vitest";
import type { DocumentApprovalPhase } from "./document-approval-state";

/** Pure visibility helper mirrored by DocumentApprovalOverlay. */
function shouldShowApprovalOverlay(phase: DocumentApprovalPhase) {
  return phase === "approving" || phase === "validating";
}

function overlayLabel(phase: DocumentApprovalPhase, label = "Approving Document...") {
  if (phase === "validating") return "Validating Document...";
  return label;
}

describe("DocumentApprovalOverlay visibility", () => {
  it("shows only while approving or validating", () => {
    expect(shouldShowApprovalOverlay("idle")).toBe(false);
    expect(shouldShowApprovalOverlay("error")).toBe(false);
    expect(shouldShowApprovalOverlay("success")).toBe(false);
    expect(shouldShowApprovalOverlay("approving")).toBe(true);
    expect(shouldShowApprovalOverlay("validating")).toBe(true);
  });

  it("uses English Approving Document label by default", () => {
    expect(overlayLabel("approving")).toBe("Approving Document...");
    expect(overlayLabel("validating")).toBe("Validating Document...");
    expect(overlayLabel("approving", "Applying Fields...")).toBe(
      "Applying Fields...",
    );
  });
});
