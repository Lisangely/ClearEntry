import {
  HTS_AUTO_APPROVAL_EXPLANATION,
  isValidHtsFormat,
  type HtsAutoApprovalStatus,
} from "@clearentry/shared";

/**
 * Normalize an HTS code for comparison.
 * Strips harmless periods and spaces, preserves leading zeros and the full
 * statistical suffix, and never converts the code to a number.
 */
export function normalizeHtsForApproval(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const digits = raw.replace(/[.\s]/g, "");
  if (!/^\d+$/.test(digits)) {
    const onlyDigits = raw.replace(/[^\d]/g, "");
    return onlyDigits.length > 0 ? onlyDigits : null;
  }
  return digits;
}

/** Compare at the same required level. Prefix equality is not a match. */
export function htsCodesMatchAtSameLevel(
  original: string | null | undefined,
  recommended: string | null | undefined,
): boolean {
  const left = normalizeHtsForApproval(original);
  const right = normalizeHtsForApproval(recommended);
  if (!left || !right) return false;
  return left === right;
}

export interface AutoApprovalCandidate {
  htsCode: string;
  searchRelevanceScore: number;
  candidateLabel?: string;
  missingAttributes?: string[];
  conflictFlags?: string[];
  classificationLevel?: string | null;
}

export interface AutoApprovalEditionCode {
  normalizedCode: string;
  htsCode: string;
  classificationLevel: string;
}

export interface AutoApprovalEvaluationInput {
  originalHtsCode: string | null | undefined;
  recommendationCompleted: boolean;
  recommendationFailed?: boolean;
  candidates: AutoApprovalCandidate[];
  editionCodes: AutoApprovalEditionCode[];
  /** Codes present in a retained inactive edition but absent from the active one. */
  retainedEditionCodes?: string[];
  hardValidationErrors?: string[];
  classificationConflicts?: string[];
  criticalMissingAttributes?: string[];
  hasManualApproval?: boolean;
  editionId?: string | null;
  editionLabel?: string | null;
  recommendationRunId?: string | null;
}

export interface AutoApprovalEvaluation {
  status: HtsAutoApprovalStatus;
  approved: boolean;
  originalHtsCode: string | null;
  recommendedHtsCode: string | null;
  alternativeHtsCode: string | null;
  confidence: number | null;
  ranking: number | null;
  explanation: string;
  evidence: string[];
  approvalMethod: string | null;
  preserveManual: boolean;
}

function rankCandidates(candidates: AutoApprovalCandidate[]) {
  return [...candidates].sort((a, b) => {
    if (b.searchRelevanceScore !== a.searchRelevanceScore) {
      return b.searchRelevanceScore - a.searchRelevanceScore;
    }
    return 0;
  });
}

function uniqueTop(candidates: AutoApprovalCandidate[]): {
  unique: boolean;
  top: AutoApprovalCandidate | null;
  ranking: number | null;
} {
  if (candidates.length === 0) return { unique: false, top: null, ranking: null };
  const ranked = rankCandidates(candidates);
  const top = ranked[0]!;
  const tied = ranked.filter(
    (item) => item.searchRelevanceScore === top.searchRelevanceScore,
  );
  const distinctCodes = new Set(
    tied.map((item) => normalizeHtsForApproval(item.htsCode) ?? item.htsCode),
  );
  if (tied.length > 1 && distinctCodes.size > 1) {
    return { unique: false, top, ranking: 1 };
  }
  if (tied.length > 1 && distinctCodes.size === 1) {
    return { unique: true, top, ranking: 1 };
  }
  return { unique: true, top, ranking: 1 };
}

function findEditionCode(
  normalized: string,
  editionCodes: AutoApprovalEditionCode[],
): AutoApprovalEditionCode | null {
  return (
    editionCodes.find((row) => row.normalizedCode === normalized) ??
    editionCodes.find(
      (row) => normalizeHtsForApproval(row.htsCode) === normalized,
    ) ??
    null
  );
}

function isIncomplete(
  normalized: string,
  row: AutoApprovalEditionCode | null,
  editionCodes: AutoApprovalEditionCode[],
): boolean {
  if (normalized.length < 10) return true;
  if (!row) return true;
  if (
    row.classificationLevel === "chapter" ||
    row.classificationLevel === "heading" ||
    row.classificationLevel === "subheading"
  ) {
    return true;
  }
  const children = editionCodes.some(
    (item) =>
      item.normalizedCode !== normalized &&
      item.normalizedCode.startsWith(normalized) &&
      item.normalizedCode.length > normalized.length,
  );
  return children && normalized.length < 10;
}

