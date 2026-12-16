import { describe, expect, it } from "vitest";
import { HTS_AUTO_APPROVAL_RULE_VERSION } from "@clearentry/shared";
import { evaluateHtsAutoApproval } from "./hts-auto-approval";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

describe("HTS auto-approval reconciliation policy", () => {
  it("exposes a stable rule version for soft-signal exact matches", () => {
    expect(HTS_AUTO_APPROVAL_RULE_VERSION).toBe(
      "exact-top-match-soft-signals-v2",
    );
  });

  it("auto-approves named Nylon Case shape without SKU special-casing", () => {
    const editionCodes = [
      {
        htsCode: "6305.39.00.00",
        normalizedCode: "6305390000",
        classificationLevel: "statistical",
      },
    ];
    for (const sku of [
      "casecn2eodfullb",
      "casecn2tuxblk",
      "casecn3wizmon",
      "casecn3wizmon#2",
      "casecn11",
    ]) {
      const result = evaluateHtsAutoApproval({
        originalHtsCode: "6305.39.0000",
        recommendationCompleted: true,
        candidates: [
          {
            htsCode: "6305.39.00.00",
            searchRelevanceScore: sku.includes("wizmon") ? 37 : 35,
            candidateLabel: "requires_more_information",
            missingAttributes: ["material", "intendedUse"],
            conflictFlags: ["generic_other_line"],
          },
        ],
        editionCodes,
        classificationConflicts: ["generic_other_line"],
      });
      expect(result.status, sku).toBe("auto_approved");
      expect(result.approvalMethod, sku).toBe("automatic_top_match");
    }
  });

  it("keeps prepare and shipment refresh from awaiting full reevaluation", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const routes = readFileSync(path.join(here, "hts.routes.ts"), "utf8");
    const lifecycle = readFileSync(
      path.join(here, "hts-import-classification.ts"),
      "utf8",
    );
    const refresh = readFileSync(
      path.join(here, "hts-auto-approval-reconciliation.ts"),
      "utf8",
    );
    expect(routes).toContain("Always return persisted statuses first");
    expect(routes).toMatch(/void import\("\.\/hts-import-classification"\)/);
    expect(lifecycle).toMatch(
      /void import\("\.\/hts-auto-approval-reconciliation"\)/,
    );
    expect(refresh).toContain(
      "if (approval?.validationStatus === \"auto_approved\")",
    );
    expect(refresh).toContain("loadProducts(database, shipmentId)");
  });
});
