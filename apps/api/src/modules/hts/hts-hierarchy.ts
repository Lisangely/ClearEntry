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
