/**
 * CCP-71 HTS Search & Classification regression suite.
 *
 * Assertions use measured behavior + verified negative constraints only.
 * Never invents ground-truth HTS codes or confidence scores.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildHtsIndexRow,
  extractDocumentHtsHint,
  rankHtsCandidates,
  type HtsIndexRow,
} from "./hts-matching";
import { createHybridSemanticSearchService } from "./hybrid-semantic-search.service";
import { understandProduct } from "./product-understanding";
import { refineAssignedValidationWithTopCandidate } from "./hts-assigned-confirmation";
import { evaluateAssignedHtsCompatibility } from "./hts-assigned-compatibility";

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
} {
  const fixturePath = path.join(
    __dirname,
    "fixtures",
    "hts-regression-slice.json",
  );
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
    rows: FixtureRow[];
  };
  const rows = fixture.rows.map((row) => buildHtsIndexRow(row));
  return {
    rows,
    byNormalized: new Map(rows.map((row) => [row.normalizedCode, row])),
  };
}

const ASTRONAUT_FORBIDDEN = ["8511", "8533", "9902", "3006"];

describe("CCP-71 Astronaut Starter Kit", () => {
  it("does not treat starter as engine identity", () => {
    const u = understandProduct({ description: "Astronaut Starter Kit" });
    expect(u.isKitOrSet).toBe(true);
    expect(u.identityTokensTrusted).toBe(false);
    expect(u.mainProductType.toLowerCase()).not.toMatch(/starter motor|engine/);
    expect(u.categories).not.toContain("industrial_equipment");
  });

  it("excludes starter from hybrid expansion", () => {
    const hybrid = createHybridSemanticSearchService();
    const expansion = hybrid.expandQuery("Astronaut Starter Kit");
    expect(expansion.expandedTokens).not.toContain("starter");
    expect(expansion.wordSenseNotes.join(" ")).toMatch(/starter/i);
  });

  it("does not recommend engine/fungicide/placebo prefixes on slice", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const { recommended } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Astronaut Starter Kit",
      attributes: {},
      limit: 15,
    });
    const forbidden = recommended.filter((c) =>
      ASTRONAUT_FORBIDDEN.some((p) => c.row.normalizedCode.startsWith(p)),
    );
    expect(forbidden.map((c) => c.row.htsCode)).toEqual([]);
  });
});

describe("CCP-71 Tablet Cover", () => {
  it("interprets as protective article", () => {
    const u = understandProduct({ description: "Tablet Cover" });
    expect(u.categories).toContain("protective_cases_and_covers");
    expect(u.categories).not.toContain("electronic_devices");
    expect(u.preferHeadingPrefixes).toEqual(
      expect.arrayContaining(["3926", "4202"]),
    );
  });

  it("blocks noisy cover/tablet synonym expansions in hybrid", () => {
    const hybrid = createHybridSemanticSearchService();
    const expansion = hybrid.expandQuery("Tablet Cover");
    for (const blocked of ["pad", "slate", "lid", "top", "cap"]) {
      expect(expansion.expandedTokens).not.toContain(blocked);
    }
  });

  it("keeps recommendations out of known false-friend leaves", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const { recommended } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Tablet Cover",
      attributes: {},
      limit: 15,
    });
    const codes = recommended.map((c) => c.row.htsCode);
    expect(codes).not.toContain("3926.90.16.00");
    expect(codes).not.toContain("3922.20.00.00");
    expect(
      codes.some(
        (code) => code.startsWith("3926.90.99") || code.startsWith("4202"),
      ),
    ).toBe(true);
  });
});

describe("CCP-71 Monitor Arm Desk", () => {
  it("interprets as support/mount, not a monitor", () => {
    const u = understandProduct({ description: "Monitor Arm Desk" });
    expect(u.mainProductType.toLowerCase()).toMatch(/arm|support|mount|stand/);
    expect(u.categories).not.toContain("electronic_devices");
    expect(u.preferHeadingPrefixes).toEqual(
      expect.arrayContaining(["8302"]),
    );
  });

  it("surfaces 8302.50 brackets ahead of hinges for Monitor Arm Desk", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const { recommended, otherSearchResults } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Monitor Arm Desk",
      attributes: {},
      limit: 20,
    });
    const pool = [...recommended, ...otherSearchResults];
    const brackets = pool.find((c) =>
      c.row.normalizedCode.startsWith("830250"),
    );
    const hinges = pool.find((c) => c.row.normalizedCode.startsWith("830210"));
    expect(brackets).toBeTruthy();
    expect(brackets!.searchRelevanceScore).toBeGreaterThanOrEqual(
      hinges?.searchRelevanceScore ?? 0,
    );
    expect(
      recommended.some((c) => c.row.normalizedCode.startsWith("830250")),
    ).toBe(true);
  });
});

describe("CCP-71 stainless kitchen", () => {
  it("understands stainless kitchen utensil as metal household article", () => {
    const u = understandProduct({
      description: "stainless kitchen utensil",
    });
    expect(u.mainProductType.toLowerCase()).toMatch(/kitchen|household|utensil/);
    expect(u.categories).toEqual(
      expect.arrayContaining(["household_products", "metal_articles"]),
    );
    expect(u.preferHeadingPrefixes).toEqual(
      expect.arrayContaining(["7323"]),
    );
    expect(u.identityTokensTrusted).toBe(true);
  });

  it("retrieves 7323 family for stainless steel kitchenware on slice", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const { recommended, otherSearchResults } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "stainless steel kitchenware",
      attributes: { material: "stainless steel" },
      limit: 15,
    });
    const pool = [...recommended, ...otherSearchResults];
    expect(
      pool.some((c) => c.row.normalizedCode.startsWith("7323")),
    ).toBe(true);
  });
});

describe("CCP-71 decorative light", () => {
  it("understands decorative light as lighting, not unspecified", () => {
    const u = understandProduct({ description: "decorative light" });
    expect(u.mainProductType.toLowerCase()).toMatch(/light|lamp|lighting/);
    expect(u.preferHeadingPrefixes).toEqual(
      expect.arrayContaining(["9405", "8539"]),
    );
    expect(u.identityTokensTrusted).toBe(true);
  });

  it("surfaces lighting headings when present without inventing a unique answer", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const lightingRows = [
      buildHtsIndexRow({
        id: "synth-9405",
        htsCode: "9405",
        normalizedCode: "9405",
        parentCode: null,
        description:
          "Luminaires and lighting fittings including searchlights and spotlights and parts thereof",
        classificationLevel: "heading",
        generalRate: null,
        specialRate: null,
      }),
      buildHtsIndexRow({
        id: "synth-8539",
        htsCode: "8539",
        normalizedCode: "8539",
        parentCode: null,
        description:
          "Electrical filament or discharge lamps, including sealed beam lamp units",
        classificationLevel: "heading",
        generalRate: null,
        specialRate: null,
      }),
    ];
    const extended = [...rows, ...lightingRows];
    const map = new Map(byNormalized);
    for (const row of lightingRows) map.set(row.normalizedCode, row);
    const { recommended } = rankHtsCandidates({
      rows: extended,
      byNormalized: map,
      queryText: "decorative light",
      attributes: {},
      limit: 10,
    });
    expect(
      recommended.some(
        (c) =>
          c.row.normalizedCode.startsWith("9405") ||
          c.row.normalizedCode.startsWith("8539"),
      ),
    ).toBe(true);
    // Multiple research paths / advisory labels — never a single invented certainty.
    expect(
      recommended.length === 1 &&
        recommended[0]?.candidateLabel === "strong_candidate",
    ).toBe(false);
  });
});

describe("CCP-71 document HTS passthrough (never auto-apply)", () => {
  it("parses Document HS Tariff and Document HTS note forms", () => {
    expect(
      extractDocumentHtsHint({ notes: "Document HS Tariff: 3926.90.9985" }),
    ).toBe("3926909985");
    expect(
      extractDocumentHtsHint(
        {},
        null,
        "Imported from packing. Document HTS 8302.50.0000 preserved for comparison (not auto-applied).",
      ),
    ).toBe("8302500000");
  });

  it("boosts document hint without overwriting product.htsCode semantics", () => {
    const { rows, byNormalized } = loadRegressionIndex();
    const hint = extractDocumentHtsHint(
      {},
      null,
      "Document HTS 8302.50.0000 preserved for comparison (not auto-applied).",
    );
    const { recommended } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Monitor Arm Desk",
      attributes: {},
      limit: 10,
      documentHtsHint: hint,
    });
    expect(
      recommended.some((c) =>
        c.matchingAttributes.includes("document_hts_hint"),
      ),
    ).toBe(true);
  });
});

describe("CCP-71 existing assigned codes (no auto-replace)", () => {
  it("flags invalid / missing codes without inventing replacements", () => {
    const { byNormalized } = loadRegressionIndex();
    const missing = evaluateAssignedHtsCompatibility({
      submittedHtsCode: "9999.99.99.99",
      description: "Tablet Cover",
      productName: "Tablet Cover",
      byNormalized,
    });
    expect(missing.existsInEdition).toBe(false);
    expect(missing.status).toBe("invalid_not_found");

    const shortCode = evaluateAssignedHtsCompatibility({
      submittedHtsCode: "3926",
      description: "Tablet Cover",
      productName: "Tablet Cover",
      byNormalized,
    });
    // Short heading may exist; refine path must not grant appearsAppropriate alone.
    const refined = refineAssignedValidationWithTopCandidate({
      compatibility: shortCode,
      topCredible: [],
    });
    expect(refined.appearsAppropriate).toBe(false);
  });

  it("marks misleading starter-motor code vs Tablet Cover as inappropriate", () => {
    const { byNormalized, rows } = loadRegressionIndex();
    const compatibility = evaluateAssignedHtsCompatibility({
      submittedHtsCode: "8511.40.00.00",
      description: "Tablet Cover",
      productName: "Tablet Cover",
      byNormalized,
    });
    const { recommended } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Tablet Cover",
      attributes: {},
      limit: 5,
    });
    const refined = refineAssignedValidationWithTopCandidate({
      compatibility,
      topCredible: recommended.filter(
        (c) =>
          c.candidateLabel === "strong_candidate" ||
          c.candidateLabel === "possible_candidate" ||
          c.candidateLabel === "requires_more_information",
      ),
    });
    expect(refined.appearsAppropriate).toBe(false);
    expect(compatibility.status === "potential_mismatch" || refined.appearsAppropriate === false).toBe(
      true,
    );
  });

  it("never grants appearsAppropriate without top-candidate match", () => {
    const { byNormalized } = loadRegressionIndex();
    const compatibility = evaluateAssignedHtsCompatibility({
      submittedHtsCode: "3926.90.99",
      description: "Tablet Cover",
      productName: "Tablet Cover",
      byNormalized,
    });
    const refined = refineAssignedValidationWithTopCandidate({
      compatibility: {
        ...compatibility,
        status: "plausible_review_required",
        conflictingCharacteristics: [],
        missingInformation: [],
      },
      topCredible: [],
    });
    expect(refined.appearsAppropriate).toBe(false);
  });
});
