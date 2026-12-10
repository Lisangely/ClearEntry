import { describe, expect, it } from "vitest";
import {
  generateClarificationQuestions,
  mapAnswerToAttributePatch,
} from "./clarification-questions.service";
import { compareToVerifiedRecord } from "./verified-classifications.service";
import { createHybridSemanticSearchService } from "./hybrid-semantic-search.service";
import { understandProduct } from "./product-understanding";
import { buildHtsIndexRow, rankHtsCandidates } from "./hts-matching";
import type { ProductClassificationAttributes } from "@clearentry/shared";

function candidate(
  code: string,
  description: string,
  score = 50,
) {
  const row = buildHtsIndexRow({
    id: `id-${code}`,
    htsCode: code,
    normalizedCode: code.replace(/\./g, ""),
    parentCode: null,
    description,
    classificationLevel: "tariff_line",
    generalRate: "Free",
    specialRate: null,
  });
  return {
    row,
    searchRelevanceScore: score,
    candidateLabel: "possible_candidate" as const,
    matchingAttributes: [] as string[],
    missingAttributes: [] as string[],
    conflictFlags: [] as string[],
    recommendationReason: "test",
    hierarchicalDescription: description,
  };
}

describe("Phase 2.13 Stage 1 — clarification questions", () => {
  it("detects missing material for tablet cover candidates", () => {
    const understanding = understandProduct({
      description: "Tablet Cover",
      attributes: {},
    });
    const attrs: ProductClassificationAttributes = {};
    const candidates = [
      candidate("3926.90.99", "Other articles of plastics"),
      candidate("4202.92.00", "Trunks, cases, bags"),
    ];
    const questions = generateClarificationQuestions({
      productId: "p1",
      understanding,
      attributes: attrs,
      candidates,
    });
    expect(questions.some((q) => q.attributeKey === "material")).toBe(true);
    expect(
      questions.some((q) => /fitted protective cover|carrying/i.test(q.question)),
    ).toBe(true);
  });

  it("suppresses material question when material already known", () => {
    const understanding = understandProduct({
      description: "Silicone Tablet Cover",
      attributes: { material: "silicone" },
    });
    const questions = generateClarificationQuestions({
      productId: "p1",
      understanding,
      attributes: { material: "silicone" },
      candidates: [candidate("3926.90.99", "Other articles of plastics")],
    });
    expect(questions.every((q) => q.attributeKey !== "material")).toBe(true);
  });

  it("maps answers onto attribute patches", () => {
    expect(mapAnswerToAttributePatch("material", "plastic")).toEqual({
      material: "plastic",
    });
    expect(mapAnswerToAttributePatch("isCompleteUnit", "complete unit")).toEqual(
      { isCompleteUnit: true },
    );
    expect(
      mapAnswerToAttributePatch("isCompleteUnit", "part / replacement component"),
    ).toEqual({ isCompleteUnit: false });
  });

  it("asks complete-vs-part for monitor arm desk", () => {
    const understanding = understandProduct({
      description: "Monitor Arm Desk",
      attributes: {},
    });
    const questions = generateClarificationQuestions({
      productId: "p2",
      understanding,
      attributes: {},
      candidates: [
        candidate("8302.50.00", "Hat-racks, hat-pegs, brackets and similar fixtures"),
      ],
    });
    expect(
      questions.some(
        (q) =>
          q.attributeKey === "isCompleteUnit" ||
          /desk|wall|vehicle/i.test(q.question),
      ),
    ).toBe(true);
  });
});

