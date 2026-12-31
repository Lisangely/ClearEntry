import { describe, expect, it } from "vitest";
import {
  copiedLastTwoDigitsWouldBeWrong,
  mapRegularHtsToChapter98,
  parseChapter98Coverage,
  type Chapter98CatalogLine,
} from "./chapter98-suffix-mapping";
import { evaluateReturnedGoodsEligibility } from "./returned-goods-eligibility";

const CATALOG: Chapter98CatalogLine[] = [
  {
    htsCode: "9801.00.10.10",
    normalizedCode: "9801001010",
    description: "Articles previously exported with intent to reimport after temporary use abroad",
    statisticalSuffix: "10",
    classificationLevel: "statistical",
    indent: 1,
  },
  {
    htsCode: "9801.00.10.12",
    normalizedCode: "9801001012",
    description:
      "Articles returned temporarily for repair, alteration, processing or the like, the foregoing to be reexported",
    statisticalSuffix: "12",
    classificationLevel: "statistical",
    indent: 1,
  },
  {
    htsCode: "9801.00.10.15",
    normalizedCode: "9801001015",
    description: "Meat and poultry products provided for in chapter 2 or 16",
    statisticalSuffix: "15",
    classificationLevel: "statistical",
    indent: 2,
  },
  {
    htsCode: "9801.00.10.31",
    normalizedCode: "9801001031",
    description: "Articles provided for in chapter 82",
    statisticalSuffix: "31",
    classificationLevel: "statistical",
    indent: 2,
  },
  {
    htsCode: "9801.00.10.35",
    normalizedCode: "9801001035",
    description:
      "Articles provided for in headings 8407.10, 8409.10, 8411 or 8412.10",
    statisticalSuffix: "35",
    classificationLevel: "statistical",
    indent: 3,
  },
  {
    htsCode: "9801.00.10.37",
    normalizedCode: "9801001037",
    description:
      "Articles provided for in subheadings 8419.33.10, 8419.34.00, 8424.41, 8424.49, 8424.82, 8424.90, 8429.11, 8429.19 or 8431.42 or headings 8432, 8433, 8434 or 8436",
    statisticalSuffix: "37",
    classificationLevel: "statistical",
    indent: 3,
  },
  {
    htsCode: "9801.00.10.43",
    normalizedCode: "9801001043",
    description: "Articles provided for in headings 8470, 8471, 8472 or 8473",
    statisticalSuffix: "43",
    classificationLevel: "statistical",
    indent: 3,
  },
  {
    htsCode: "9801.00.10.45",
    normalizedCode: "9801001045",
    description: "Other",
    statisticalSuffix: "45",
    classificationLevel: "statistical",
    indent: 3,
  },
  {
    htsCode: "9801.00.10.53",
    normalizedCode: "9801001053",
    description: "Articles provided for in headings 8517, 8519, 8525, 8527 or 8529",
    statisticalSuffix: "53",
    classificationLevel: "statistical",
    indent: 3,
  },
  {
    htsCode: "9801.00.10.55",
    normalizedCode: "9801001055",
    description: "Other",
    statisticalSuffix: "55",
    classificationLevel: "statistical",
    indent: 3,
  },
  {
    htsCode: "9801.00.10.90",
    normalizedCode: "9801001090",
    description: "Articles provided for in chapter 90",
    statisticalSuffix: "90",
    classificationLevel: "statistical",
    indent: 2,
  },
  {
    htsCode: "9801.00.10.98",
    normalizedCode: "9801001098",
    description: "Other",
    statisticalSuffix: "98",
    classificationLevel: "statistical",
    indent: 2,
  },
];