export function evaluateHtsAutoApproval(
  input: AutoApprovalEvaluationInput,
): AutoApprovalEvaluation {
  const original = input.originalHtsCode?.trim() || null;
  const ranked = rankCandidates(input.candidates ?? []);
  const topInfo = uniqueTop(input.candidates ?? []);
  const top = topInfo.top;
  const confidence =
    top && Number.isFinite(top.searchRelevanceScore)
      ? top.searchRelevanceScore
      : null;
  const base = {
    originalHtsCode: original,
    recommendedHtsCode: top?.htsCode ?? null,
    alternativeHtsCode:
      ranked.find(
        (item) =>
          normalizeHtsForApproval(item.htsCode) !==
          normalizeHtsForApproval(original),
      )?.htsCode ?? null,
    confidence,
    ranking: topInfo.ranking,
    approvalMethod: null as string | null,
    preserveManual: false,
  };

  if (input.hasManualApproval) {
    return {
      ...base,
      status: "manual_preserved",
      approved: false,
      explanation:
        "A manual HTS approval already exists and was preserved. Automatic approval did not overwrite it.",
      evidence: ["manual_approval_preserved"],
      preserveManual: true,
      approvalMethod: "manual",
    };
  }

  if (!original) {
    return {
      ...base,
      status: "missing_original_hts",
      approved: false,
      explanation:
        "No original HTS code is present. ClearEntry may suggest a code, but it will not auto-approve.",
      evidence: ["missing_original_hts"],
    };
  }

  if (input.recommendationFailed || !input.recommendationCompleted) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "Recommendation did not complete successfully. The original HTS was not auto-approved.",
      evidence: ["recommendation_incomplete_or_failed"],
    };
  }

  if (!top || ranked.length === 0) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "No completed recommendation is available for automatic approval.",
      evidence: ["missing_recommendations"],
    };
  }

  const normalizedOriginal = normalizeHtsForApproval(original);
  const editionRow = normalizedOriginal
    ? findEditionCode(normalizedOriginal, input.editionCodes)
    : null;
  const hardErrors = [...(input.hardValidationErrors ?? [])];
  const conflicts = [
    ...(input.classificationConflicts ?? []),
    ...(top.conflictFlags ?? []),
  ].filter(Boolean);
  const criticalMissing = [
    ...(input.criticalMissingAttributes ?? []),
    ...(top.candidateLabel === "requires_more_information"
      ? (top.missingAttributes ?? [])
      : []),
  ].filter(Boolean);

  if (!normalizedOriginal || !isValidHtsFormat(original.replace(/\s+/g, ""))) {
    return {
      ...base,
      status: "validation_error",
      approved: false,
      explanation:
        "The original HTS code format is invalid and was not auto-approved.",
      evidence: ["invalid_format", ...hardErrors],
    };
  }

  const retained = new Set(
    (input.retainedEditionCodes ?? []).map(
      (code) => normalizeHtsForApproval(code) ?? code,
    ),
  );
  if (!editionRow && retained.has(normalizedOriginal)) {
    return {
      ...base,
      status: "validation_error",
      approved: false,
      explanation:
        "The original HTS code is obsolete in the applicable official HTS edition and was not auto-approved.",
      evidence: ["obsolete_code"],
    };
  }

  if (!editionRow) {
    return {
      ...base,
      status: "validation_error",
      approved: false,
      explanation:
        "The original HTS code is not valid in the applicable official HTS edition and was not auto-approved.",
      evidence: ["invalid_or_not_found"],
    };
  }

  if (isIncomplete(normalizedOriginal, editionRow, input.editionCodes)) {
    return {
      ...base,
      status: "validation_error",
      approved: false,
      explanation:
        "The original HTS code is incomplete for the required statistical level and was not auto-approved.",
      evidence: ["incomplete_code"],
    };
  }

  if (hardErrors.length > 0) {
    return {
      ...base,
      status: "validation_error",
      approved: false,
      explanation:
        "Mandatory validation errors prevent automatic approval of the original HTS code.",
      evidence: hardErrors,
    };
  }

  if (!topInfo.unique) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "The highest-ranked recommendation is tied or ambiguous. Manual review is required.",
      evidence: ["ambiguous_top_rank"],
    };
  }

  if (conflicts.length > 0) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "Unresolved classification conflicts prevent automatic approval.",
      evidence: conflicts,
    };
  }

  if (criticalMissing.length > 0) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "Critical missing attributes prevent reliable automatic approval.",
      evidence: criticalMissing,
    };
  }

  if (!htsCodesMatchAtSameLevel(original, top.htsCode)) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "The original HTS code differs from the top recommendation. Both codes are shown for review. The original was not replaced or approved.",
      evidence: [
        `original:${original}`,
        `top:${top.htsCode}`,
        ...(base.alternativeHtsCode
          ? [`alternative:${base.alternativeHtsCode}`]
          : []),
      ],
    };
  }

  return {
    ...base,
    status: "auto_approved",
    approved: true,
    approvalMethod: "automatic_top_match",
    explanation: HTS_AUTO_APPROVAL_EXPLANATION,
    evidence: [
      `original:${original}`,
      `top:${top.htsCode}`,
      `confidence:${confidence ?? "unavailable"}`,
      `edition:${input.editionLabel ?? input.editionId ?? "active"}`,
      "mandatory_checks_passed",
    ],
  };
}

export function summarizeAutoApprovalBatch(
  statuses: HtsAutoApprovalStatus[],
): {
  autoApproved: number;
  needsReview: number;
  missingOriginalHts: number;
  validationErrors: number;
} {
  const summary = {
    autoApproved: 0,
    needsReview: 0,
    missingOriginalHts: 0,
    validationErrors: 0,
  };
  for (const status of statuses) {
    if (status === "auto_approved") summary.autoApproved += 1;
    else if (status === "missing_original_hts") summary.missingOriginalHts += 1;
    else if (status === "validation_error") summary.validationErrors += 1;
    else summary.needsReview += 1;
  }
  return summary;
}
