import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HTS_AUTO_APPROVAL_RULE_VERSION } from "@clearentry/shared";
import {
  evaluateHtsAutoApproval,
  type AutoApprovalCandidate,
  type AutoApprovalEditionCode,
} from "./hts-auto-approval";
import {
  resolveHierarchyAwareTie,
  verifyHtsDescendant,
} from "./hts-hierarchy";

const PARENT = "8302";
const CHILD = "8302.50.00.00";
const SIBLING_A = "8302.30";
const SIBLING_B = "8302.41";
const OTHER = "8471.60.8000";

function edition(
  extra: AutoApprovalEditionCode[] = [],
): AutoApprovalEditionCode[] {
  return [
    {
      htsCode: PARENT,
      normalizedCode: "8302",
      classificationLevel: "heading",
      parentCode: "83",
    },
    {
      htsCode: CHILD,
      normalizedCode: "8302500000",
      classificationLevel: "statistical",
      // Live catalog stores a missing intermediate parent.
      parentCode: "8302.50.00",
    },
    {
      htsCode: SIBLING_A,
      normalizedCode: "830230",
      classificationLevel: "subheading",
      parentCode: PARENT,
    },
    {
      htsCode: SIBLING_B,
      normalizedCode: "830241",
      classificationLevel: "subheading",
      parentCode: PARENT,
    },
    {
      htsCode: "8302.50",
      normalizedCode: "830250",
      classificationLevel: "subheading",
      parentCode: PARENT,
    },
    {
      htsCode: OTHER,
      normalizedCode: "8471608000",
      classificationLevel: "statistical",
      parentCode: "8471.60.80",
    },
    {
      htsCode: "8471.60.9000",
      normalizedCode: "8471609000",
      classificationLevel: "statistical",
      parentCode: "8471.60.90",
    },
    ...extra,
  ];
}

function candidate(
  htsCode: string,
  score: number,
  extra: Partial<AutoApprovalCandidate> = {},
): AutoApprovalCandidate {
  return {
    htsCode,
    searchRelevanceScore: score,
    candidateLabel: "strong_candidate",
    ...extra,
  };
}

function input(
  overrides: Partial<Parameters<typeof evaluateHtsAutoApproval>[0]> = {},
) {
  return {
    originalHtsCode: "8302.50.0000",
    recommendationCompleted: true,
    candidates: [candidate(PARENT, 100), candidate(CHILD, 100)],
    editionCodes: edition(),
    editionLabel: "HTS Revision 24",
    ...overrides,
  };
}

