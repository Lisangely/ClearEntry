import {
  HTS_AUTO_APPROVAL_CLIENT_REF_EXPLANATION,
  HTS_AUTO_APPROVAL_EXPLANATION,
  HTS_AUTO_APPROVAL_HIERARCHICAL_CLIENT_REF_EXPLANATION,
  HTS_AUTO_APPROVAL_HIERARCHICAL_EXPLANATION,
  HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD,
  htsCodesMatchAtSameLevel,
  isSoftHtsConflictFlag,
  isValidHtsFormat,
  normalizeHtsForApproval,
  rankHtsCandidatesByRelevance,
  type HtsAutoApprovalStatus,
} from "@clearentry/shared";
import {
  isCompleteStatisticalCode,
  isParentHtsCategory,
  resolveHierarchyAwareTie,
  verifyHtsDescendant,
  type HierarchyTieResolution,
} from "./hts-hierarchy";

export {
  htsCodesMatchAtSameLevel,
  isSoftHtsConflictFlag,
  normalizeHtsForApproval,
  rankHtsCandidatesByRelevance,
};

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
  parentCode?: string | null;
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

function uniqueTop(
  candidates: AutoApprovalCandidate[],
  editionCodes: AutoApprovalEditionCode[],
): {
  unique: boolean;
  top: AutoApprovalCandidate | null;
  ranking: number | null;
  tieResolution: HierarchyTieResolution | null;
} {
  if (candidates.length === 0) {
    return { unique: false, top: null, ranking: null, tieResolution: null };
  }
  const ranked = rankHtsCandidatesByRelevance(candidates);
  const top = ranked[0]!;
  const tied = ranked.filter(
    (item) => item.searchRelevanceScore === top.searchRelevanceScore,
  );
  const distinctCodes = new Set(
    tied.map((item) => normalizeHtsForApproval(item.htsCode) ?? item.htsCode),
  );
  if (tied.length > 1 && distinctCodes.size > 1) {
    const tieResolution = resolveHierarchyAwareTie(
      tied.map((item) => item.htsCode),
      editionCodes,
    );
    if (tieResolution.resolved && tieResolution.preferredNormalized) {
      const preferredIndex = ranked.findIndex(
        (item) =>
          normalizeHtsForApproval(item.htsCode) ===
          tieResolution.preferredNormalized,
      );
      const preferred = preferredIndex >= 0 ? ranked[preferredIndex]! : null;
      if (preferred) {
        return {
          unique: true,
          top: preferred,
          ranking: preferredIndex + 1,
          tieResolution,
        };
      }
    }
    return { unique: false, top, ranking: 1, tieResolution };
  }
  if (tied.length > 1 && distinctCodes.size === 1) {
    return { unique: true, top, ranking: 1, tieResolution: null };
  }
  return { unique: true, top, ranking: 1, tieResolution: null };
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
  const ranked = rankHtsCandidatesByRelevance(input.candidates ?? []);
  const topInfo = uniqueTop(input.candidates ?? [], input.editionCodes ?? []);
  const top = topInfo.top;
  const confidence =
    top && Number.isFinite(top.searchRelevanceScore)
      ? top.searchRelevanceScore
      : null;
  const tieEvidence =
    topInfo.tieResolution?.resolved && top
      ? [
          "tie_resolved_by_hierarchy",
          `preferred:${top.htsCode}`,
          ...(topInfo.tieResolution.parentNormalized
            ? [`parent:${topInfo.tieResolution.parentNormalized}`]
            : []),
          ...(topInfo.tieResolution.path.length > 0
            ? [`hierarchy:${topInfo.tieResolution.path.join(">")}`]
            : []),
          `tie_resolution_reason:${topInfo.tieResolution.reason}`,
        ]
      : [];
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

  const exactUniqueTopMatch =
    topInfo.unique && htsCodesMatchAtSameLevel(original, top.htsCode);
  const hierarchical = exactUniqueTopMatch
    ? null
    : findHierarchicalChildMatch({
        original,
        top,
        ranked,
        editionCodes: input.editionCodes,
      });
  const matchingChild = hierarchical?.child ?? null;
  const hierarchicalEligible = Boolean(hierarchical?.eligible);
  const matchEligible = exactUniqueTopMatch || hierarchicalEligible;

  const allConflicts = [
    ...new Set(
      [
        ...(input.classificationConflicts ?? []),
        ...(top.conflictFlags ?? []),
        ...(matchingChild?.conflictFlags ?? []),
      ]
        .filter(Boolean)
        .map(String),
    ),
  ];
  // Soft labels such as "Requires More Information" and their reviewer hints
  // are not mandatory blockers. Keep them out of the critical set; exact unique
  // top matches and verified hierarchical child matches must auto-approve when
  // edition/structural checks already passed.
  const softReviewerHints = [
    ...(top.candidateLabel === "requires_more_information"
      ? (top.missingAttributes ?? [])
      : []),
    ...(matchingChild?.candidateLabel === "requires_more_information"
      ? (matchingChild.missingAttributes ?? [])
      : []),
  ].filter(Boolean);
  const criticalMissing = [...(input.criticalMissingAttributes ?? [])].filter(
    Boolean,
  );
  const softConflicts = allConflicts.filter((flag) => isSoftHtsConflictFlag(flag));
  const hardConflicts = allConflicts.filter((flag) => !isSoftHtsConflictFlag(flag));
  // Soft retrieval flags (e.g. residual "Other" lines) never block an exact
  // unique top match or a verified hierarchical child match. Hard semantic
  // conflicts still do.
  const conflicts = matchEligible ? hardConflicts : allConflicts;

  if (!topInfo.unique) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "The highest-ranked recommendation is tied or ambiguous. Manual review is required.",
      evidence: [
        "CLASSIFICATION_AMBIGUOUS",
        "ambiguous_top_rank",
        ...(topInfo.tieResolution?.reason
          ? [`tie_unresolved:${topInfo.tieResolution.reason}`]
          : []),
      ],
    };
  }

  if (hierarchical?.ambiguous) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "Multiple descendant HTS codes under the highest-ranked category remain plausible. Manual review is required.",
      evidence: [
        "CLASSIFICATION_AMBIGUOUS",
        "ambiguous_hierarchical_children",
        `original:${original}`,
        `parent:${top.htsCode}`,
        ...(matchingChild ? [`child:${matchingChild.htsCode}`] : []),
        ...hierarchical.competingChildren.map((code) => `competing_child:${code}`),
      ],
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

  if (!matchEligible && criticalMissing.length > 0) {
    return {
      ...base,
      status: "needs_review",
      approved: false,
      explanation:
        "Critical missing attributes prevent reliable automatic approval.",
      evidence: criticalMissing,
    };
  }

  if (!matchEligible) {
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
        ...(softReviewerHints.length > 0
          ? softReviewerHints.map((hint) => `soft_hint:${hint}`)
          : []),
        ...(hierarchical?.reason ? [`hierarchy:${hierarchical.reason}`] : []),
        ...tieEvidence,
      ],
    };
  }

  const clientRef = input.clientReferenceHtsCode?.trim() || null;
  const approvedCode = matchingChild?.htsCode ?? top.htsCode;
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
    Boolean(clientRef) && htsCodesMatchAtSameLevel(clientRef, approvedCode);

  if (hierarchicalEligible && matchingChild && hierarchical) {
    const childConfidence = Number.isFinite(matchingChild.searchRelevanceScore)
      ? matchingChild.searchRelevanceScore
      : confidence;
    return {
      ...base,
      recommendedHtsCode: top.htsCode,
      alternativeHtsCode: matchingChild.htsCode,
      confidence: childConfidence,
      ranking: hierarchical.childRank,
      status: "auto_approved",
      approved: true,
      approvalMethod: HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD,
      explanation: clientAgrees
        ? HTS_AUTO_APPROVAL_HIERARCHICAL_CLIENT_REF_EXPLANATION
        : HTS_AUTO_APPROVAL_HIERARCHICAL_EXPLANATION,
      evidence: [
        `original:${original}`,
        `parent:${top.htsCode}`,
        `child:${matchingChild.htsCode}`,
        `child_rank:${hierarchical.childRank}`,
        `hierarchy:${hierarchical.path.join(">")}`,
        `parent_confidence:${confidence ?? "unavailable"}`,
        `confidence:${childConfidence ?? "unavailable"}`,
        `edition:${input.editionLabel ?? input.editionId ?? "active"}`,
        "mandatory_checks_passed",
        "verified_official_parent_child",
        ...tieEvidence,
        ...(matchingChild.candidateLabel === "requires_more_information" ||
        top.candidateLabel === "requires_more_information"
          ? ["soft_label_requires_more_information_ignored_for_hierarchical_match"]
          : []),
        ...(softConflicts.length > 0
          ? softConflicts.map((flag) => `soft_conflict_ignored:${flag}`)
          : []),
        ...(softReviewerHints.length > 0
          ? softReviewerHints.map((hint) => `soft_hint:${hint}`)
          : []),
        ...(clientAgrees
          ? [`client_reference:${clientRef}`, "client_reference_agreement"]
          : []),
      ],
    };
  }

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
      ...tieEvidence,
      ...(top.candidateLabel === "requires_more_information"
        ? ["soft_label_requires_more_information_ignored_for_exact_match"]
        : []),
      ...(softConflicts.length > 0
        ? softConflicts.map((flag) => `soft_conflict_ignored:${flag}`)
        : []),
      ...(softReviewerHints.length > 0
        ? softReviewerHints.map((hint) => `soft_hint:${hint}`)
        : []),
      ...(clientAgrees
        ? [`client_reference:${clientRef}`, "client_reference_agreement"]
        : []),
    ],
  };
}