describe("Phase 2.13 Stage 2 — verified classification library", () => {
  const baseRecord = {
    id: "vc1",
    companyId: "co1",
    productId: null,
    originalDescription: "Silicone Tablet Protective Cover",
    normalizedDescription: "silicone tablet protective cover",
    productFingerprint: "fp",
    manufacturer: "Acme",
    manufacturerPartNumber: "TC-100",
    sku: "SKU-1",
    material: "silicone",
    primaryFunction: "protective cover",
    intendedUse: "fitted protective cover",
    technicalCharacteristics: null,
    confirmedHtsCode: "3926.90.9985",
    htsEditionId: "ed1",
    classificationExplanation: "Human confirmed",
    supportingEvidenceJson: "[]",
    cbpRulingReferencesJson: "[]",
    reviewerIdentifier: "reviewer-local",
    verificationStatus: "current_edition_reviewed" as const,
    verifiedAt: new Date().toISOString(),
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  it("exact MPN + manufacturer is a strong verified match", () => {
    const result = compareToVerifiedRecord({
      description: "Tablet cover silicone",
      manufacturer: "Acme",
      manufacturerPartNumber: "TC-100",
      sku: "SKU-1",
      material: "silicone",
      primaryFunction: "protective cover",
      companyId: "co1",
      record: baseRecord,
    });
    expect(result.label).toBe("exact_verified_product_match");
  });

  it("same SKU across different companies is not automatic equivalence", () => {
    const result = compareToVerifiedRecord({
      description: "Silicone Tablet Protective Cover",
      manufacturer: "OtherCo",
      manufacturerPartNumber: null,
      sku: "SKU-1",
      material: "silicone",
      companyId: "co-other",
      record: baseRecord,
    });
    expect(result.differences.some((d) => /SKU/i.test(d))).toBe(true);
    expect(result.label).not.toBe("exact_verified_product_match");
  });

  it("different materials under similar names require review", () => {
    const result = compareToVerifiedRecord({
      description: "Leather Tablet Protective Cover",
      manufacturer: "Acme",
      material: "leather",
      primaryFunction: "protective cover",
      companyId: "co1",
      record: baseRecord,
    });
    expect(result.differences.some((d) => /Material differs/i.test(d))).toBe(
      true,
    );
    expect(result.label).not.toBe("exact_verified_product_match");
  });
});

describe("Phase 2.13 Stage 3 — hybrid semantic expansion", () => {
  it("expands controlled synonyms locally", () => {
    const service = createHybridSemanticSearchService();
    const expansion = service.expandQuery("plastic tablet cover");
    expect(expansion.originalTokens).toEqual(
      expect.arrayContaining(["plastic", "tablet", "cover"]),
    );
    // Plastic→polymeric remains; cover→lid/top/cap and tablet→pad/slate are
    // blocked for protective cover/case queries (CCP-71 FTS noise fix).
    expect(expansion.expandedTokens).toEqual(
      expect.arrayContaining(["polymeric"]),
    );
    expect(expansion.expandedTokens).not.toEqual(
      expect.arrayContaining(["lid", "pad", "slate"]),
    );
    expect(expansion.method).toBe("local_synonym_map_v1");
  });

  it("falls back when FTS unavailable (empty edition search)", async () => {
    // Uses default DB; empty/unavailable FTS should not throw — returns LIKE/empty.
    const service = createHybridSemanticSearchService();
    const result = await service.search({
      query: "unlikely-zzz-query-token",
      editionId: "missing-edition",
      limit: 5,
    });
    expect(Array.isArray(result.data)).toBe(true);
    expect(result.meta.method).toMatch(/fts5|pg_tsvector/);
  });
});

describe("Phase 2.13 Stage 4 — ranking still filters irrelevant covers", () => {
  it("does not recommend industrial vessel covers for tablet cover", () => {
    const rows = [
      buildHtsIndexRow({
        id: "a",
        htsCode: "3926.90.99",
        normalizedCode: "39269099",
        parentCode: "3926.90",
        description: "Other articles of plastics",
        classificationLevel: "tariff_line",
        generalRate: "5.3%",
        specialRate: null,
      }),
      buildHtsIndexRow({
        id: "b",
        htsCode: "7309.00.00",
        normalizedCode: "73090000",
        parentCode: "7309",
        description: "Reservoirs, tanks, vats and similar containers of iron or steel",
        classificationLevel: "heading",
        generalRate: "Free",
        specialRate: null,
      }),
    ];
    const byNormalized = new Map(rows.map((r) => [r.normalizedCode, r]));
    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Tablet Cover silicone fitted",
      attributes: { material: "silicone" },
      limit: 10,
    });
    expect(
      ranked.recommended.every(
        (c) => !c.row.normalizedCode.startsWith("7309"),
      ),
    ).toBe(true);
  });
});
