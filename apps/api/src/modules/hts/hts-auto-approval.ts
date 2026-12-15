import {
  HTS_AUTO_APPROVAL_CLIENT_REF_EXPLANATION,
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
  /**
   * Client/broker reference HTS (not legally verified). When present and it
   * conflicts with the original document HTS, auto-approval is withheld.
   */
  clientReferenceHtsCode?: string | null;
  clientReferenceHasInternalConflict?: boolean;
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

/**
 * A valid-format code absent from the active edition is treated as obsolete when
 * a related heading, subheading, or tariff line still exists. That covers deleted
 * statistical numbers (for example 8525.80.3050 after the 2021 camera rewrite)
 * without inventing a replacement code.
 */
export function relatedActiveHtsBranchExists(
  normalized: string,
  editionCodes: AutoApprovalEditionCode[],
): boolean {
  if (!normalized) return false;
  const prefixes = [4, 6, 8]
    .filter((length) => normalized.length >= length)
    .map((length) => normalized.slice(0, length));
  return editionCodes.some((row) => {
    const code = row.normalizedCode;
    if (!code) return false;
    return prefixes.some((prefix) => code === prefix || code.startsWith(prefix));
  });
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

  const normalizedOriginal = normalizeHtsForApproval(original);
  const editionRow = normalizedOriginal
    ? findEditionCode(normalizedOriginal, input.editionCodes)
    : null;
  const hardErrors = [...(input.hardValidationErrors ?? [])];

  if (!normalizedOriginal || !isValidHtsFormat(original.replace(/\s+/g, ""))) {
    return {
      ...base,
      status: "invalid_hts",
      approved: false,
      explanation:
        "The original HTS code format is invalid and was not auto-approved.",
      evidence: ["INVALID_HTS_FORMAT", "invalid_format", ...hardErrors],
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
      status: "obsolete_hts",
      approved: false,
      explanation:
        "This HTS code was not found in the active edition. Review historical classification information.",
      evidence: ["HTS_CODE_OBSOLETE", "obsolete_code"],
    };
  }

  if (!editionRow) {
    if (relatedActiveHtsBranchExists(normalizedOriginal, input.editionCodes)) {
      return {
        ...base,
        status: "obsolete_hts",
        approved: false,
        explanation:
          "This HTS code was not found in the active edition. Review historical classification information.",
        evidence: ["HTS_CODE_OBSOLETE", "obsolete_code", "invalid_or_not_found"],
      };
    }
    return {
      ...base,
      status: "invalid_hts",
      approved: false,
      explanation:
        "This HTS code was not found in the active edition and was not auto-approved.",
      evidence: ["HTS_CODE_NOT_FOUND", "invalid_or_not_found"],
    };
  }

  if (isIncomplete(normalizedOriginal, editionRow, input.editionCodes)) {
    return {
      ...base,
      status: "invalid_hts",
      approved: false,
      explanation:
        "The original HTS code is incomplete for the required statistical level and was not auto-approved.",
      evidence: ["INCOMPLETE_HTS_CODE", "incomplete_code"],
    };
  }

  if (hardErrors.length > 0) {
    return {
      ...base,
      status: "validation_error",
      approved: false,
      explanation:
        "Mandatory validation errors prevent automatic approval of the original HTS code.",
      evidence: ["UNKNOWN_VALIDATION_ERROR", ...hardErrors],
    };
  }

  if (input.recommendationFailed) {
    return {
      ...base,
      status: "hts_check_failed",
      approved: false,
      explanation:
        "Automatic HTS matching failed. Retry available. The original HTS was not auto-approved.",
      evidence: ["RECOMMENDATION_FAILED", "recommendation_incomplete_or_failed"],
    };
  }

  if (!input.recommendationCompleted) {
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

  if (!topInfo.unique) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "The highest-ranked recommendation is tied or ambiguous. Manual review is required.",
      evidence: ["CLASSIFICATION_AMBIGUOUS", "ambiguous_top_rank"],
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
        ...(input.clientReferenceHtsCode
          ? [`client_reference:${input.clientReferenceHtsCode}`]
          : []),
      ],
    };
  }

  const clientRef = input.clientReferenceHtsCode?.trim() || null;
  if (clientRef) {
    if (input.clientReferenceHasInternalConflict) {
      return {
        ...base,
        status: "needs_review",
        approved: false,
        explanation:
          "The client HTS reference workbook has an internal code conflict for this product. Manual review is required. Client references are not legally verified.",
        evidence: [
          `original:${original}`,
          `top:${top.htsCode}`,
          `client_reference:${clientRef}`,
          "client_reference_internal_conflict",
        ],
      };
    }
    if (!htsCodesMatchAtSameLevel(clientRef, original)) {
      return {
        ...base,
        status: "needs_review",
        approved: false,
        explanation:
          "The client HTS reference differs from the original document HTS. Manual review is required. Client references are ranking aids only and are not legally verified.",
        evidence: [
          `original:${original}`,
          `top:${top.htsCode}`,
          `client_reference:${clientRef}`,
          "client_reference_conflict",
        ],
      };
    }
  }

  const clientAgrees =
    Boolean(clientRef) && htsCodesMatchAtSameLevel(clientRef, top.htsCode);

  return {
    ...base,
    status: "auto_approved",
    approved: true,
    approvalMethod: "automatic_top_match",
    explanation: clientAgrees
      ? HTS_AUTO_APPROVAL_CLIENT_REF_EXPLANATION
      : HTS_AUTO_APPROVAL_EXPLANATION,
    evidence: [
      `original:${original}`,
      `top:${top.htsCode}`,
      `confidence:${confidence ?? "unavailable"}`,
      `edition:${input.editionLabel ?? input.editionId ?? "active"}`,
      "mandatory_checks_passed",
      ...(clientAgrees
        ? [`client_reference:${clientRef}`, "client_reference_agreement"]
        : []),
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
    else if (
      status === "validation_error" ||
      status === "obsolete_hts" ||
      status === "invalid_hts" ||
      status === "hts_check_failed"
    ) {
      summary.validationErrors += 1;
    } else summary.needsReview += 1;
  }
  return summary;
}