describe("Chapter 98 suffix mapping from official catalog descriptions", () => {
  it("parses heading coverage from 9801.00.10.43", () => {
    const coverage = parseChapter98Coverage(
      "Articles provided for in headings 8470, 8471, 8472 or 8473",
    );
    expect(coverage.headings).toEqual(["8470", "8471", "8472", "8473"]);
  });

  it("maps 6-digit official headings such as 8407.10 to 9801.00.10.35", () => {
    const matched = mapRegularHtsToChapter98({
      regularHtsCode: "8407.10.0060",
      catalogLines: CATALOG,
    });
    expect(matched.proposed?.chapter98HtsCode).toBe("9801.00.10.35");
    const other8407 = mapRegularHtsToChapter98({
      regularHtsCode: "8407.21.0000",
      catalogLines: CATALOG,
    });
    expect(other8407.proposed?.chapter98HtsCode).toBe("9801.00.10.45");
  });

  it("maps official subheading 8419.33.10 to 9801.00.10.37", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: "8419.33.1000",
      catalogLines: CATALOG,
    });
    expect(result.proposed?.chapter98HtsCode).toBe("9801.00.10.37");
  });

  it("maps 8471 merchandise to 9801.00.10.43, not by copying last two digits", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: "8471.30.0100",
      catalogLines: CATALOG,
    });
    expect(result.proposed?.chapter98HtsCode).toBe("9801.00.10.43");
    expect(result.usedLastTwoDigitCopy).toBe(false);
    expect(copiedLastTwoDigitsWouldBeWrong("8471.30.0100", "9801.00.10.43")).toBe(
      true,
    );
  });

  it("maps 8517 to 9801.00.10.53 from official headings, not suffix 00", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: "8517.62.0090",
      catalogLines: CATALOG,
    });
    expect(result.proposed?.chapter98HtsCode).toBe("9801.00.10.53");
    expect(copiedLastTwoDigitsWouldBeWrong("8517.62.0090", "9801.00.10.53")).toBe(
      true,
    );
  });

  it("uses residual Other for chapter 84 headings not listed specifically", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: "8479.89.9599",
      catalogLines: CATALOG,
    });
    expect(result.proposed?.chapter98HtsCode).toBe("9801.00.10.45");
  });

  it("maps chapter 90 articles to 9801.00.10.90", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: "9018.90.8000",
      catalogLines: CATALOG,
    });
    expect(result.proposed?.chapter98HtsCode).toBe("9801.00.10.90");
  });

  it("maps unmatched chapters to residual Other 9801.00.10.98", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: "6305.39.0000",
      catalogLines: CATALOG,
    });
    expect(result.proposed?.chapter98HtsCode).toBe("9801.00.10.98");
  });

  it("does not finalize mapping when regular HTS is missing", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: null,
      catalogLines: CATALOG,
    });
    expect(result.proposed).toBeNull();
    expect(result.unresolved[0]).toMatch(/Regular HTS is missing/i);
  });

  it("selects 9801.00.10.10 for temporary-use returns", () => {
    const result = mapRegularHtsToChapter98({
      regularHtsCode: "8471.30.0100",
      returnReason: "temporary use abroad with intent to reimport",
      catalogLines: CATALOG,
    });
    expect(result.proposed?.chapter98HtsCode).toBe("9801.00.10.10");
  });
});

describe("Returned goods eligibility is independent of code validity", () => {
  it("does not treat U.S. origin as automatic eligibility", () => {
    const result = evaluateReturnedGoodsEligibility({
      isReturnedGoods: true,
      countryOfOrigin: "US",
      chapter98CodeValid: true,
    });
    expect(result.status).not.toBe("eligible_approved");
    expect(result.autoCertified).toBe(false);
    expect(result.unresolvedRequirements.join(" ")).toMatch(/U.S. origin alone/i);
  });

  it("does not treat foreign origin as automatically ineligible", () => {
    const result = evaluateReturnedGoodsEligibility({
      isReturnedGoods: true,
      countryOfOrigin: "CN",
      originalExportDate: "2025-01-15",
      returnDate: "2026-06-01",
      countryOfExport: "CN",
      chapter98CodeValid: true,
    });
    expect(result.status).not.toBe("not_eligible");
    expect(result.autoCertified).toBe(false);
  });

  it("marks foreign-origin goods outside the 3-year window as not eligible", () => {
    const result = evaluateReturnedGoodsEligibility({
      isReturnedGoods: true,
      countryOfOrigin: "CN",
      originalExportDate: "2020-01-01",
      returnDate: "2026-06-01",
      countryOfExport: "CN",
      chapter98CodeValid: true,
      evidence: ["prior export invoice"],
      importerDeclarationPresent: true,
      advancedInValueOrImproved: false,
    });
    expect(result.status).toBe("not_eligible");
  });

  it("requires evidence even when the Chapter 98 code is valid", () => {
    const result = evaluateReturnedGoodsEligibility({
      isReturnedGoods: true,
      countryOfOrigin: "US",
      originalExportDate: "2025-06-01",
      returnDate: "2026-01-01",
      countryOfExport: "MX",
      chapter98CodeValid: true,
    });
    expect(result.status).toBe("evidence_required");
    expect(result.status).not.toBe("eligible_approved");
  });

  it("flags goods advanced in value as not eligible under 9801.00.10", () => {
    const result = evaluateReturnedGoodsEligibility({
      isReturnedGoods: true,
      countryOfOrigin: "US",
      advancedInValueOrImproved: true,
      chapter98CodeValid: true,
    });
    expect(result.status).toBe("not_eligible");
  });

  it("keeps repaired or altered goods in review instead of auto-approving 9801.00.10", () => {
    const result = evaluateReturnedGoodsEligibility({
      isReturnedGoods: true,
      countryOfOrigin: "US",
      originalExportDate: "2025-06-01",
      returnDate: "2026-01-15",
      countryOfExport: "MX",
      evidence: ["prior export invoice"],
      importerDeclarationPresent: true,
      advancedInValueOrImproved: false,
      repairedOrAlteredAbroad: true,
      chapter98CodeValid: true,
    });
    expect(result.status).not.toBe("eligible_approved");
    expect(result.unresolvedRequirements.join(" ")).toMatch(/repair/i);
  });
});
