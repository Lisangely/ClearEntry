import { describe, expect, it } from "vitest";
import {
  countryMatchesScope,
  evaluateMeasureApplicability,
  htsMatchesScope,
  isDateWithinEffectivePeriod,
} from "./measure-evaluation";

describe("measure evaluation helpers", () => {
  it("detects expired and future effective periods", () => {
    expect(
      isDateWithinEffectivePeriod("2020-01-01", "2018-01-01", "2019-01-01"),
    ).toBe("expired");
    expect(
      isDateWithinEffectivePeriod("2099-06-01", "2099-01-01", null),
    ).toBe("active");
    expect(
      isDateWithinEffectivePeriod("2020-01-01", "2099-01-01", null),
    ).toBe("future");
    expect(isDateWithinEffectivePeriod(null, "2018-01-01", null)).toBe(
      "unknown",
    );
  });

  it("matches country and HTS scopes without inventing applicability", () => {
    expect(countryMatchesScope("China", "China")).toBe(true);
    expect(countryMatchesScope("Germany", "China")).toBe(false);
    expect(htsMatchesScope("9617.00.10.00", "9617")).toBe(true);
    expect(htsMatchesScope("6109.10.00", "9617")).toBe(false);
  });

  it("requires manual review when legal conditions or exclusions exist", () => {
    const result = evaluateMeasureApplicability({
      measure: {
        countryScope: "China",
        htsScope: "9617.00.10.00",
        effectiveFrom: "2018-09-24",
        effectiveTo: null,
        legalConditions: "Must review official notes",
        exclusionNotes: "Possible exclusion exists",
        dataStatus: "unverified",
        cumulativeTreatment: "unknown",
        rawRateExpression: null,
      },
      htsCode: "9617.00.10.00",
      originCountry: "China",
      entryDate: "2026-11-12",
      classificationConfirmed: true,
    });
    expect(result.status).toBe("requires_manual_review");
    expect(result.missingInformation.length).toBeGreaterThan(0);
  });

  it("marks expired measures as not applicable", () => {
    const result = evaluateMeasureApplicability({
      measure: {
        countryScope: "All",
        htsScope: "7208",
        effectiveFrom: "2018-03-23",
        effectiveTo: "2019-01-01",
        legalConditions: null,
        exclusionNotes: null,
        dataStatus: "historical",
        cumulativeTreatment: "unknown",
        rawRateExpression: null,
      },
      htsCode: "7208.10.00",
      originCountry: "Canada",
      entryDate: "2026-01-01",
      classificationConfirmed: true,
    });
    expect(result.status).toBe("not_applicable_verified");
  });
});
