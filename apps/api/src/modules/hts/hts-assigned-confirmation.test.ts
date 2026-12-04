import { describe, expect, it } from "vitest";
import { htsAssignedValidationStatusLabel } from "@clearentry/shared";
import { refineAssignedValidationWithTopCandidate } from "./hts-assigned-confirmation";
import type { AssignedCodeCompatibilityResult } from "./hts-assigned-compatibility";
import { buildHtsIndexRow, type ScoredHtsCandidate } from "./hts-matching";

function compatibility(
  overrides: Partial<AssignedCodeCompatibilityResult> & {
    status: AssignedCodeCompatibilityResult["status"];
  },
): AssignedCodeCompatibilityResult {
  return {
    explanation: "base",
    supportingEvidence: ["evidence"],
    conflictingCharacteristics: [],
    missingInformation: [],
    officialSources: ["USITC"],
    officialDescription: "Starter motors",
    hierarchyPath: "8511 > 8511.40",
    normalizedSubmittedCode: "8511400000",
    existsInEdition: true,
    isCompleteStatistical: true,
    codeKind: "ordinary_merchandise",
    understanding: {
      mainProductType: "starter motor",
      primaryFunction: "starting engines",
      targetObject: "vehicle",
      identityTokensTrusted: true,
      categories: ["machinery"],
      missingCriticalInformation: [],
      ambiguities: [],
      preferHeadingPrefixes: ["8511"],
    } as unknown as AssignedCodeCompatibilityResult["understanding"],
    submittedRow: buildHtsIndexRow({
      id: "r1",
      htsCode: "8511.40.00.00",
      normalizedCode: "8511400000",
      parentCode: "8511.40",
      description: "Starter motors and dual purpose starter-generators",
      classificationLevel: "statistical",
      generalRate: "Free",
      specialRate: null,
    }),
    ...overrides,
  };
}

function candidate(
  code: string,
  description: string,
  label: ScoredHtsCandidate["candidateLabel"] = "strong_candidate",
): ScoredHtsCandidate {
  const normalized = code.replace(/\./g, "");
  return {
    row: buildHtsIndexRow({
      id: `id-${normalized}`,
      htsCode: code,
      normalizedCode: normalized,
      parentCode: null,
      description,
      classificationLevel: "statistical",
      generalRate: "Free",
      specialRate: null,
    }),
    searchRelevanceScore: 90,
    candidateLabel: label,
    matchingAttributes: ["product identity"],
    missingAttributes: [],
    conflictFlags: [],
    recommendationReason: `Ranked as ${label} for ${description}`,
    hierarchicalDescription: description,
  };
}

describe("refineAssignedValidationWithTopCandidate", () => {
  it("grants appears_appropriate only when compatibility passes and top credible matches", () => {
    const result = refineAssignedValidationWithTopCandidate({
      compatibility: compatibility({ status: "plausible_review_required" }),
      topCredible: [
        candidate("8511.40.00.00", "Starter motors and dual purpose starter-generators"),
        candidate("8511.50.00.00", "Other generators"),
      ],
    });
    expect(result.status).toBe("appears_appropriate");
    expect(result.appearsAppropriate).toBe(true);
    expect(result.explanation).toMatch(/HTS Code Appears Appropriate/i);
  });

  it("does not grant positive confirmation merely because the code ranks first without compatibility", () => {
    const result = refineAssignedValidationWithTopCandidate({
      compatibility: compatibility({
        status: "potential_mismatch",
        explanation: "Wrong product identity",
        conflictingCharacteristics: ["identity conflict"],
      }),
      topCredible: [
        candidate("8511.40.00.00", "Starter motors and dual purpose starter-generators"),
      ],
    });
    expect(result.status).toBe("potential_mismatch");
    expect(result.appearsAppropriate).toBe(false);
  });

  it("never turns insufficient information green", () => {
    const result = refineAssignedValidationWithTopCandidate({
      compatibility: compatibility({
        status: "insufficient_information",
        missingInformation: ["material composition"],
      }),
      topCredible: [
        candidate("8511.40.00.00", "Starter motors and dual purpose starter-generators"),
      ],
    });
    expect(result.status).toBe("insufficient_information");
    expect(result.appearsAppropriate).toBe(false);
    expect(result.explanation).toMatch(/Needs More Information/i);
  });

  it("flags potential mismatch when submitted differs from top credible candidate", () => {
    const result = refineAssignedValidationWithTopCandidate({
      compatibility: compatibility({ status: "plausible_review_required" }),
      topCredible: [
        candidate("4202.92.91.00", "Cases designed to protect tablets"),
        candidate("8511.40.00.00", "Starter motors"),
      ],
    });
    expect(result.status).toBe("potential_mismatch");
    expect(result.appearsAppropriate).toBe(false);
    expect(result.explanation).toMatch(/Potential HTS Mismatch/i);
    expect(result.explanation).toMatch(/4202\.92\.91\.00/);
  });

  it("keeps plausible_review_required when no credible ranking exists", () => {
    const result = refineAssignedValidationWithTopCandidate({
      compatibility: compatibility({ status: "plausible_review_required" }),
      topCredible: [],
    });
    expect(result.status).toBe("plausible_review_required");
    expect(result.appearsAppropriate).toBe(false);
  });

  it("demotes to needs more information when critical gaps remain after compatibility", () => {
    const result = refineAssignedValidationWithTopCandidate({
      compatibility: compatibility({
        status: "plausible_review_required",
        missingInformation: ["principal material"],
      }),
      topCredible: [
        candidate("8511.40.00.00", "Starter motors and dual purpose starter-generators"),
      ],
    });
    expect(result.status).toBe("insufficient_information");
    expect(result.appearsAppropriate).toBe(false);
  });

  it("exposes English UI labels for confirmation statuses", () => {
    expect(htsAssignedValidationStatusLabel("appears_appropriate")).toBe(
      "HTS Code Appears Appropriate",
    );
    expect(htsAssignedValidationStatusLabel("insufficient_information")).toBe(
      "Needs More Information",
    );
    expect(htsAssignedValidationStatusLabel("potential_mismatch")).toBe(
      "Potential HTS Mismatch",
    );
  });
});

