import { describe, expect, it } from "vitest";
import {
  buildHtsIndexRow,
  buildHtsSearchQuery,
  expandWithSynonyms,
  extractDocumentHtsHint,
  parseCapacityLiters,
  rankHtsCandidates,
  tokenizeForHts,
} from "./hts-matching";

function row(
  code: string,
  description: string,
  level = "tariff_line",
  parent: string | null = null,
) {
  return buildHtsIndexRow({
    id: `id-${code}`,
    htsCode: code,
    normalizedCode: code.replace(/\./g, ""),
    parentCode: parent,
    description,
    classificationLevel: level,
    generalRate: "Free",
    specialRate: null,
  });
}

describe("hts matching", () => {
  it("tokenizes and expands controlled synonyms", () => {
    expect(tokenizeForHts("Vacuum Flasks")).toEqual(
      expect.arrayContaining(["vacuum", "flask"]),
    );
    expect(expandWithSynonyms(["flask"])).toEqual(
      expect.arrayContaining(["flask", "bottle", "vessel", "thermos"]),
    );
  });

  it("parses capacity to liters", () => {
    expect(parseCapacityLiters("Vacuum Bottle 750 ml")).toBeCloseTo(0.75);
    expect(parseCapacityLiters("2 L bottle")).toBe(2);
    expect(
      parseCapacityLiters("bottle", { capacityLiters: 1.5 }),
    ).toBe(1.5);
  });

  it("builds search query from document attributes without inventing text", () => {
    const query = buildHtsSearchQuery(
      "Stainless Steel Lock Pick Set in Nylon Case",
      {
        productType: "Tuxedo set - Tuxedo Set BLACK Case",
        technicalSpecs:
          "Stainless Steel Lock Pick Set in Nylon Case *Packaged in Poly Bag",
        weight: "2.4oz",
        material: "stainless steel",
      },
    );
    expect(query).toMatch(/Lock Pick Set/i);
    expect(query).toMatch(/Tuxedo/i);
    expect(query).toMatch(/2\.4oz/);
    expect(buildHtsSearchQuery("", {})).toBe("");
  });

  it("uses commodity specification and product name in ranking", () => {
    const rows = [
      row(
        "8205.59.55.60",
        "Other handtools of base metal: locksmith tools, of steel",
        "statistical",
        "8205.59.55",
      ),
      row("6109.10.00", "T-shirts, of cotton", "tariff_line", "6109.10"),
    ];
    const byNormalized = new Map(rows.map((item) => [item.normalizedCode, item]));
    const queryText = buildHtsSearchQuery(
      "Stainless Steel Lock Pick Set in Nylon Case",
      {
        productType: "Tuxedo set",
        technicalSpecs: "Stainless Steel Lock Pick Set in Nylon Case",
        material: "stainless steel",
        weight: "2.4oz",
      },
    );
    const { candidates } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText,
      attributes: {
        productType: "Tuxedo set",
        technicalSpecs: "Stainless Steel Lock Pick Set in Nylon Case",
        material: "stainless steel",
        weight: "2.4oz",
      },
      limit: 5,
    });
    expect(candidates[0]?.row.htsCode).toMatch(/^8205/);
    expect(candidates[0]?.matchingAttributes).toEqual(
      expect.arrayContaining([
        "unit_weight_provided",
        "commodity_specification",
      ]),
    );
    expect(candidates[0]?.matchingAttributes).not.toContain(
      "capacity_provided",
    );
  });

  it("returns multiple vacuum-related candidates with relevance scores", () => {
    const rows = [
      row("9617.00", "Vacuum flasks and other vacuum vessels, complete", "subheading", "9617"),
      row(
        "9617.00.10.00",
        "Vacuum flasks and other vacuum vessels having a capacity not exceeding 1 liter",
        "statistical",
        "9617.00.10",
      ),
      row(
        "7020.00.40.00",
        "Glass inners for vacuum flasks or for other vacuum vessels",
        "statistical",
        "7020.00.40",
      ),
      row("8414.10.00.00", "Vacuum pumps", "statistical", "8414.10.00"),
      row("6109.10.00", "T-shirts, singlets and other vests, of cotton", "tariff_line", "6109.10"),
    ];
    const byNormalized = new Map(rows.map((item) => [item.normalizedCode, item]));
    const { candidates, questions } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Stainless steel vacuum bottle 750 ml",
      attributes: { material: "stainless steel" },
      limit: 10,
    });

    expect(candidates.length).toBeGreaterThan(1);
    const codes = candidates.map((item) => item.row.htsCode);
    expect(codes).toEqual(
      expect.arrayContaining(["9617.00", "9617.00.10.00", "7020.00.40.00"]),
    );
    expect(codes).not.toContain("6109.10.00");
    expect(candidates[0]!.searchRelevanceScore).toBeGreaterThanOrEqual(
      candidates.at(-1)!.searchRelevanceScore,
    );
    expect(candidates.every((item) => item.searchRelevanceScore <= 100)).toBe(
      true,
    );
    expect(Array.isArray(questions)).toBe(true);
  });

  it("asks for power when electrical provisions compete", () => {
    const rows = [
      row("8501.10", "Motors of an output not exceeding 37.5 W", "subheading", "8501"),
      row("8501.20", "Universal AC/DC motors of an output exceeding 37.5 W", "subheading", "8501"),
    ];
    const byNormalized = new Map(rows.map((item) => [item.normalizedCode, item]));
    const { candidates, questions } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Industrial electric motor",
      attributes: {},
      limit: 5,
    });
    expect(candidates.length).toBeGreaterThan(1);
    expect(questions.some((item) => item.attributeKey === "powerRating")).toBe(
      true,
    );
  });

  it("returns empty when nothing relevant matches", () => {
    const rows = [row("0101.21.00", "Purebred breeding animals", "tariff_line")];
    const byNormalized = new Map(rows.map((item) => [item.normalizedCode, item]));
    const { candidates } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "quantum entanglement modulator xyzzy",
      attributes: {},
      limit: 5,
    });
    expect(candidates).toHaveLength(0);
  });

  it("ranks plastic tablet covers toward 3926/4202 instead of cover false friends", () => {
    const rows = [
      row(
        "3926.90.99.85",
        "Other articles of plastics: other",
        "statistical",
        "3926.90.99",
      ),
      row(
        "3926.90.99",
        "Other articles of plastics and articles of other materials of headings 3901 to 3914: Other",
        "subheading",
        "3926.90",
      ),
      row(
        "4202.92",
        "Trunks, suitcases, vanity cases, attache cases, briefcases, school satchels and similar containers: With outer surface of sheeting of plastics or of textile materials",
        "subheading",
        "4202",
      ),
      row(
        "3924.90.10",
        "Curtains and drapes, table covers, mats, and furniture scarves, of plastics",
        "tariff_line",
        "3924.90",
      ),
      row(
        "4802.57.10",
        "Writing and cover paper",
        "tariff_line",
        "4802.57",
      ),
      row(
        "3922.20.00.00",
        "Lavatory seats and covers",
        "statistical",
        "3922.20.00",
      ),
      row(
        "3926.90.99.40",
        "Covers, rings and frames for manholes, catch basins and the like",
        "statistical",
        "3926.90.99",
      ),
      row(
        "4820.30.00",
        "Binders, folders and file covers",
        "tariff_line",
        "4820.30",
      ),
      row(
        "9817.00.94",
        "Braille tablets and special apparatus",
        "tariff_line",
        "9817.00",
      ),
    ];
    const byNormalized = new Map(
      rows.map((item) => [item.normalizedCode, item]),
    );
    const { candidates, questions } = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "TABLET COVER",
      attributes: {},
      limit: 8,
      documentHtsHint: "3926909985",
    });

    expect(candidates.length).toBeGreaterThan(0);
    expect(
      candidates[0]!.row.htsCode.startsWith("3926.90.99") ||
        candidates[0]!.row.htsCode.startsWith("4202"),
    ).toBe(true);
    const topCodes = candidates.slice(0, 3).map((item) => item.row.htsCode);
    expect(topCodes.some((code) => code.startsWith("3926.90.99"))).toBe(true);
    expect(topCodes.some((code) => code.startsWith("4202"))).toBe(true);

    const byCode = new Map(
      candidates.map((item) => [item.row.htsCode, item.searchRelevanceScore]),
    );
    const preferredScore = Math.max(
      byCode.get("3926.90.99.85") ?? 0,
      byCode.get("3926.90.99") ?? 0,
      byCode.get("4202.92") ?? 0,
    );
    for (const falseFriend of [
      "4802.57.10",
      "3922.20.00.00",
      "4820.30.00",
      "3924.90.10",
      "9817.00.94",
    ]) {
      const score = byCode.get(falseFriend);
      if (score != null) {
        expect(score).toBeLessThan(preferredScore);
      }
    }
    expect(questions.some((q) => q.attributeKey === "capacity")).toBe(false);
    expect(
      questions.some(
        (q) => q.attributeKey === "material" || q.attributeKey === "intendedUse",
      ),
    ).toBe(true);
  });

  it("extracts document HTS hints from notes and HTS-shaped SKUs", () => {
    expect(
      extractDocumentHtsHint({
        notes: "Document HS Tariff: 3926.90.9985",
      }),
    ).toBe("3926909985");
    expect(
      extractDocumentHtsHint(
        {},
        null,
        "Document HTS 8302.50.0000 preserved for comparison (not auto-applied).",
      ),
    ).toBe("8302500000");
    expect(extractDocumentHtsHint({}, "3926.90.9985")).toBe("3926909985");
    expect(extractDocumentHtsHint({}, "LCD-24")).toBeNull();
  });
});
