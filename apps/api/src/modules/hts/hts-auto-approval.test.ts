import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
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
import { htsAutoApprovalHistory, htsAutoApprovals } from "../../database/schema/hts-auto-approval";
import {
  evaluateHtsAutoApproval,
  htsCodesMatchAtSameLevel,
  normalizeHtsForApproval,
  rankHtsCandidatesByRelevance,
  summarizeAutoApprovalBatch,
  type AutoApprovalEditionCode,
} from "./hts-auto-approval";
import { createHtsAutoApprovalService } from "./hts-auto-approval.service";
import { getAutoApprovalForProduct } from "./hts-auto-approval.store";

const editionCodes: AutoApprovalEditionCode[] = [
  {
    htsCode: "8471.60.8000",
    normalizedCode: "8471608000",
    classificationLevel: "statistical",
  },
  {
    htsCode: "8471.60.9000",
    normalizedCode: "8471609000",
    classificationLevel: "statistical",
  },
  {
    htsCode: "8471.60",
    normalizedCode: "847160",
    classificationLevel: "subheading",
  },
  {
    htsCode: "0101.21.0000",
    normalizedCode: "0101210000",
    classificationLevel: "statistical",
  },
];

function baseInput(
  overrides: Partial<Parameters<typeof evaluateHtsAutoApproval>[0]> = {},
) {
  return {
    originalHtsCode: "8471.60.8000",
    recommendationCompleted: true,
    candidates: [
      {
        htsCode: "8471.60.8000",
        searchRelevanceScore: 95,
        candidateLabel: "strong_candidate",
      },
    ],
    editionCodes,
    editionId: "edition-active",
    editionLabel: "HTS Revision 24",
    ...overrides,
  };
}

