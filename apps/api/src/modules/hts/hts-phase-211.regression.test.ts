/**
 * Phase 2.11 regression suite.
 *
 * Uses a slice of the official imported USITC edition (hts-regression-slice.json).
 * These cases encode observed failures and Phase 2.11 acceptance rules.
 *
 * Root causes: ./hts-matching-root-causes.ts
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HTS_MATCHING_ROOT_CAUSES } from "./hts-matching-root-causes";
import {
  buildHtsIndexRow,
  rankHtsCandidates,
  type HtsIndexRow,
} from "./hts-matching";
import {
  understandProduct,
  type ProductUnderstanding,
} from "./product-understanding";

type FixtureRow = {
  id: string;
  htsCode: string;
  normalizedCode: string;
  parentCode: string | null;
  description: string;
  classificationLevel: string;
  generalRate: string | null;
  specialRate: string | null;
};

function loadRegressionIndex(): {
  rows: HtsIndexRow[];
  byNormalized: Map<string, HtsIndexRow>;
  editionLabel: string;
} {
  const fixturePath = path.join(
    __dirname,
    "fixtures",
    "hts-regression-slice.json",
  );
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
    editionLabel: string;
    rows: FixtureRow[];
  };
  const rows = fixture.rows.map((row) =>
    buildHtsIndexRow({
      id: row.id,
      htsCode: row.htsCode,
      normalizedCode: row.normalizedCode,
      parentCode: row.parentCode,
      description: row.description,
      classificationLevel: row.classificationLevel,
      generalRate: row.generalRate,
      specialRate: row.specialRate,
    }),
  );
  return {
    rows,
    byNormalized: new Map(rows.map((row) => [row.normalizedCode, row])),
    editionLabel: fixture.editionLabel,
  };
}

const IRRELEVANT_TABLET_COVER_CODES = [
  "3926.90.16.00", // Pacifiers
  "3926.90.10.00", // Buckets and pails
  "3926.90.45", // Gaskets
  "3926.20.20.00", // Baseball gloves
  "3926.40.00", // Statuettes
  "4802.57.10", // Writing and cover paper (if present)
  "3922.20.00.00", // Lavatory seats and covers (if present)
];

describe("Phase 2.11 HTS matching regression", () => {
  it("documents audited root causes", () => {
    expect(HTS_MATCHING_ROOT_CAUSES.length).toBeGreaterThanOrEqual(6);
    expect(HTS_MATCHING_ROOT_CAUSES.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        "RC1_GENERIC_TOKEN_DOMINANCE",
        "RC2_NO_PRODUCT_IDENTITY_LAYER",
        "RC3_FLAT_LEAF_COMPARISON",
        "RC4_CHAPTER_FAMILY_OVERBOOST",
      ]),
    );
  });

  it("interprets Tablet Cover as a protective article, not a tablet computer", () => {
    const understanding = understandProduct({
      description: "TABLET COVER",
      attributes: {},
    });
    expect(understanding.mainProductType.toLowerCase()).toMatch(
      /cover|case|protective/,
    );
    expect(understanding.targetObject?.toLowerCase()).toMatch(/tablet/);
    expect(understanding.primaryFunction.toLowerCase()).toMatch(
      /protect|enclos|carry|cover/,
    );
    expect(understanding.categories).toEqual(
      expect.arrayContaining(["protective_cases_and_covers"]),
    );
    expect(understanding.categories).not.toContain("electronic_devices");
    expect(understanding.missingCriticalInformation.length).toBeGreaterThan(0);
  });

  it("does not treat Monitor Arm Desk as a computer monitor", () => {
    const understanding = understandProduct({
      description: "Monitor Arm Desk",
      attributes: {},
    });
    expect(understanding.mainProductType.toLowerCase()).toMatch(
      /arm|support|mount|stand/,
    );
    expect(understanding.targetObject?.toLowerCase()).toMatch(/monitor/);
    expect(understanding.categories).not.toContain("electronic_devices");
  });

  it("rejects irrelevant cover false-friends for Tablet Cover on USITC slice", () => {
    const { rows, byNormalized, editionLabel } = loadRegressionIndex();
    expect(editionLabel).toMatch(/HTS/i);
    expect(rows.length).toBeGreaterThan(500);

    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "TABLET COVER",
      attributes: {},
      limit: 15,
    });

    const recommended = ranked.recommended ?? ranked.candidates;
    const recommendedCodes = recommended.map((item) => item.row.htsCode);

    for (const code of IRRELEVANT_TABLET_COVER_CODES) {
      expect(recommendedCodes).not.toContain(code);
    }

    expect(
      recommendedCodes.some(
        (code) =>
          code.startsWith("3926.90.99") || code.startsWith("4202"),
      ),
    ).toBe(true);

    // Weak/unrelated keyword hits must not appear as recommended classifications.
    expect(recommended.every((item) => item.candidateLabel !== "weak_unrelated")).toBe(
      true,
    );
    expect(
      recommended.every(
        (item) => !item.conflictFlags.includes("semantic_incompatible"),
      ),
    ).toBe(true);

    // One generic keyword must never create a Strong Candidate.
    expect(
      recommended.every((item) => {
        const onlyGeneric =
          item.matchingAttributes.includes("partial_phrase") &&
          !item.matchingAttributes.includes("product_identity") &&
          !item.matchingAttributes.includes("product_family_hint") &&
          !item.matchingAttributes.includes("document_hts_hint");
        return !(onlyGeneric && item.candidateLabel === "strong_candidate");
      }),
    ).toBe(true);
  });

  it("keeps plausible alternatives and asks targeted cover questions", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Phone Case",
      attributes: {},
      limit: 12,
    });
    const recommended = ranked.recommended ?? ranked.candidates;
    expect(recommended.length).toBeGreaterThan(0);
    expect(
      recommended.some(
        (item) =>
          item.row.normalizedCode.startsWith("3926") ||
          item.row.normalizedCode.startsWith("4202"),
      ),
    ).toBe(true);
    const keys = ranked.questions.map((q) => q.attributeKey);
    expect(keys).toEqual(
      expect.arrayContaining(["material", "intendedUse"]),
    );
    expect(keys).not.toContain("capacity");
    expect(keys).not.toContain("powerRating");
  });

  it("separates other search results from recommended candidates", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "TABLET COVER",
      attributes: {},
      limit: 20,
    });
    expect(Array.isArray(ranked.otherSearchResults)).toBe(true);
    expect(Array.isArray(ranked.recommended)).toBe(true);
    const recommendedCodes = new Set(
      (ranked.recommended ?? []).map((item) => item.row.htsCode),
    );
    for (const other of ranked.otherSearchResults ?? []) {
      expect(recommendedCodes.has(other.row.htsCode)).toBe(false);
    }
  });

  it("returns an empty recommended set when nothing is credible", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "quantum entanglement modulator xyzzy",
      attributes: {},
      limit: 10,
    });
    expect(ranked.recommended ?? ranked.candidates).toHaveLength(0);
  });
});

describe("Phase 2.11 product understanding examples", () => {
  const cases: Array<{
    description: string;
    assert: (u: ProductUnderstanding) => void;
  }> = [
    {
      description: "Stainless Steel Vacuum Bottle",
      assert: (u) => {
        expect(u.mainProductType.toLowerCase()).toMatch(/bottle|flask|vessel/);
        expect(u.explicitMaterial?.toLowerCase()).toMatch(/steel/);
      },
    },
    {
      description: "Computer Keyboard",
      assert: (u) => {
        expect(u.mainProductType.toLowerCase()).toMatch(/keyboard/);
        expect(u.categories).toEqual(
          expect.arrayContaining(["electronic_accessories"]),
        );
      },
    },
    {
      description: "Cotton T-Shirt",
      assert: (u) => {
        expect(u.mainProductType.toLowerCase()).toMatch(/shirt|t-shirt|apparel/);
        expect(u.explicitMaterial?.toLowerCase()).toMatch(/cotton/);
        expect(u.categories).toEqual(
          expect.arrayContaining(["textiles_and_apparel"]),
        );
      },
    },
    {
      description: "Car Phone Holder",
      assert: (u) => {
        expect(u.mainProductType.toLowerCase()).toMatch(/holder|mount|support/);
        expect(u.targetObject?.toLowerCase()).toMatch(/phone/);
        expect(u.categories).not.toContain("electronic_devices");
      },
    },
    {
      description: "stainless kitchen utensil",
      assert: (u) => {
        expect(u.mainProductType.toLowerCase()).toMatch(/kitchen|household|utensil/);
        expect(u.preferHeadingPrefixes).toEqual(
          expect.arrayContaining(["7323"]),
        );
        expect(u.categories).toEqual(
          expect.arrayContaining(["household_products", "metal_articles"]),
        );
      },
    },
    {
      description: "decorative light",
      assert: (u) => {
        expect(u.mainProductType.toLowerCase()).toMatch(/light|lamp|lighting/);
        expect(u.preferHeadingPrefixes).toEqual(
          expect.arrayContaining(["9405", "8539"]),
        );
      },
    },
  ];

  for (const testCase of cases) {
    it(`understands ${testCase.description}`, () => {
      const understanding = understandProduct({
        description: testCase.description,
        attributes: {},
      });
      testCase.assert(understanding);
    });
  }
});
