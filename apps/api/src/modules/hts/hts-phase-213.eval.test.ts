import { describe, expect, it } from "vitest";
import { understandProduct } from "./product-understanding";
import { generateClarificationQuestions } from "./clarification-questions.service";
import { createHybridSemanticSearchService } from "./hybrid-semantic-search.service";
import { buildHtsIndexRow, rankHtsCandidates } from "./hts-matching";

/**
 * Local evaluation harness for Phase 2.13.
 * Does NOT invent legally correct HTS labels — only checks retrieval/clarification behavior.
 */
const EVAL_DESCRIPTIONS = [
  "Tablet Cover",
  "Monitor Arm Desk",
  "Laptop Stand",
  "Phone Case",
  "Stainless Steel Vacuum Bottle",
  "Electric Motor",
  "Automotive Bracket",
  "Industrial Pump",
  "Cotton T-Shirt",
  "Kitchen Knife",
  "Medical Gloves",
  "Plastic Storage Container",
  "Charging Cable",
  "Cosmetics Packaging",
  "Furniture Hardware",
] as const;

describe("Phase 2.13 evaluation harness (non-fabricated labels)", () => {
  it("produces product understanding for all research descriptions", () => {
    for (const description of EVAL_DESCRIPTIONS) {
      const understanding = understandProduct({ description });
      expect(understanding.mainProductType.length).toBeGreaterThan(0);
      expect(understanding.primaryFunction.length).toBeGreaterThan(0);
      // Never treat accessory descriptions as empty identity
      expect(understanding.mainProductType.toLowerCase()).not.toBe("");
    }
  });

  it("generates clarification questions only when attributes are missing", () => {
    const understanding = understandProduct({ description: "Tablet Cover" });
    const withoutAttrs = generateClarificationQuestions({
      productId: "eval-1",
      understanding,
      attributes: {},
      candidates: [
        {
          row: buildHtsIndexRow({
            id: "1",
            htsCode: "3926.90.99",
            normalizedCode: "39269099",
            parentCode: null,
            description: "Other articles of plastics",
            classificationLevel: "tariff_line",
            generalRate: null,
            specialRate: null,
          }),
          searchRelevanceScore: 40,
          candidateLabel: "requires_more_information",
          matchingAttributes: [],
          missingAttributes: ["material"],
          conflictFlags: [],
          recommendationReason: "eval",
          hierarchicalDescription: "Other articles of plastics",
        },
        {
          row: buildHtsIndexRow({
            id: "2",
            htsCode: "4202.92.00",
            normalizedCode: "42029200",
            parentCode: null,
            description: "Trunks, suitcases, vanity cases",
            classificationLevel: "tariff_line",
            generalRate: null,
            specialRate: null,
          }),
          searchRelevanceScore: 35,
          candidateLabel: "possible_candidate",
          matchingAttributes: [],
          missingAttributes: ["material"],
          conflictFlags: [],
          recommendationReason: "eval",
          hierarchicalDescription: "Trunks, suitcases, vanity cases",
        },
      ],
    });
    expect(withoutAttrs.length).toBeGreaterThan(0);

    const withAttrs = generateClarificationQuestions({
      productId: "eval-1",
      understanding: understandProduct({
        description: "Silicone Tablet Cover",
        attributes: {
          material: "silicone",
          intendedUse: "fitted protective cover",
        },
      }),
      attributes: {
        material: "silicone",
        intendedUse: "fitted protective cover",
        notes: "Construction: flexible",
      },
      candidates: withoutAttrs.length
        ? [
            {
              row: buildHtsIndexRow({
                id: "1",
                htsCode: "3926.90.99",
                normalizedCode: "39269099",
                parentCode: null,
                description: "Other articles of plastics",
                classificationLevel: "tariff_line",
                generalRate: null,
                specialRate: null,
              }),
              searchRelevanceScore: 40,
              candidateLabel: "possible_candidate",
              matchingAttributes: ["material"],
              missingAttributes: [],
              conflictFlags: [],
              recommendationReason: "eval",
              hierarchicalDescription: "Other articles of plastics",
            },
          ]
        : [],
    });
    expect(
      withAttrs.every(
        (q) =>
          q.attributeKey !== "material" && q.attributeKey !== "intendedUse",
      ),
    ).toBe(true);
  });

  it("measures synonym expansion coverage on representative queries", () => {
    const service = createHybridSemanticSearchService();
    const samples = [
      "plastic phone case",
      "steel automotive bracket",
      "cotton garment",
      "electric motor",
    ];
    let expandedCount = 0;
    for (const query of samples) {
      const expansion = service.expandQuery(query);
      if (expansion.expansionsUsed.length > 0) expandedCount += 1;
    }
    expect(expandedCount).toBeGreaterThanOrEqual(3);
  });

  it("keeps accessory identity separate from target device in ranking fixture", () => {
    const rows = [
      buildHtsIndexRow({
        id: "phone",
        htsCode: "8517.13.00",
        normalizedCode: "85171300",
        parentCode: "8517.13",
        description: "Smartphones",
        classificationLevel: "tariff_line",
        generalRate: "Free",
        specialRate: null,
      }),
      buildHtsIndexRow({
        id: "case",
        htsCode: "3926.90.99",
        normalizedCode: "39269099",
        parentCode: "3926.90",
        description: "Other articles of plastics; protective cases",
        classificationLevel: "tariff_line",
        generalRate: "5.3%",
        specialRate: null,
      }),
    ];
    const byNormalized = new Map(rows.map((r) => [r.normalizedCode, r]));
    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Phone Case plastic protective",
      attributes: { material: "plastic", productType: "phone case" },
      limit: 5,
    });
    const topCodes = ranked.recommended.map((c) => c.row.normalizedCode);
    // Should not strongly prefer the smartphone heading solely from "phone"
    if (topCodes[0]) {
      expect(topCodes[0].startsWith("8517")).toBe(false);
    }
  });
});
