import {
  classifyHtsLevel,
  formatHtsCodeDisplay,
  normalizeHtsCode,
} from "@clearentry/shared";
import {
  deriveParentNormalizedCode,
  deriveStatisticalSuffix,
  type HtsParseRejection,
  type HtsParseResult,
  type ParsedHtsEntry,
} from "./hts-parse-types";

function emptyToNull(value: unknown): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
}

function formatUnits(units: unknown): string | null {
  if (units == null) return null;
  if (Array.isArray(units)) {
    const cleaned = units
      .map((unit) => String(unit).trim())
      .filter((unit) => unit.length > 0);
    return cleaned.length > 0 ? cleaned.join("; ") : null;
  }
  return emptyToNull(units);
}

/**
 * Parse official USITC HTS JSON exports (array of tariff rows).
 * Expected fields include: htsno, indent, description, units, general, special, other.
 */
export function parseUsitcHtsJson(buffer: Buffer): HtsParseResult {
  const content = buffer.toString("utf8").replace(/^\uFEFF/, "").trim();
  if (!content) {
    throw new Error("HTS JSON file is empty.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(
      "Unable to parse HTS JSON. Expected an official USITC JSON array export.",
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error(
      "Unrecognized HTS JSON shape. Expected a top-level array of USITC tariff rows.",
    );
  }

  if (parsed.length === 0) {
    return {
      format: "json",
      rows: [],
      rejected: [],
      warnings: ["JSON array contained no rows."],
    };
  }

  const first = parsed[0];
  if (
    first == null ||
    typeof first !== "object" ||
    !("htsno" in first || "description" in first)
  ) {
    throw new Error(
      "Unrecognized HTS JSON row schema. Expected USITC fields such as htsno and description.",
    );
  }

  const rows: ParsedHtsEntry[] = [];
  const rejected: HtsParseRejection[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < parsed.length; index += 1) {
    const rowNumber = index + 1;
    const item = parsed[index];
    if (item == null || typeof item !== "object") {
      rejected.push({
        rowNumber,
        reason: "Row is not a JSON object.",
      });
      continue;
    }

    const record = item as Record<string, unknown>;
    const rawCode = emptyToNull(record.htsno)?.replace(/\s+/g, "") ?? null;
    if (!rawCode) {
      rejected.push({
        rowNumber,
        reason: "Missing HTS number (htsno).",
        rawCode,
      });
      continue;
    }

    const normalized = normalizeHtsCode(rawCode);
    if (!normalized) {
      rejected.push({
        rowNumber,
        reason: "HTS number contains no digits.",
        rawCode,
      });
      continue;
    }

    if (seen.has(normalized)) {
      warnings.push(
        `Row ${rowNumber}: duplicate normalized code ${normalized} skipped.`,
      );
      continue;
    }
    seen.add(normalized);

    const description = emptyToNull(record.description);
    if (!description) {
      rejected.push({
        rowNumber,
        reason: "Missing description.",
        rawCode,
      });
      continue;
    }

    const indentRaw = emptyToNull(record.indent);
    const indent =
      indentRaw == null || !Number.isFinite(Number(indentRaw))
        ? null
        : Number(indentRaw);
    const display = formatHtsCodeDisplay(normalized) ?? rawCode;
    const parentNormalized = deriveParentNormalizedCode(normalized);
    const parentCode = parentNormalized
      ? (formatHtsCodeDisplay(parentNormalized) ?? parentNormalized)
      : null;

    rows.push({
      htsCode: display,
      normalizedCode: normalized,
      parentCode,
      statisticalSuffix: deriveStatisticalSuffix(normalized),
      description,
      indent,
      classificationLevel: classifyHtsLevel(normalized, indent),
      unitOfQuantity: formatUnits(record.units),
      generalRate: emptyToNull(record.general),
      specialRate: emptyToNull(record.special),
      column2Rate: emptyToNull(record.other),
      quotaQuantity: emptyToNull(record.quotaQuantity),
      additionalDuties:
        emptyToNull(record.additionalDuties) ??
        emptyToNull(record.addiitionalDuties),
      sourceMetadata: JSON.stringify({
        indent: record.indent ?? null,
        superior: record.superior ?? null,
        footnotes: record.footnotes ?? null,
      }),
    });
  }

  return { format: "json", rows, rejected, warnings };
}
