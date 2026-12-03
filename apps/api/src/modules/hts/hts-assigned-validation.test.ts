import { describe, expect, it } from "vitest";
import { buildHtsIndexRow } from "./hts-matching";
import { evaluateAssignedHtsCompatibility } from "./hts-assigned-compatibility";

function row(
  code: string,
  description: string,
  level = "statistical",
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

function indexWithStarterMotorAndCovers() {
  const rows = [
    row("8511", "Electrical ignition or starting equipment", "heading", null),
    row(
      "8511.40",
      "Starter motors and dual purpose starter-generators",
      "subheading",
      "8511",
    ),
    row(
      "8511.40.00.00",
      "Starter motors and dual purpose starter-generators",
      "statistical",
      "8511.40",
    ),
    row("3926", "Other articles of plastics", "heading", null),
    row(
      "3926.90",
      "Other articles of plastics: Other",
      "subheading",
      "3926",
    ),
    row(
      "3926.90.99.85",
      "Other articles of plastics: Other",
      "statistical",
      "3926.90",
    ),
    row("4202", "Trunks, cases, and similar containers", "heading", null),
    row(
      "4202.92",
      "With outer surface of plastic sheeting or of textile materials",
      "subheading",
      "4202",
    ),
    row(
      "4202.92.91.00",
      "Other: Cases designed to protect tablets or similar devices",
      "statistical",
      "4202.92",
    ),
    row("9903.01.01", "Additional duties: temporary", "statistical", null),
  ];
  return {
    rows,
    byNormalized: new Map(rows.map((item) => [item.normalizedCode, item])),
  };
}

describe("assigned HTS validation compatibility", () => {
  it("flags Tablet Cover + 8511.40.00.00 as potential mismatch (starter motors)", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const result = evaluateAssignedHtsCompatibility({
      productName: "Tablet Cover",
      description: "Protective tablet cover / case for tablet computers",
      submittedHtsCode: "8511.40.00.00",
      byNormalized,
    });
    expect(result.status).toBe("potential_mismatch");
    expect(result.explanation).toMatch(/starter motors|protective cover|mismatch/i);
    expect(result.existsInEdition).toBe(true);
    expect(result.conflictingCharacteristics.length).toBeGreaterThan(0);
  });

  it("accepts plausible complete code with compatible product identity for review", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const result = evaluateAssignedHtsCompatibility({
      productName: "Automotive Starter Motor",
      description:
        "Starter motors and dual purpose starter-generators for motor vehicles",
      material: "steel",
      intendedUse: "vehicle engine starting",
      submittedHtsCode: "8511.40.00.00",
      byNormalized,
    });
    expect(result.status).toBe("plausible_review_required");
    expect(result.existsInEdition).toBe(true);
    expect(result.isCompleteStatistical).toBe(true);
  });

  it("marks nonexistent HTS codes as invalid_not_found", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const result = evaluateAssignedHtsCompatibility({
      productName: "Widget",
      description: "Industrial widget assembly",
      submittedHtsCode: "1234.56.78.90",
      byNormalized,
    });
    expect(result.status).toBe("invalid_not_found");
    expect(result.existsInEdition).toBe(false);
  });

  it("marks incomplete 6-digit codes as insufficient_information", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const result = evaluateAssignedHtsCompatibility({
      productName: "Starter motor",
      description: "Automotive starter motor",
      submittedHtsCode: "8511.40",
      byNormalized,
    });
    expect(result.status).toBe("insufficient_information");
    expect(result.isCompleteStatistical).toBe(false);
    expect(result.codeKind).toBe("subheading_only");
  });

  it("requires manual review for Chapter 99 additional tariff codes", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const result = evaluateAssignedHtsCompatibility({
      productName: "Widget",
      description: "Industrial widget",
      submittedHtsCode: "9903.01.01",
      byNormalized,
    });
    expect(result.status).toBe("manual_review_required");
    expect(result.codeKind).toBe("chapter_99");
    expect(result.explanation).toMatch(/Chapter 99/i);
  });

  it("supports normalized formats with or without periods", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const withPeriods = evaluateAssignedHtsCompatibility({
      productName: "Tablet Cover",
      description: "Protective tablet cover",
      submittedHtsCode: "8511.40.00.00",
      byNormalized,
    });
    const digitsOnly = evaluateAssignedHtsCompatibility({
      productName: "Tablet Cover",
      description: "Protective tablet cover",
      submittedHtsCode: "8511400000",
      byNormalized,
    });
    expect(withPeriods.normalizedSubmittedCode).toBe("8511400000");
    expect(digitsOnly.normalizedSubmittedCode).toBe("8511400000");
    expect(withPeriods.status).toBe(digitsOnly.status);
  });

  it("treats outdated exact-missing 10-digit codes as outdated_code", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const result = evaluateAssignedHtsCompatibility({
      productName: "Starter motor",
      description: "Automotive starter motor",
      submittedHtsCode: "8511.40.00.99",
      byNormalized,
    });
    expect(result.status).toBe("outdated_code");
    expect(result.existsInEdition).toBe(false);
    expect(result.officialDescription).toMatch(/Starter motors/i);
  });

  it("does not invent automatic replacement — evaluation returns status only", () => {
    const { byNormalized } = indexWithStarterMotorAndCovers();
    const result = evaluateAssignedHtsCompatibility({
      productName: "Tablet Cover",
      description: "Protective tablet cover",
      submittedHtsCode: "8511.40.00.00",
      byNormalized,
    });
    expect(result).not.toHaveProperty("replacementCode");
    expect(result.status).toBe("potential_mismatch");
  });
});