describe("HTS auto-approval rules", () => {
  it.each([95, 70, 45, 20, 48, 35])(
    "auto-approves an exact unique top match at %s%% confidence",
    (score) => {
      const result = evaluateHtsAutoApproval(
        baseInput({
          candidates: [
            {
              htsCode: "8471608000",
              searchRelevanceScore: score,
              candidateLabel: "strong_candidate",
            },
          ],
        }),
      );
      expect(result.status).toBe("auto_approved");
      expect(result.approvalMethod).toBe("automatic_top_match");
      expect(result.confidence).toBe(score);
      expect(result.explanation).toBe(
        "Original HTS code matches ClearEntry's top recommendation and passed mandatory validation checks.",
      );
    },
  );

  it("ranks the same first displayed candidate as the approval evaluator", () => {
    const ranked = rankHtsCandidatesByRelevance([
      { htsCode: "8471.60.9000", searchRelevanceScore: 28 },
      { htsCode: "6305.39.00.00", searchRelevanceScore: 35 },
      { htsCode: "4202.92.4500", searchRelevanceScore: 28 },
      { htsCode: "6305.39.0000", searchRelevanceScore: 35 },
    ]);
    // Same score → stable digit order; both 6305 forms normalize alike and stay top.
    expect(ranked[0]!.htsCode).toBe("6305.39.00.00");
    expect(normalizeHtsForApproval(ranked[0]!.htsCode)).toBe(
      normalizeHtsForApproval(ranked[1]!.htsCode),
    );
    const decision = evaluateHtsAutoApproval(
      baseInput({
        originalHtsCode: "6305.39.0000",
        candidates: ranked.map((row) => ({
          ...row,
          candidateLabel:
            normalizeHtsForApproval(row.htsCode) === "6305390000"
              ? "requires_more_information"
              : "possible_candidate",
        })),
        editionCodes: [
          ...editionCodes,
          {
            htsCode: "6305.39.00.00",
            normalizedCode: "6305390000",
            classificationLevel: "statistical",
          },
        ],
      }),
    );
    expect(decision.recommendedHtsCode).toBe("6305.39.00.00");
    expect(decision.status).toBe("auto_approved");
  });

  it("treats punctuation and spaces as the same code", () => {
    expect(htsCodesMatchAtSameLevel("8471.60.8000", "8471608000")).toBe(true);
    expect(htsCodesMatchAtSameLevel("8471.60.8000", "8471.60.8000")).toBe(true);
    expect(normalizeHtsForApproval("8471.60.8000")).toBe("8471608000");
    expect(normalizeHtsForApproval("0101.21.0000")).toBe("0101210000");
    const result = evaluateHtsAutoApproval(
      baseInput({
        originalHtsCode: "8471.60.8000",
        candidates: [
          {
            htsCode: "8471 60 8000",
            searchRelevanceScore: 48,
            candidateLabel: "strong_candidate",
          },
        ],
      }),
    );
    expect(result.status).toBe("auto_approved");
  });

  it("does not treat a shorter code as equal to the full statistical code", () => {
    expect(htsCodesMatchAtSameLevel("8471.60", "8471.60.8000")).toBe(false);
    const result = evaluateHtsAutoApproval(
      baseInput({ originalHtsCode: "8471.60" }),
    );
    expect(result.status).toBe("invalid_hts");
    expect(result.approved).toBe(false);
  });

  it("keeps different full codes in Needs Review without approving", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ originalHtsCode: "8471.60.9000" }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.approved).toBe(false);
    expect(result.originalHtsCode).toBe("8471.60.9000");
    expect(result.recommendedHtsCode).toBe("8471.60.8000");
  });

  it("does not auto-approve when the original HTS is missing", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ originalHtsCode: null }),
    );
    expect(result.status).toBe("missing_original_hts");
    expect(result.approved).toBe(false);
  });

  it("does not auto-approve an invalid code", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ originalHtsCode: "8471.60.1111" }),
    );
    expect(result.status).toBe("obsolete_hts");
    expect(result.approved).toBe(false);
    expect(result.evidence).toContain("HTS_CODE_OBSOLETE");
  });

  it("marks codes with no related active branch as Invalid HTS", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ originalHtsCode: "9999.99.9999" }),
    );
    expect(result.status).toBe("invalid_hts");
    expect(result.approved).toBe(false);
    expect(result.evidence).toContain("HTS_CODE_NOT_FOUND");
  });

  it("does not auto-approve an obsolete code", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({
        originalHtsCode: "8471.60.7000",
        retainedEditionCodes: ["8471607000"],
        candidates: [
          {
            htsCode: "8471.60.7000",
            searchRelevanceScore: 90,
            candidateLabel: "strong_candidate",
          },
        ],
      }),
    );
    expect(result.status).toBe("obsolete_hts");
    expect(result.evidence).toContain("obsolete_code");
    expect(result.evidence).toContain("HTS_CODE_OBSOLETE");
  });

  it("classifies Network Camera 8525.80.3050 as Obsolete HTS", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({
        originalHtsCode: "8525.80.3050",
        editionCodes: [
          {
            normalizedCode: "8525",
            htsCode: "8525",
            classificationLevel: "heading",
          },
          {
            normalizedCode: "852589",
            htsCode: "8525.89",
            classificationLevel: "subheading",
          },
          {
            normalizedCode: "8525893000",
            htsCode: "8525.89.3000",
            classificationLevel: "statistical",
          },
        ],
        candidates: [
          {
            htsCode: "8525",
            searchRelevanceScore: 33,
            candidateLabel: "weak_unrelated",
          },
        ],
      }),
    );
    expect(result.status).toBe("obsolete_hts");
    expect(result.approved).toBe(false);
    expect(result.originalHtsCode).toBe("8525.80.3050");
    expect(result.evidence).toContain("HTS_CODE_OBSOLETE");
    expect(result.explanation).toContain("active edition");
  });

  it("does not auto-approve an incomplete code", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ originalHtsCode: "8471.60" }),
    );
    expect(result.evidence).toContain("incomplete_code");
    expect(result.approved).toBe(false);
  });

  it("does not auto-approve when recommendations are missing", () => {
    const result = evaluateHtsAutoApproval(baseInput({ candidates: [] }));
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("missing_recommendations");
  });

  it("does not auto-approve a failed search", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ recommendationFailed: true, recommendationCompleted: false }),
    );
    expect(result.status).toBe("hts_check_failed");
    expect(result.approved).toBe(false);
    expect(result.evidence).toContain("RECOMMENDATION_FAILED");
  });

  it("does not auto-approve an ambiguous top rank", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({
        candidates: [
          {
            htsCode: "8471.60.8000",
            searchRelevanceScore: 80,
            candidateLabel: "strong_candidate",
          },
          {
            htsCode: "8471.60.9000",
            searchRelevanceScore: 80,
            candidateLabel: "strong_candidate",
          },
        ],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("ambiguous_top_rank");
  });

  it("auto-approves an exact unique top match even with soft Requires More Information", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({
        criticalMissingAttributes: ["intended use"],
        candidates: [
          {
            htsCode: "8471.60.8000",
            searchRelevanceScore: 48,
            candidateLabel: "requires_more_information",
            missingAttributes: ["intended use"],
          },
        ],
      }),
    );
    expect(result.status).toBe("auto_approved");
    expect(result.approved).toBe(true);
    expect(result.evidence).toContain(
      "soft_label_requires_more_information_ignored_for_exact_match",
    );
  });

  it("auto-approves Nylon Case DOC 6305.39.0000 when top is 6305.39.00.00 at 35 relevance", () => {
    const nylonEdition: AutoApprovalEditionCode[] = [
      {
        htsCode: "6305.39.00.00",
        normalizedCode: "6305390000",
        classificationLevel: "statistical",
      },
      {
        htsCode: "6305.39.00",
        normalizedCode: "63053900",
        classificationLevel: "tariff_line",
      },
    ];
    expect(normalizeHtsForApproval("6305.39.0000")).toBe("6305390000");
    expect(normalizeHtsForApproval("6305.39.00.00")).toBe("6305390000");
    expect(htsCodesMatchAtSameLevel("6305.39.0000", "6305.39.00.00")).toBe(
      true,
    );

    const result = evaluateHtsAutoApproval({
      originalHtsCode: "6305.39.0000",
      recommendationCompleted: true,
      candidates: [
        {
          htsCode: "6305.39.00.00",
          searchRelevanceScore: 35,
          candidateLabel: "requires_more_information",
          missingAttributes: ["material", "intendedUse"],
          // Live beta evidence for residual "Other (669)" lines.
          conflictFlags: ["generic_other_line"],
        },
        {
          htsCode: "4202.92.4500",
          searchRelevanceScore: 28,
          candidateLabel: "possible_candidate",
        },
      ],
      editionCodes: nylonEdition,
      classificationConflicts: ["generic_other_line"],
      editionId: "edition-active",
      editionLabel: "HTS Revision Nylon Case",
    });

    expect(result.status).toBe("auto_approved");
    expect(result.approved).toBe(true);
    expect(result.approvalMethod).toBe("automatic_top_match");
    expect(result.confidence).toBe(35);
    expect(result.recommendedHtsCode).toBe("6305.39.00.00");
    expect(result.evidence).toContain("mandatory_checks_passed");
    expect(result.evidence).toContain(
      "soft_conflict_ignored:generic_other_line",
    );
    expect(result.evidence).toContain("soft_hint:material");
    expect(result.evidence).toContain("soft_hint:intendedUse");
  });

  it("still blocks hard semantic conflicts even on an exact unique top match", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({
        candidates: [
          {
            htsCode: "8471.60.8000",
            searchRelevanceScore: 35,
            candidateLabel: "requires_more_information",
            conflictFlags: ["semantic_incompatible"],
          },
        ],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.evidence).toContain("semantic_incompatible");
  });

  it("still requires review for soft hints when the top code differs", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({
        criticalMissingAttributes: ["intended use"],
        candidates: [
          {
            htsCode: "8471.60.9000",
            searchRelevanceScore: 48,
            candidateLabel: "requires_more_information",
            missingAttributes: ["intended use"],
          },
        ],
      }),
    );
    expect(result.status).toBe("needs_review");
    expect(result.approved).toBe(false);
    expect(result.evidence).toContain("intended use");
  });

  it("does not let a matching code bypass mandatory validation errors", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ hardValidationErrors: ["invalid_not_found"] }),
    );
    expect(result.status).toBe("validation_error");
    expect(result.approved).toBe(false);
  });

  it("preserves an existing manual approval", () => {
    const result = evaluateHtsAutoApproval(
      baseInput({ hasManualApproval: true }),
    );
    expect(result.status).toBe("manual_preserved");
    expect(result.preserveManual).toBe(true);
  });

  it("counts each batch status once", () => {
    const summary = summarizeAutoApprovalBatch([
      "auto_approved",
      "needs_review",
      "missing_original_hts",
      "validation_error",
      "manual_preserved",
    ]);
    expect(summary).toEqual({
      autoApproved: 1,
      needsReview: 2,
      missingOriginalHts: 1,
      validationErrors: 1,
    });
  });
});

