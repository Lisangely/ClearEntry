import { normalizeHtsForApproval } from "@clearentry/shared";
import type { AutoApprovalEditionCode } from "./hts-auto-approval";

const PARENT_LEVELS: Record<string, true> = {
  chapter: true,
  heading: true,
  subheading: true,
  tariff_line: true,
};

/**
 * Official HTS digit parents. Used only when a stored parent_code points at a
 * USITC intermediate line that is absent from the imported catalog.
 */
export function officialHtsParentNormalized(
  normalized: string,
): string | null {
  if (normalized.length <= 2) return null;
  if (normalized.length <= 4) return normalized.slice(0, 2);
  if (normalized.length <= 6) return normalized.slice(0, 4);
  if (normalized.length <= 8) return normalized.slice(0, 6);
  if (normalized.length >= 10) return normalized.slice(0, 8);
  return null;
}

export function indexEditionCodes(
  editionCodes: AutoApprovalEditionCode[],
): Map<string, AutoApprovalEditionCode> {
  const byNormalized = new Map<string, AutoApprovalEditionCode>();
  for (const row of editionCodes) {
    const key =
      normalizeHtsForApproval(row.normalizedCode) ??
      normalizeHtsForApproval(row.htsCode);
    if (key) byNormalized.set(key, row);
  }
  return byNormalized;
}

function resolveExistingAncestor(
  current: string,
  byNormalized: Map<string, AutoApprovalEditionCode>,
): string | null {
  const row = byNormalized.get(current);
  const storedParent = normalizeHtsForApproval(row?.parentCode ?? null);
  if (storedParent) {
    let candidate: string | null = storedParent;
    const seen = new Set<string>();
    while (candidate && !seen.has(candidate)) {
      seen.add(candidate);
      if (byNormalized.has(candidate)) return candidate;
      // parent_code may name a missing intermediate statistical heading.
      candidate = officialHtsParentNormalized(candidate);
    }
  }

  let cursor = officialHtsParentNormalized(current);
  while (cursor) {
    if (byNormalized.has(cursor)) return cursor;
    cursor = officialHtsParentNormalized(cursor);
  }
  return null;
}

export function isParentHtsCategory(
  normalized: string,
  editionCodes: AutoApprovalEditionCode[],
): boolean {
  const byNormalized = indexEditionCodes(editionCodes);
  const row = byNormalized.get(normalized);
  if (!row) return false;
  if (normalized.length >= 10 && row.classificationLevel === "statistical") {
    return false;
  }
  if (PARENT_LEVELS[row.classificationLevel]) return true;
  return normalized.length < 10;
}

/**
 * A descendant must exist in the active catalog and walk official parent_code
 * metadata (skipping missing intermediate lines) until the parent is reached.
 * Shared digit prefixes alone are not enough.
 */
export function verifyHtsDescendant(
  childNormalized: string,
  parentNormalized: string,
  editionCodes: AutoApprovalEditionCode[],
): { verified: boolean; path: string[] } {
  const byNormalized = indexEditionCodes(editionCodes);
  if (!byNormalized.has(childNormalized) || !byNormalized.has(parentNormalized)) {
    return { verified: false, path: [] };
  }
  if (childNormalized === parentNormalized) {
    return { verified: false, path: [] };
  }

  const path = [childNormalized];
  const seen = new Set<string>([childNormalized]);
  let current = childNormalized;
  while (current) {
    const next = resolveExistingAncestor(current, byNormalized);
    if (!next || seen.has(next) || next.length >= current.length) {
      return { verified: false, path };
    }
    path.push(next);
    if (next === parentNormalized) {
      return { verified: true, path };
    }
    seen.add(next);
    current = next;
  }
  return { verified: false, path };
}

export interface HierarchyTieResolution {
  resolved: boolean;
  preferredNormalized: string | null;
  parentNormalized: string | null;
  path: string[];
  reason: string;
}

/**
 * Collapse a relevance tie only when every tied code sits on one official
 * ancestor-descendant branch. Prefix similarity alone is not enough.
 * The preferred code is the unique most specific tied candidate.
 */
export function resolveHierarchyAwareTie(
  tiedCodes: string[],
  editionCodes: AutoApprovalEditionCode[],
): HierarchyTieResolution {
  const distinct = [
    ...new Set(
      tiedCodes
        .map((code) => normalizeHtsForApproval(code))
        .filter((code): code is string => Boolean(code)),
    ),
  ];
  if (distinct.length <= 1) {
    return {
      resolved: false,
      preferredNormalized: distinct[0] ?? null,
      parentNormalized: null,
      path: [],
      reason: "not_a_multi_code_tie",
    };
  }

  const byNormalized = indexEditionCodes(editionCodes);
  if (distinct.some((code) => !byNormalized.has(code))) {
    return {
      resolved: false,
      preferredNormalized: null,
      parentNormalized: null,
      path: [],
      reason: "tied_code_missing_from_active_catalog",
    };
  }

  const preferred = distinct.filter((candidate) =>
    distinct.every((other) => {
      if (other === candidate) return true;
      return verifyHtsDescendant(candidate, other, editionCodes).verified;
    }),
  );

  if (preferred.length !== 1) {
    return {
      resolved: false,
      preferredNormalized: null,
      parentNormalized: null,
      path: [],
      reason:
        preferred.length > 1
          ? "multiple_equally_specific_tied_candidates"
          : "tied_candidates_are_not_one_official_branch",
    };
  }

  const preferredNormalized = preferred[0]!;
  const ancestors = distinct.filter((code) => code !== preferredNormalized);
  const parentNormalized =
    ancestors.find((ancestor) =>
      ancestors.every(
        (other) =>
          other === ancestor ||
          verifyHtsDescendant(ancestor, other, editionCodes).verified,
      ),
    ) ?? ancestors[0] ?? null;
  const path = parentNormalized
    ? verifyHtsDescendant(
        preferredNormalized,
        parentNormalized,
        editionCodes,
      ).path
    : [preferredNormalized];

  return {
    resolved: true,
    preferredNormalized,
    parentNormalized,
    path,
    reason: "single_official_branch_prefers_most_specific_candidate",
  };
}

export function isCompleteStatisticalCode(
  normalized: string,
  editionCodes: AutoApprovalEditionCode[],
): boolean {
  if (normalized.length < 10) return false;
  const row = indexEditionCodes(editionCodes).get(normalized);
  if (!row) return false;
  if (row.classificationLevel === "statistical") return true;
  return (
    normalized.length === 10 &&
    row.classificationLevel !== "chapter" &&
    row.classificationLevel !== "heading" &&
    row.classificationLevel !== "subheading" &&
    row.classificationLevel !== "tariff_line"
  );
}
