import type { HtsAssignedValidationStatus } from "@clearentry/shared";
import type { AssignedCodeCompatibilityResult } from "./hts-assigned-compatibility";
import type { ScoredHtsCandidate } from "./hts-matching";

export interface ConfirmationRefinementInput {
  compatibility: AssignedCodeCompatibilityResult;
  /** Credible recommended candidates only (already filtered by rankHtsCandidates). */
  topCredible: ScoredHtsCandidate[];
}

export interface ConfirmationRefinement {
  status: HtsAssignedValidationStatus;
  explanation: string;
  supportingEvidence: string[];
  conflictingCharacteristics: string[];
  missingInformation: string[];
  /** True when green confirmation was earned via compatibility + top-match. */
  appearsAppropriate: boolean;
}

/**
 * Elevate or demote assigned-code validation using the top credible HTS candidate.
 *
 * Positive "appears_appropriate" requires ALL of:
 * - compatibility already passed (plausible_review_required)
 * - no material conflicts / unresolved critical missing facts
 * - submitted code equals the top-ranked credible candidate
 *
 * Matching the top candidate alone is never enough. Insufficient info is never green.
 */
export function refineAssignedValidationWithTopCandidate(
  input: ConfirmationRefinementInput,
): ConfirmationRefinement {
  const { compatibility, topCredible } = input;
  const base = {
    status: compatibility.status,
    explanation: compatibility.explanation,
    supportingEvidence: [...compatibility.supportingEvidence],
    conflictingCharacteristics: [...compatibility.conflictingCharacteristics],
    missingInformation: [...compatibility.missingInformation],
    appearsAppropriate: false,
  };

  // Hard statuses stay as-is (invalid / outdated / chapter specials / etc.).
  if (
    compatibility.status === "invalid_not_found" ||
    compatibility.status === "outdated_code" ||
    compatibility.status === "manual_review_required" ||
    compatibility.status === "not_yet_validated"
  ) {
    return base;
  }

  // Insufficient info is never a positive confirmation.
  if (compatibility.status === "insufficient_information") {
    return {
      ...base,
      explanation:
        "Needs More Information: available product facts are insufficient to confirm that the document HTS is appropriate. This is not a positive confirmation.",
    };
  }

  if (compatibility.status === "potential_mismatch") {
    return {
      ...base,
      explanation: compatibility.explanation.startsWith("Potential HTS Mismatch")
        ? compatibility.explanation
        : `Potential HTS Mismatch: ${compatibility.explanation}`,
    };
  }

  // From here: compatibility said plausible_review_required.
  const hasConflicts = compatibility.conflictingCharacteristics.length > 0;
  const hasCriticalGaps = compatibility.missingInformation.length > 0;
  const submitted = compatibility.normalizedSubmittedCode;
  const top = topCredible[0] ?? null;

  if (hasConflicts || hasCriticalGaps) {
    return {
      ...base,
      status: hasConflicts ? "potential_mismatch" : "insufficient_information",
      explanation: hasConflicts
        ? `Potential HTS Mismatch: unresolved conflicts prevent positive confirmation (${compatibility.conflictingCharacteristics[0]}).`
        : "Needs More Information: critical product facts are still missing, so the document HTS cannot receive a positive confirmation.",
      appearsAppropriate: false,
    };
  }

  if (!top || !submitted) {
    // Compatible but no credible ranking — stay advisory, never green.
    return {
      ...base,
      status: "plausible_review_required",
      explanation:
        "Plausible — Review Required: the submitted code is compatible with available facts, but there is not enough ranking evidence for a positive confirmation against a top credible candidate.",
      appearsAppropriate: false,
    };
  }

  const topNormalized = top.row.normalizedCode;
  const matchesTop = topNormalized === submitted;

  if (!matchesTop) {
    return {
      ...base,
      status: "potential_mismatch",
      explanation: `Potential HTS Mismatch: the document/submitted HTS (${compatibility.submittedRow?.htsCode ?? submitted}) differs from the top credible candidate (${top.row.htsCode} — ${top.row.description}).`,
      supportingEvidence: [
        ...base.supportingEvidence,
        `Top credible candidate: ${top.row.htsCode} — ${top.row.description}`,
        top.recommendationReason,
      ],
      conflictingCharacteristics: [
        ...base.conflictingCharacteristics,
        `Submitted code does not match the top-ranked credible candidate ${top.row.htsCode}.`,
      ],
      appearsAppropriate: false,
    };
  }

  // Match top + compatibility pass + no conflicts/gaps → positive indicator.
  // Still not a legal certification.
  return {
    status: "appears_appropriate",
    explanation:
      "HTS Code Appears Appropriate: the document/submitted HTS matches the top-ranked credible candidate and passed compatibility checks against available product facts. This is an advisory indicator — not a legal certification of classification.",
    supportingEvidence: [
      ...base.supportingEvidence,
      `Top credible candidate match: ${top.row.htsCode} — ${top.row.description}`,
      top.recommendationReason,
      compatibility.officialDescription
        ? `Official description: ${compatibility.officialDescription}`
        : "",
    ].filter(Boolean),
    conflictingCharacteristics: [],
    missingInformation: [],
    appearsAppropriate: true,
  };
}