async function seedProduct(htsCode: string | null) {
  const companyId = createId();
  const shipmentId = createId();
  const productId = createId();
  await db.insert(companies).values({
    id: companyId,
    name: "Auto Approval Co",
    code: `A${companyId.replaceAll("-", "").slice(0, 8)}`,
    country: "United States",
    status: "active",
  });
  await db.insert(shipments).values({
    id: shipmentId,
    companyId,
    reference: `AA-${shipmentId.slice(0, 8)}`,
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
    description: "Keyboard for automatic data processing machines",
    htsCode,
    countryOfOrigin: "China",
    quantity: 1,
    unitOfMeasure: "pcs",
    unitPrice: 1000,
  });
  return { companyId, shipmentId, productId };
}

async function seedEdition(label: string, active: boolean, codes: string[]) {
  const editionId = createId();
  await db.insert(htsEditions).values({
    id: editionId,
    editionLabel: label,
    source: "USITC Harmonized Tariff Schedule",
    isActive: active,
    importStatus: "completed",
  });
  const ids: Record<string, string> = {};
  for (const code of codes) {
    const id = createId();
    ids[code] = id;
    await db.insert(htsCodes).values({
      id,
      editionId,
      htsCode: code,
      normalizedCode: code.replace(/\D/g, ""),
      description: code,
      classificationLevel:
        code.replace(/\D/g, "").length < 10 ? "subheading" : "statistical",
    });
  }
  return { editionId, ids };
}

