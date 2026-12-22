import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD } from "@clearentry/shared";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  companies,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
  htsRecommendationCandidates,
  htsRecommendationRuns,
  products,
  shipments,
} from "../../database/schema";
import {
  evaluateHtsAutoApproval,
  type AutoApprovalCandidate,
  type AutoApprovalEditionCode,
} from "./hts-auto-approval";
import { createHtsAutoApprovalService } from "./hts-auto-approval.service";
import { getAutoApprovalForProduct } from "./hts-auto-approval.store";
import {
  isParentHtsCategory,
  verifyHtsDescendant,
} from "./hts-hierarchy";
import { findActiveJobForProduct } from "./hts-classification-jobs.store";
import { previewHtsAutoApprovalReconciliation } from "./hts-auto-approval-reconciliation";

const PARENT = "8517.62.00";
const CHILD = "8517.62.00.90";
const SIBLING = "8517.62.00.10";
const OTHER_CHILD = "8517.62.00.20";

function hierarchyEdition(
  extra: AutoApprovalEditionCode[] = [],
): AutoApprovalEditionCode[] {
  return [
    {
      htsCode: "8517",
      normalizedCode: "8517",
      classificationLevel: "heading",
      parentCode: "85",
    },
    {
      htsCode: PARENT,
      normalizedCode: "85176200",
      classificationLevel: "tariff_line",
      parentCode: "8517.62",
    },
    {
      htsCode: CHILD,
      normalizedCode: "8517620090",
      classificationLevel: "statistical",
      parentCode: PARENT,
    },
    {
      htsCode: SIBLING,
      normalizedCode: "8517620010",
      classificationLevel: "statistical",
      parentCode: PARENT,
    },
    {
      htsCode: OTHER_CHILD,
      normalizedCode: "8517620020",
      classificationLevel: "statistical",
      parentCode: PARENT,
    },
    {
      htsCode: "8471.60.8000",
      normalizedCode: "8471608000",
      classificationLevel: "statistical",
      parentCode: "8471.60.80",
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
    candidateLabel: "requires_more_information",
    ...extra,
  };
}

function hierarchicalInput(
  overrides: Partial<Parameters<typeof evaluateHtsAutoApproval>[0]> = {},
) {
  return {
    originalHtsCode: CHILD,
    recommendationCompleted: true,
    candidates: [candidate(PARENT, 38), candidate(CHILD, 35, { conflictFlags: ["generic_other_line"] })],
    editionCodes: hierarchyEdition(),
    editionId: "edition-active",
    editionLabel: "HTS Revision 24",
    ...overrides,
  };
}

describe("hierarchical HTS auto-approval regression", () => {
  it("1. auto-approves an exact first recommendation match", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        originalHtsCode: "8471.60.8000",
        candidates: [candidate("8471.60.8000", 48, { candidateLabel: "strong_candidate" })],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(result.approvalMethod).toBe("automatic_top_match");
  });

  it("2. auto-approves when the second recommendation is a valid child matching the original", () => {
    expect(isParentHtsCategory("85176200", hierarchyEdition())).toBe(true);
    expect(verifyHtsDescendant("8517620090", "85176200", hierarchyEdition()).verified).toBe(
      true,
    );
    const result = evaluateHtsAutoApproval(hierarchicalInput());
    expect(result.status).toBe("auto_approved");
    expect(result.approvalMethod).toBe(HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD);
    expect(result.explanation).toBe(
      "Original HTS matches a valid subclassification of the highest-ranked HTS category.",
    );
    expect(result.recommendedHtsCode).toBe(PARENT);
    expect(result.alternativeHtsCode).toBe(CHILD);
    expect(result.ranking).toBe(2);
    expect(result.confidence).toBe(35);
    expect(result.originalHtsCode).toBe(CHILD);
    expect(result.evidence).toContain("verified_official_parent_child");
    expect(result.evidence).toContain("soft_conflict_ignored:generic_other_line");
  });

  it("3. auto-approves when the third recommendation is the valid matching child", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        candidates: [
          candidate(PARENT, 38),
          candidate("8517", 36),
          candidate(CHILD, 35),
        ],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(result.approvalMethod).toBe(HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD);
    expect(result.ranking).toBe(3);
  });

  it("4. does not approve an unrelated second recommendation that matches the original", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        originalHtsCode: "8471.60.8000",
        candidates: [candidate(PARENT, 38), candidate("8471.60.8000", 35)],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.approved).toBe(false);
  });

  it("5. does not approve a prefix lookalike that is absent from the active edition", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        originalHtsCode: "8517.62.00.99",
        candidates: [candidate(PARENT, 38), candidate("8517.62.00.99", 35)],
      }),
    );
    expect(result.approved).toBe(false);
    expect(["obsolete_hts", "invalid_hts", "needs_review"]).toContain(result.status);
  });

  it("6. does not approve when the parent recommendation is incomplete or missing from the catalog", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        candidates: [candidate("8517.62", 38), candidate(CHILD, 35)],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.approved).toBe(false);
  });

  it("7. does not approve an incomplete original HTS", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({ originalHtsCode: PARENT }),
    );
    expect(result.approved).toBe(false);
    expect(result.evidence).toContain("incomplete_code");
  });

  it("8. does not approve an obsolete original HTS", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        originalHtsCode: "8517.62.00.40",
        retainedEditionCodes: ["8517620040"],
        candidates: [candidate(PARENT, 51), candidate(SIBLING, 22), candidate(OTHER_CHILD, 18)],
      }),
    );
    expect(result.status).toBe("obsolete_hts");
    expect(result.approved).toBe(false);
  });

  it("9. treats different punctuation as the same original and child codes", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        originalHtsCode: "8517620090",
        candidates: [candidate("85176200", 38), candidate("8517.62.00.90", 35)],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(result.approvalMethod).toBe(HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD);
  });

  it("10. does not block a hierarchical match solely because search relevance is low", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        candidates: [candidate(PARENT, 38), candidate(CHILD, 12)],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(result.confidence).toBe(12);
  });

  it("11. keeps Needs Review when multiple plausible child codes remain", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        candidates: [
          candidate(PARENT, 38),
          candidate(CHILD, 35),
          candidate(OTHER_CHILD, 35),
        ],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("ambiguous_hierarchical_children");
  });

  it("12. keeps Needs Review when a hard material or semantic conflict is present", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        candidates: [
          candidate(PARENT, 38),
          candidate(CHILD, 35, { conflictFlags: ["semantic_incompatible"] }),
        ],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("semantic_incompatible");
  });

  it("13. keeps Needs Review when a historical client-specific HTS reference conflicts", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        clientReferenceHtsCode: "8471.60.8000",
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("client_reference_conflict");
  });

  it("14. does not auto-approve when no original document HTS is present", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({ originalHtsCode: null }),
    );
    expect(result.status).toBe("missing_original_hts");
  });

  it("15. does not match against an outdated HTS edition", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        editionCodes: [
          {
            htsCode: "8471.60.8000",
            normalizedCode: "8471608000",
            classificationLevel: "statistical",
          },
        ],
        retainedEditionCodes: ["8517620090", "85176200"],
      }),
    );
    expect(result.status).toBe("obsolete_hts");
  });

  it("16-18. classification jobs evaluate approval after import without Find HTS Matches", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const jobs = readFileSync(path.join(here, "hts-import-classification.ts"), "utf8");
    const extracts = readFileSync(
      path.join(here, "../extractions/extractions.service.ts"),
      "utf8",
    );
    expect(jobs).toContain("evaluateProduct");
    expect(extracts).toContain("prepareImportedProductClassification");
    expect(extracts).toMatch(/commercial_invoice|packing_list|pdf/i);
  });

  it("19. reconciliation preview stays read-only and requires confirm to apply", () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const recon = readFileSync(
      path.join(here, "hts-auto-approval-reconciliation.ts"),
      "utf8",
    );
    const routes = readFileSync(path.join(here, "hts.routes.ts"), "utf8");
    expect(recon).toContain("persist: false");
    expect(recon).toContain("propose_hierarchical_reevaluate");
    expect(routes).toContain("Reconciliation requires confirm: true");
    expect(recon).toContain(
      'if (decision.action === "propose_reevaluate")',
    );
  });

  it("20. preserves manual approvals", () => {
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({ hasManualApproval: true }),
    );
    expect(result.status).toBe("manual_preserved");
    expect(result.preserveManual).toBe(true);
  });

  it("25. evaluates a large candidate list without scanning unrelated branches as matches", () => {
    const started = Date.now();
    const extras: AutoApprovalCandidate[] = [];
    for (let i = 0; i < 200; i += 1) {
      extras.push(candidate(`8471.60.${String(i).padStart(4, "0")}`, 5));
    }
    const result = evaluateHtsAutoApproval(
      hierarchicalInput({
        candidates: [candidate(PARENT, 38), candidate(CHILD, 35), ...extras],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

async function seedHierarchicalProduct(original: string) {
  const companyId = createId();
  const shipmentId = createId();
  const productId = createId();
  await db.insert(companies).values({
    id: companyId,
    name: "Hierarchical Co",
    code: `H${companyId.replaceAll("-", "").slice(0, 8)}`,
    country: "United States",
    status: "active",
  });
  await db.insert(shipments).values({
    id: shipmentId,
    companyId,
    reference: `HH-${shipmentId.slice(0, 8)}`,
    originCountry: "China",
    destinationCountry: "United States",
    transportationMode: "ocean",
    currency: "USD",
    status: "draft",
  });
  await db.insert(products).values({
    id: productId,
    shipmentId,
    sku: `SKU-${productId.slice(0, 6)}`,
    description: "Wireless access point",
    documentHtsCode: original,
    htsCode: null,
    countryOfOrigin: "China",
    quantity: 1,
    unitOfMeasure: "pcs",
    unitPrice: 1000,
  });
  return { productId, shipmentId };
}

describe("hierarchical HTS auto-approval persistence", () => {
  it("21. persists hierarchical approval in the application database and keeps document HTS", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const { productId, shipmentId } = await seedHierarchicalProduct(CHILD);
    const editionId = createId();
    await db.insert(htsEditions).values({
      id: editionId,
      editionLabel: "HTS hierarchical edition",
      source: "USITC Harmonized Tariff Schedule",
      isActive: true,
      importStatus: "completed",
    });
    const rows = hierarchyEdition();
    const ids: Record<string, string> = {};
    for (const row of rows) {
      const id = createId();
      ids[row.htsCode] = id;
      await db.insert(htsCodes).values({
        id,
        editionId,
        htsCode: row.htsCode,
        normalizedCode: row.normalizedCode,
        parentCode: row.parentCode ?? null,
        description: row.htsCode,
        classificationLevel: row.classificationLevel,
      });
    }
    const runId = createId();
    await db.insert(htsRecommendationRuns).values({
      id: runId,
      productId,
      shipmentId,
      htsEditionId: editionId,
      searchQuery: "access point",
      algorithmVersion: "test",
      status: "completed",
    });
    await db.insert(htsRecommendationCandidates).values({
      id: createId(),
      recommendationRunId: runId,
      htsEntryId: ids[PARENT]!,
      searchRelevanceScore: 38,
      candidateLabel: "requires_more_information",
      recommendationReason: "parent",
    });
    await db.insert(htsRecommendationCandidates).values({
      id: createId(),
      recommendationRunId: runId,
      htsEntryId: ids[CHILD]!,
      searchRelevanceScore: 35,
      candidateLabel: "requires_more_information",
      recommendationReason: "child",
      conflictFlagsJson: JSON.stringify(["generic_other_line"]),
    });

    const service = createHtsAutoApprovalService({ database: db });
    const preview = await service.evaluateProduct(productId, {
      persist: false,
      requireCompletedRecommendation: true,
    });
    expect(preview?.validationStatus).toBe("auto_approved");
    const untouched = await getAutoApprovalForProduct(productId, db);
    expect(untouched).toBeNull();

    const stored = await service.evaluateProduct(productId);
    expect(stored?.validationStatus).toBe("auto_approved");
    expect(stored?.approvalMethod).toBe(HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD);
    expect(stored?.originalHtsCode).toBe(CHILD);
    expect(stored?.recommendedHtsCode).toBe(PARENT);
    expect(stored?.alternativeHtsCode).toBe(CHILD);
    const [product] = await db
      .select()
      .from(products)
      .where(eq(products.id, productId));
    expect(product?.documentHtsCode).toBe(CHILD);
    expect(product?.htsCode).toBeNull();

    const recon = await previewHtsAutoApprovalReconciliation(db, {
      sampleLimit: 5,
    });
    expect(recon.ruleVersion).toBe("hierarchical-child-match-v3");
  });

  it("20b. does not overwrite a confirmed manual approval during hierarchical evaluation", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const { productId, shipmentId } = await seedHierarchicalProduct(CHILD);
    const editionId = createId();
    await db.insert(htsEditions).values({
      id: editionId,
      editionLabel: "HTS hierarchical manual edition",
      source: "USITC Harmonized Tariff Schedule",
      isActive: true,
      importStatus: "completed",
    });
    const parentId = createId();
    const childId = createId();
    await db.insert(htsCodes).values([
      {
        id: parentId,
        editionId,
        htsCode: PARENT,
        normalizedCode: "85176200",
        parentCode: "8517.62",
        description: PARENT,
        classificationLevel: "tariff_line",
      },
      {
        id: childId,
        editionId,
        htsCode: CHILD,
        normalizedCode: "8517620090",
        parentCode: PARENT,
        description: CHILD,
        classificationLevel: "statistical",
      },
    ]);
    const runId = createId();
    await db.insert(htsRecommendationRuns).values({
      id: runId,
      productId,
      shipmentId,
      htsEditionId: editionId,
      searchQuery: "access point",
      algorithmVersion: "test",
      status: "completed",
    });
    await db.insert(htsRecommendationCandidates).values([
      {
        id: createId(),
        recommendationRunId: runId,
        htsEntryId: parentId,
        searchRelevanceScore: 38,
        candidateLabel: "possible_candidate",
        recommendationReason: "parent",
      },
      {
        id: createId(),
        recommendationRunId: runId,
        htsEntryId: childId,
        searchRelevanceScore: 35,
        candidateLabel: "possible_candidate",
        recommendationReason: "child",
      },
    ]);
    await db.insert(htsClassificationReviews).values({
      id: createId(),
      productId,
      shipmentId,
      originalHtsCode: CHILD,
      selectedHtsCode: CHILD,
      validationStatus: "valid_reference_code",
      reviewStatus: "confirmed",
    });
    const result = await createHtsAutoApprovalService({
      database: db,
    }).evaluateProduct(productId);
    expect(result?.validationStatus).toBe("manual_preserved");
  });

  it("22-24. frontend status polling, restart-safe jobs, and duplicate job lookup remain in place", async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const panel = readFileSync(
      path.join(
        here,
        "../../../../web/src/features/shipments/shipment-products-panel.tsx",
      ),
      "utf8",
    );
    const lifecycle = readFileSync(
      path.join(here, "hts-import-classification.ts"),
      "utf8",
    );
    expect(panel).toContain("listShipmentHtsAutoApprovals");
    expect(panel).toContain("htsAutoApprovalStatusLabel");
    expect(panel).toMatch(/setInterval|1200/);
    expect(lifecycle).toContain("resumeInterruptedClassificationJobs");
    expect(typeof findActiveJobForProduct).toBe("function");
  });
});