function findHierarchicalChildMatch(input: {
  original: string;
  top: AutoApprovalCandidate;
  ranked: AutoApprovalCandidate[];
  editionCodes: AutoApprovalEditionCode[];
}): {
  eligible: boolean;
  ambiguous: boolean;
  child: AutoApprovalCandidate | null;
  childRank: number | null;
  competingChildren: string[];
  path: string[];
  reason: string | null;
} | null {
  const parentNormalized = normalizeHtsForApproval(input.top.htsCode);
  const originalNormalized = normalizeHtsForApproval(input.original);
  if (!parentNormalized || !originalNormalized) return null;
  if (!isParentHtsCategory(parentNormalized, input.editionCodes)) {
    return {
      eligible: false,
      ambiguous: false,
      child: null,
      childRank: null,
      competingChildren: [],
      path: [],
      reason: "top_recommendation_is_not_a_parent_category",
    };
  }

  let matched: {
    child: AutoApprovalCandidate;
    rank: number;
    path: string[];
  } | null = null;
  const displayedStatisticalDescendants: Array<{
    candidate: AutoApprovalCandidate;
    rank: number;
  }> = [];

  input.ranked.forEach((candidate, index) => {
    if (index === 0) return;
    const childNormalized = normalizeHtsForApproval(candidate.htsCode);
    if (!childNormalized) return;
    if (!isCompleteStatisticalCode(childNormalized, input.editionCodes)) return;
    const relationship = verifyHtsDescendant(
      childNormalized,
      parentNormalized,
      input.editionCodes,
    );
    if (!relationship.verified) return;
    displayedStatisticalDescendants.push({ candidate, rank: index + 1 });
    if (
      !matched &&
      htsCodesMatchAtSameLevel(input.original, candidate.htsCode)
    ) {
      matched = { child: candidate, rank: index + 1, path: relationship.path };
    }
  });

  if (!matched) {
    return {
      eligible: false,
      ambiguous: false,
      child: null,
      childRank: null,
      competingChildren: [],
      path: [],
      reason: "no_displayed_verified_child_matches_original",
    };
  }

  const competingChildren = displayedStatisticalDescendants
    .filter(
      (item) =>
        !htsCodesMatchAtSameLevel(item.candidate.htsCode, matched!.child.htsCode) &&
        item.candidate.searchRelevanceScore >=
          matched!.child.searchRelevanceScore,
    )
    .map((item) => item.candidate.htsCode);

  if (competingChildren.length > 0) {
    return {
      eligible: false,
      ambiguous: true,
      child: matched.child,
      childRank: matched.rank,
      competingChildren,
      path: matched.path,
      reason: "multiple_plausible_descendant_codes",
    };
  }

  return {
    eligible: true,
    ambiguous: false,
    child: matched.child,
    childRank: matched.rank,
    competingChildren: [],
    path: matched.path,
    reason: null,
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