async function seedRun(
  productId: string,
  shipmentId: string,
  editionId: string,
  candidates: Array<{ entryId: string; score: number }>,
  status = "completed",
) {
  const runId = createId();
  await db.insert(htsRecommendationRuns).values({
    id: runId,
    productId,
    shipmentId,
    htsEditionId: editionId,
    searchQuery: "keyboard",
    algorithmVersion: "test",
    status,
  });
  for (const candidate of candidates) {
    await db.insert(htsRecommendationCandidates).values({
      id: createId(),
      recommendationRunId: runId,
      htsEntryId: candidate.entryId,
      searchRelevanceScore: candidate.score,
      candidateLabel: "strong_candidate",
      recommendationReason: "test",
    });
  }
  return runId;
}

describe("HTS auto-approval persistence", () => {
  it("persists an automatic approval and stays idempotent on retry", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const { productId, shipmentId } = await seedProduct("8471.60.8000");
    const edition = await seedEdition("HTS Revision 24", true, [
      "8471.60.8000",
      "8471.60.9000",
    ]);
    await seedRun(productId, shipmentId, edition.editionId, [
      { entryId: edition.ids["8471.60.8000"]!, score: 45 },
    ]);
    const service = createHtsAutoApprovalService({ database: db });
    const first = await service.evaluateProduct(productId);
    const second = await service.evaluateProduct(productId);
    expect(first?.validationStatus).toBe("auto_approved");
    expect(first?.confidence).toBe(45);
    expect(first?.approvalMethod).toBe("automatic_top_match");
    expect(second?.id).toBe(first?.id);
    expect(second?.approvedAt).toBe(first?.approvedAt);
    const stored = await getAutoApprovalForProduct(productId, db);
    expect(stored?.validationStatus).toBe("auto_approved");
    expect(stored?.originalHtsCode).toBe("8471.60.8000");
    const history = await db
      .select()
      .from(htsAutoApprovalHistory)
      .where(eq(htsAutoApprovalHistory.productId, productId));
    expect(history).toHaveLength(1);
    const [product] = await db
      .select()
      .from(products)
      .where(eq(products.id, productId));
    expect(product?.htsCode).toBe("8471.60.8000");
  });

  it("does not overwrite an existing manual approval", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const { productId, shipmentId } = await seedProduct("8471.60.8000");
    const edition = await seedEdition("HTS Revision 24 manual", true, [
      "8471.60.8000",
    ]);
    await seedRun(productId, shipmentId, edition.editionId, [
      { entryId: edition.ids["8471.60.8000"]!, score: 70 },
    ]);
    await db.insert(htsClassificationReviews).values({
      id: createId(),
      productId,
      shipmentId,
      originalHtsCode: "8471.60.8000",
      selectedHtsCode: "8471.60.8000",
      validationStatus: "valid_reference_code",
      reviewStatus: "confirmed",
    });
    const service = createHtsAutoApprovalService({ database: db });
    const result = await service.evaluateProduct(productId);
    expect(result?.validationStatus).toBe("manual_preserved");
    const [product] = await db
      .select()
      .from(products)
      .where(eq(products.id, productId));
    expect(product?.htsCode).toBe("8471.60.8000");
  });

  it("moves a previous auto-approval to Needs Review after the original HTS changes", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const { productId, shipmentId } = await seedProduct("8471.60.8000");
    const edition = await seedEdition("HTS Revision 24 change", true, [
      "8471.60.8000",
      "8471.60.9000",
    ]);
    await seedRun(productId, shipmentId, edition.editionId, [
      { entryId: edition.ids["8471.60.8000"]!, score: 20 },
    ]);
    const service = createHtsAutoApprovalService({ database: db });
    const approved = await service.evaluateProduct(productId);
    expect(approved?.validationStatus).toBe("auto_approved");
    await db
      .update(products)
      .set({ htsCode: "8471.60.9000" })
      .where(eq(products.id, productId));
    const rechecked = await service.recheckAfterProductChange(productId);
    expect(rechecked?.validationStatus).not.toBe("auto_approved");
    const history = await db
      .select()
      .from(htsAutoApprovalHistory)
      .where(eq(htsAutoApprovalHistory.productId, productId));
    expect(history.some((row) => row.eventType === "revalidation_revoked")).toBe(
      true,
    );
    expect(
      history.some((row) => row.previousStatus === "auto_approved"),
    ).toBe(true);
  });

  it("rechecks auto-approved products after an edition change", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const { productId, shipmentId } = await seedProduct("8471.60.8000");
    const edition = await seedEdition("HTS Revision 24 edition", true, [
      "8471.60.8000",
    ]);
    await seedRun(productId, shipmentId, edition.editionId, [
      { entryId: edition.ids["8471.60.8000"]!, score: 95 },
    ]);
    const service = createHtsAutoApprovalService({ database: db });
    const approved = await service.evaluateProduct(productId);
    expect(approved?.validationStatus).toBe("auto_approved");
    await db
      .update(htsEditions)
      .set({ isActive: false })
      .where(eq(htsEditions.id, edition.editionId));
    await seedEdition("HTS Revision 25", true, ["8471.60.9000"]);
    await service.recheckAfterEditionChange();
    const stored = await getAutoApprovalForProduct(productId, db);
    expect(stored?.validationStatus).toBe("obsolete_hts");
    expect(stored?.evidence).toContain("HTS_CODE_OBSOLETE");
    const history = await db
      .select()
      .from(htsAutoApprovalHistory)
      .where(eq(htsAutoApprovalHistory.productId, productId));
    expect(history.some((row) => row.eventType === "revalidation_revoked")).toBe(
      true,
    );
  });

  it("evaluates a batch without letting one product stop the rest", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const first = await seedProduct("8471.60.8000");
    const second = await seedProduct(null);
    const third = await seedProduct("8471.60.9000");
    const edition = await seedEdition("HTS Revision 24 batch", true, [
      "8471.60.8000",
      "8471.60.9000",
    ]);
    await seedRun(first.productId, first.shipmentId, edition.editionId, [
      { entryId: edition.ids["8471.60.8000"]!, score: 48 },
    ]);
    await seedRun(second.productId, second.shipmentId, edition.editionId, [
      { entryId: edition.ids["8471.60.8000"]!, score: 60 },
    ]);
    await seedRun(third.productId, third.shipmentId, edition.editionId, [
      { entryId: edition.ids["8471.60.8000"]!, score: 55 },
    ]);
    const service = createHtsAutoApprovalService({ database: db });
    const statuses = [];
    for (const productId of [
      first.productId,
      "missing-product",
      second.productId,
      third.productId,
    ]) {
      try {
        const result = await service.evaluateProduct(productId);
        if (result) statuses.push(result.validationStatus);
      } catch {
        statuses.push("validation_error" as const);
      }
    }
    expect(statuses).toContain("auto_approved");
    expect(statuses).toContain("missing_original_hts");
    expect(statuses).toContain("needs_review");
    const rows = await db.select().from(htsAutoApprovals);
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });

  it("uses preserved document HTS and approves only when existing checks pass", async () => {
    await db.update(htsEditions).set({ isActive: false });
    const matching = await seedProduct(null);
    await db
      .update(products)
      .set({
        documentHtsCode: "8517.18.0020",
        sourceTariffCode: "8517.18.0020",
        htsCode: null,
      })
      .where(eq(products.id, matching.productId));
    const edition = await seedEdition("HTS Revision 24 document", true, [
      "8517.18.0020",
      "8473.30.2000",
    ]);
    const service = createHtsAutoApprovalService({ database: db });
    const beforeRecommendation =
      await service.evaluateIfCompletedRecommendationExists(matching.productId);
    expect(beforeRecommendation).toBeNull();
    const [untouched] = await db
      .select()
      .from(products)
      .where(eq(products.id, matching.productId));
    expect(untouched?.htsCode).toBeNull();
    expect(untouched?.documentHtsCode).toBe("8517.18.0020");

    await seedRun(matching.productId, matching.shipmentId, edition.editionId, [
      { entryId: edition.ids["8517.18.0020"]!, score: 48 },
    ]);
    const approved = await service.evaluateProduct(matching.productId);
    expect(approved?.validationStatus).toBe("auto_approved");
    expect(approved?.originalHtsCode).toBe("8517.18.0020");
    expect(approved?.recommendedHtsCode).toBe("8517.18.0020");
    const [afterMatch] = await db
      .select()
      .from(products)
      .where(eq(products.id, matching.productId));
    expect(afterMatch?.htsCode).toBeNull();
    expect(afterMatch?.documentHtsCode).toBe("8517.18.0020");
    expect(afterMatch?.sourceTariffCode).toBe("8517.18.0020");

    const differing = await seedProduct(null);
    await db
      .update(products)
      .set({
        documentHtsCode: "8473.30.2000",
        sourceTariffCode: "8473.30.2000",
        htsCode: null,
      })
      .where(eq(products.id, differing.productId));
    await seedRun(differing.productId, differing.shipmentId, edition.editionId, [
      { entryId: edition.ids["8517.18.0020"]!, score: 80 },
    ]);
    const review = await service.evaluateProduct(differing.productId);
    expect(review?.validationStatus).toBe("needs_review");
    expect(review?.originalHtsCode).toBe("8473.30.2000");
    const [afterReview] = await db
      .select()
      .from(products)
      .where(eq(products.id, differing.productId));
    expect(afterReview?.htsCode).toBeNull();
    expect(afterReview?.documentHtsCode).toBe("8473.30.2000");
    expect(afterReview?.sourceTariffCode).toBe("8473.30.2000");
  });
});
