import type { HtsClassificationLevel } from "@clearentry/shared";

export interface ParsedHtsEntry {
  htsCode: string;
  normalizedCode: string;
  parentCode: string | null;
  statisticalSuffix: string | null;
  description: string;
  indent: number | null;
  classificationLevel: HtsClassificationLevel;
  unitOfQuantity: string | null;
  generalRate: string | null;
  specialRate: string | null;
  column2Rate: string | null;
  quotaQuantity: string | null;
  additionalDuties: string | null;
  sourceMetadata: string | null;
}

export interface HtsParseRejection {
  rowNumber: number;
  reason: string;
  rawCode?: string | null;
}

export interface HtsParseResult {
  format: "json" | "csv";
  rows: ParsedHtsEntry[];
  rejected: HtsParseRejection[];
  warnings: string[];
}

export function deriveParentNormalizedCode(normalized: string): string | null {
  if (normalized.length <= 2) return null;
  if (normalized.length <= 4) return normalized.slice(0, 2);
  if (normalized.length <= 6) return normalized.slice(0, 4);
  if (normalized.length <= 8) return normalized.slice(0, 6);
  return normalized.slice(0, 8);
}

export function deriveStatisticalSuffix(normalized: string): string | null {
  if (normalized.length === 10) {
    return normalized.slice(8);
  }
  return null;
}