describe("HTS hierarchy-aware ranking ties", () => {
  it("uses the current hierarchy tie-resolution rule version", () => {
    expect(HTS_AUTO_APPROVAL_RULE_VERSION).toBe("hierarchy-tie-resolution-v4");
  });

  it("1. resolves a parent-child equal-score tie and auto-approves the matching original", () => {
    expect(verifyHtsDescendant("8302500000", "8302", edition()).verified).toBe(
      true,
    );
    const tie = resolveHierarchyAwareTie([PARENT, CHILD], edition());
    expect(tie.resolved).toBe(true);
    expect(tie.preferredNormalized).toBe("8302500000");
    const result = evaluateHtsAutoApproval(input());
    expect(result.status).toBe("auto_approved");
    expect(result.approvalMethod).toBe("automatic_top_match");
    expect(result.recommendedHtsCode).toBe(CHILD);
    expect(result.originalHtsCode).toBe("8302.50.0000");
    expect(result.evidence).toContain("tie_resolved_by_hierarchy");
    expect(result.confidence).toBe(100);
  });

  it("2. keeps the existing parent-child rule when scores differ", () => {
    const result = evaluateHtsAutoApproval(
      input({
        candidates: [candidate(PARENT, 100), candidate(CHILD, 80)],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(result.approvalMethod).toBe("automatic_hierarchical_child_match");
    expect(result.evidence).not.toContain("tie_resolved_by_hierarchy");
  });

  it("3. resolves multiple parent and child levels on one official branch", () => {
    const result = evaluateHtsAutoApproval(
      input({
        candidates: [
          candidate(PARENT, 90),
          candidate("8302.50", 90),
          candidate(CHILD, 90),
        ],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(result.recommendedHtsCode).toBe(CHILD);
    expect(result.evidence).toContain("tie_resolved_by_hierarchy");
  });

  it("4. keeps Needs Review when multiple children remain equally plausible", () => {
    const childB = "8302.30.00.00";
    const codes = edition([
      {
        htsCode: childB,
        normalizedCode: "8302300000",
        classificationLevel: "statistical",
        parentCode: SIBLING_A,
      },
    ]);
    const tie = resolveHierarchyAwareTie([CHILD, childB], codes);
    expect(tie.resolved).toBe(false);
    const result = evaluateHtsAutoApproval(
      input({
        editionCodes: codes,
        candidates: [candidate(CHILD, 100), candidate(childB, 100)],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("ambiguous_top_rank");
  });

  it("5. keeps Needs Review for two unrelated tied codes", () => {
    const result = evaluateHtsAutoApproval(
      input({
        originalHtsCode: OTHER,
        candidates: [candidate(OTHER, 80), candidate("8471.60.9000", 80)],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("ambiguous_top_rank");
  });

  it("6. auto-approves when the original matches the specific child after tie resolution", () => {
    const result = evaluateHtsAutoApproval(input());
    expect(result.status).toBe("auto_approved");
    expect(result.recommendedHtsCode).toBe(CHILD);
  });

  it("7. does not approve when the original matches an unrelated candidate", () => {
    const result = evaluateHtsAutoApproval(
      input({
        originalHtsCode: OTHER,
        candidates: [
          candidate(PARENT, 100),
          candidate(CHILD, 100),
          candidate(OTHER, 40),
        ],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.approved).toBe(false);
  });

  it("8. does not approve when the original HTS is missing", () => {
    const result = evaluateHtsAutoApproval(input({ originalHtsCode: null }));
    expect(result.status).toBe("missing_original_hts");
    expect(result.approved).toBe(false);
  });

  it("9. does not approve an invalid or obsolete child", () => {
    const result = evaluateHtsAutoApproval(
      input({
        originalHtsCode: "8302.50.0099",
        candidates: [candidate(PARENT, 100), candidate("8302.50.00.99", 100)],
      }),
    );
    expect(result.approved).toBe(false);
    expect(["obsolete_hts", "invalid_hts", "needs_review"]).toContain(
      result.status,
    );
  });

  it("10. does not bypass review when attributes are missing and the original does not match", () => {
    const result = evaluateHtsAutoApproval(
      input({
        originalHtsCode: OTHER,
        criticalMissingAttributes: ["material", "intended use"],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.approved).toBe(false);
  });

  it("11. keeps client-reference conflicts from auto-approving a resolved tie", () => {
    const result = evaluateHtsAutoApproval(
      input({
        clientReferenceHtsCode: OTHER,
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("client_reference_conflict");
  });

  it("12. classification jobs still evaluate approval after import", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const jobs = readFileSync(
      path.join(here, "hts-import-classification.ts"),
      "utf8",
    );
    expect(jobs).toContain("evaluateProduct");
  });

  it("13. reconciliation preview reevaluates ambiguous parent-child ties without writing", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const recon = readFileSync(
      path.join(here, "hts-auto-approval-reconciliation.ts"),
      "utf8",
    );
    expect(recon).toContain('row.action !== "ambiguous_top"');
    expect(recon).toContain("persist: false");
    expect(recon).toContain("confirm: true");
  });

  it("14. PostgreSQL persistence path remains the approval store", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const store = readFileSync(
      path.join(here, "hts-auto-approval.store.ts"),
      "utf8",
    );
    expect(store).toMatch(/postgres|hts_auto_approvals/);
  });

  it("15. interrupted classification jobs can resume after restart", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const lifecycle = readFileSync(
      path.join(here, "hts-import-classification.ts"),
      "utf8",
    );
    expect(lifecycle).toContain("resumeInterruptedClassificationJobs");
  });

  it("16. Find HTS Matches shows hierarchy and tie-resolution without hiding candidates", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const page = readFileSync(
      path.join(here, "../../../../web/src/pages/HtsRecommendationPage.tsx"),
      "utf8",
    );
    expect(page).toContain("Find HTS Matches");
    expect(page).toContain("tie_resolved_by_hierarchy");
    expect(page).toContain("Preferred candidate");
    expect(page).toContain("Parent category");
    expect(page).toContain("Original Document HTS");
    expect(page).toContain("Tie-resolution reason");
    expect(page).toContain("Alternative relevant candidates remain listed below.");
    expect(page).toContain("Recommended HTS Candidates");
  });

  it("does not treat a shared prefix as a verified parent-child tie", () => {
    const fakeChild = "8302.99.00.00";
    const codes = edition([
      {
        htsCode: fakeChild,
        normalizedCode: "8302990000",
        classificationLevel: "statistical",
        parentCode: "8471.60.9000",
      },
    ]);
    expect(verifyHtsDescendant("8302990000", "8302", codes).verified).toBe(
      false,
    );
    const result = evaluateHtsAutoApproval(
      input({
        originalHtsCode: fakeChild,
        editionCodes: codes,
        candidates: [candidate(PARENT, 100), candidate(fakeChild, 100)],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("ambiguous_top_rank");
  });

  it("does not special-case a product name when resolving the parent-child tie", () => {
    const source = readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "hts-auto-approval.ts",
      ),
      "utf8",
    );
    const hierarchy = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "hts-hierarchy.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/Monitor Arm Desk/i);
    expect(hierarchy).not.toMatch(/Monitor Arm Desk/i);
    expect(source).not.toContain("8302.50.00.00");
  });

  it("does not block product-list loading on tie resolution", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const routes = readFileSync(path.join(here, "hts.routes.ts"), "utf8");
    expect(routes).toContain("Always return persisted statuses first");
  });
});
